"""The audio half of recording alignment (.claude/skills/sync-recording).

Run with the MuScriptor environment's Python (README: setting it up), isolated (-I), passing
paths — never from inside the directory holding downloaded audio:

    PY=~/.venvs/muscriptor/bin/python
    $PY -I tools/recording-align/align.py <command> --out <dir>

    transcribe   the recording → notes.json + transcription.mid (MuScriptor, medium)
                 reads audio/source.wav (else audio/mono.wav), or --audio <wav>;
                 --instruments g1,g2 tells MuScriptor what plays (default acoustic_guitar; add
                 voice for a singer) and --keep which of them to keep (default: all but voice);
                 [--retune]: a recording well off concert pitch (over 35 cents) is pitched to the nearest
                 semitone first, its notes then named in the score's own pitch, and how far it sounds
                 from the score recorded for `check`;
                 [--half-speed]: transcribe a pitch-preserving half-speed stretch (Rubber Band,
                 crisp transients) and scale the times back — a Basic Pitch-era experiment, not
                 yet tried with MuScriptor; see RUNS.md before relying on it
    check        does the recording sound like the score at all: key/capo shift, tuning, density
    structure    which written bar is played when → structure.json + report.md
                 [--fixed-order]: hold to the score's performed order instead of searching for it —
                 for a score whose order is known right but has unwritten or lookalike bars;
                 [--near-sync [s]]: and keep each bar line within s (0.3) of the existing sync
    selftest     the bar search against synthetic performances (no audio, no transcriber)

Reads score.json from align.ts. Every step writes what it found into --out.
"""
import argparse
import json
import math
import os
import sys
import wave

import numpy as np

PC_NAMES = 'C C# D Eb E F F# G Ab A Bb B'.split()


def load(out, name):
    with open(os.path.join(out, name)) as f:
        return json.load(f)


def save(out, name, value):
    with open(os.path.join(out, name), 'w') as f:
        json.dump(value, f, indent=1)


# ---------------------------------------------------------------- transcribe

HALF_SPEED_FILTER = 'rubberband=tempo=0.5:transients=crisp:detector=percussive'


MODEL = 'medium'   # small drops half the notes of a separated stem (RUNS.md run 7); large needs > 6 GB
OFF_PITCH = 35     # cents: past this, semitone matches slip (run 9: at -48, most round down a semitone)
STORED_TUNING_MARGIN = 25   # cents: a recording this far from its stored tuning has the synth audibly off it


def retune_cents(measured):
    """What to pitch a recording by before transcribing it: nothing unless it is well off pitch."""
    return -measured if abs(measured) > OFF_PITCH else 0.0


def recording_cents(measured, semitones):
    """How far a recording sounds from the score. One reading of the audio cannot say: -48 from E♭ and
    +52 from D are the same strings. Pitched onto the grid, its key fit against the score names which."""
    return measured + 100 * semitones


def key_fits(heard, sounding):
    """How well the heard pitch classes fit the score's, by semitone shift."""
    ha, hs = np.zeros(12), np.zeros(12)
    for n in heard:
        ha[n['pitch'] % 12] += n['amp']
    for s in sounding:
        hs[s['midi'] % 12] += 1
    ha /= np.linalg.norm(ha)
    hs /= np.linalg.norm(hs)
    return {k: float(ha @ np.roll(hs, k)) for k in range(-6, 6)}, ha, hs


def transcribe(out, half_speed=False, audio=None, instruments='acoustic_guitar', keep=None, retune=False):
    """MuScriptor (Kyutai/Mirelo, CC-BY-NC weights: non-commercial use) from this environment. It is
    deterministic, gives no loudness (amp is 1) and ends every note at the next onset of any note, so
    a note's end is not its length. Tuning comes from the audio itself (librosa)."""
    import subprocess
    import librosa
    import mido
    wav = audio or next(p for p in (os.path.join(out, 'audio', 'source.wav'), os.path.join(out, 'audio', 'mono.wav')) if os.path.exists(p))
    scale = 1.0
    measured = pitched = 0.0
    if retune:
        y, sr = librosa.load(wav, sr=22050, mono=True)
        measured = float(librosa.estimate_tuning(y=y, sr=sr)) * 100
        pitched = retune_cents(measured)
        if pitched:
            os.makedirs(os.path.join(out, 'audio'), exist_ok=True)
            retuned = os.path.join(out, 'audio', 'retuned.wav')
            subprocess.run(['ffmpeg', '-loglevel', 'error', '-y', '-i', wav, '-af', f'rubberband=pitch={2 ** (pitched / 1200)}:transients=crisp:detector=percussive', retuned], check=True)
            wav = retuned
    if half_speed:
        # Same pitch, twice as long: a fast passage heard as a slow one.
        os.makedirs(os.path.join(out, 'audio'), exist_ok=True)
        slow = os.path.join(out, 'audio', 'half.wav')
        subprocess.run(['ffmpeg', '-loglevel', 'error', '-y', '-i', wav, '-af', HALF_SPEED_FILTER, slow], check=True)
        wav, scale = slow, 0.5
    groups = [g.strip() for g in instruments.split(',') if g.strip()]
    kept = set(keep.split(',')) if keep else {g for g in groups if g != 'voice'}
    events_path = os.path.join(out, 'transcription.events.json')
    cli = os.path.join(os.path.dirname(sys.executable), 'muscriptor')
    subprocess.run([cli, 'transcribe', wav, '-m', MODEL, '-f', 'json', '-o', events_path, '--instruments', ','.join(groups),
                    '--detect-tempo', 'false'], check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    events = load(out, 'transcription.events.json')
    starts = {e['index']: e for e in events if e['type'] == 'start'}
    heard = sorted(({'start': starts[e['start_event_index']]['start_time'] * scale, 'end': e['end_time'] * scale,
                     'pitch': int(starts[e['start_event_index']]['pitch']), 'amp': 1.0, 'bends': []}
                    for e in events if e['type'] == 'end' and e['start_event_index'] in starts
                    and starts[e['start_event_index']]['instrument'] in kept), key=lambda n: (n['start'], n['pitch']))
    # On the grid now, a semitone from the score means the player's name for the tuning differs from the
    # score's: the notes are named in the score's pitch, and the distance kept. Further off is a capo: `check` asks.
    semitones = 0
    score_path = os.path.join(out, 'score.json')
    if pitched and heard and os.path.exists(score_path):
        fits, _, _ = key_fits(heard, load(out, 'score.json')['sounding'])
        best = max(fits, key=fits.get)
        if abs(best) == 1:
            semitones = best
            for n in heard:
                n['pitch'] -= semitones
    save(out, 'notes.json', heard)
    midi = mido.MidiFile(ticks_per_beat=480)
    track = mido.MidiTrack(); midi.tracks.append(track)
    tick = lambda s: int(round(s * 960))   # 120 bpm: 960 ticks a second
    messages = sorted([(tick(n['start']), 1, n['pitch']) for n in heard] + [(tick(n['end']), 0, n['pitch']) for n in heard])
    now = 0
    for at, on, pitch in messages:
        track.append(mido.Message('note_on' if on else 'note_off', note=pitch, velocity=80 if on else 0, time=at - now)); now = at
    midi.save(os.path.join(out, 'transcription.mid'))
    y, sr = librosa.load(wav, sr=22050, mono=True)
    cents = float(librosa.estimate_tuning(y=y, sr=sr)) * 100
    save(out, 'transcription.json', {'listener': 'muscriptor', 'model': MODEL, 'instruments': groups, 'kept': sorted(kept),
                                     'speed': scale, 'filter': HALF_SPEED_FILTER if half_speed else None,
                                     'source': os.path.abspath(wav), 'tuningCents': round(cents, 1),
                                     **({'retune': {'measuredCents': round(measured, 1), 'pitchedCents': round(pitched, 1), 'semitones': semitones,
                                                    'recordingCents': round(recording_cents(measured, semitones), 1)}} if pitched else {})})
    print(f'{len(heard)} notes over {heard[0]["start"]:.1f}–{max(n["end"] for n in heard):.1f} s'
          f'{" (transcribed at half speed, times scaled back)" if half_speed else ""}; tuning {cents:+.0f} cents' if heard else 'no notes heard')


# ---------------------------------------------------------------- check

def stored_tuning(out):
    """The recording's tuningCents as the library holds it (piece.json), or None."""
    path = os.path.join(out, 'piece.json')
    if not os.path.exists(path):
        return None
    provenance = (load(out, 'piece.json').get('recording') or {}).get('provenance')
    try:
        held = json.loads(provenance) if isinstance(provenance, str) else provenance
    except ValueError:
        return None
    cents = held.get('tuningCents') if isinstance(held, dict) else None
    return cents if isinstance(cents, (int, float)) else None



def score_pitch_shift(out):
    """How many semitones the heard notes sit above the score's pitch: the recording's stored tuning in
    whole semitones (the capo 2 take of a capo 1 score carries +100 cents), less what `transcribe --retune`
    already took off. The same rule as verify's (verifySync.ts, heardInScorePitch); under half a semitone
    moves nothing, since those notes round to the score's names anyway."""
    meta = load(out, 'transcription.json') if os.path.exists(os.path.join(out, 'transcription.json')) else {}
    already = (meta.get('retune') or {}).get('semitones', 0)
    return int(math.floor((stored_tuning(out) or 0) / 100 + 0.5)) - already


def load_heard(out):
    """notes.json in the score's pitch, and how far it was moved (score_pitch_shift)."""
    heard, shift = load(out, 'notes.json'), score_pitch_shift(out)
    if shift:
        print(f"heard notes taken {abs(shift)} semitone{'s' if abs(shift) > 1 else ''} {'down' if shift > 0 else 'up'}: the recording's stored tuning is {stored_tuning(out):+g} cents")
        heard = [{**n, 'pitch': n['pitch'] - shift} for n in heard]
    return heard, shift

def check(out):
    (heard, moved), score = load_heard(out), load(out, 'score.json')
    if not heard:
        sys.exit('check: nothing was heard')
    fits, ha, hs = key_fits(heard, score['sounding'])
    best = max(fits, key=fits.get)
    runner = max(v for k, v in fits.items() if k != best)
    # Tuning as transcribe measured it from the audio; a Basic Pitch-era run carries bends instead.
    meta = load(out, 'transcription.json') if os.path.exists(os.path.join(out, 'transcription.json')) else {}
    bends = [b for n in heard for b in n['bends']]
    cents = meta.get('tuningCents', float(np.median(bends)) * 100 / 3 if bends else 0.0)
    span = max(n['end'] for n in heard) - heard[0]['start']
    marked = score['tempo'][0]['bpm'] if score['tempo'] else None
    score_seconds = (score['measures'][-1]['position'] + score['measures'][-1]['duration']) * 4 * 60 / (marked or 120)
    result = {'shift': best, 'fit': fits[best], 'runnerUp': runner, 'fits': fits, 'tuningCents': cents,
              'heardNotes': len(heard), 'heardSeconds': span, 'notesPerSecond': len(heard) / max(span, 1e-6),
              'scoreNotes': len(score['sounding']), 'scoreSecondsAtMarkedTempo': score_seconds,
              'audioPitchClasses': {PC_NAMES[i]: round(float(ha[i]), 2) for i in np.argsort(-ha)[:7]},
              'scorePitchClasses': {PC_NAMES[i]: round(float(hs[i]), 2) for i in np.argsort(-hs)[:7]}}
    flags = []
    if best != 0:
        flags.append(f'the recording fits the score best {best:+d} semitones away: capo or tuning differs')
    # A fourth or fifth away shares all but one pitch class of a diatonic or modal tune, so
    # a runner-up near 0.8 is normal; only a near tie says the key is in doubt.
    if fits[best] - runner < 0.05:
        flags.append(f'the key fit is ambiguous ({fits[best]:.2f} vs {runner:.2f})')
    if abs(cents) > OFF_PITCH:
        flags.append(f'the instrument is {cents:+.0f} cents off concert pitch: semitone matches may slip; transcribe again with --retune')
    # How far the recording sounds from the score, against what the synth following it is told.
    retuned = meta.get('retune')
    # Notes taken down by the stored tuning sound that much further from the score than they were named.
    sounds = (retuned['recordingCents'] if retuned else cents) + 100 * moved
    stored = stored_tuning(out)
    result['recordingCents'], result['storedTuningCents'], result['scorePitchShift'] = sounds, stored, moved
    if abs(sounds - (stored or 0)) > STORED_TUNING_MARGIN and best == 0:
        flags.append(f"the recording sounds {sounds:+.0f} cents from the score, its stored tuning is {'unset' if stored is None else f'{stored:+.0f}'}: the synth following it will be off; $T tuning --cents {sounds:.0f} --write")
    result['flags'] = flags
    save(out, 'check.json', result)
    print(f'key fit {best:+d} semitones: {fits[best]:.2f} (next best {runner:.2f}); tuning {cents:+.0f} cents')
    print(f'heard {len(heard)} notes over {span:.1f} s ({result["notesPerSecond"]:.1f}/s); score {len(score["sounding"])} notes, {score_seconds:.0f} s at its marked {marked} bpm')
    for f in flags:
        print(f'FLAG: {f}')


# ---------------------------------------------------------------- structure

def proximity(heard, T, dt):
    """For each pitch class and exact pitch, how close (0..1) an onset is at each frame."""
    radius = max(1, int(round(0.08 / dt)))
    kernel = np.exp(-((np.arange(-radius, radius + 1) * dt / 0.04) ** 2))
    pc = np.zeros((12, T), np.float32)
    exact = {}
    for n in heard:
        i = int(round(n['start'] / dt))
        lo, hi = max(0, i - radius), min(T, i + radius + 1)
        if lo >= hi:
            continue
        k = kernel[lo - i + radius: hi - i + radius] * min(1.0, 0.4 + n['amp'])
        np.maximum(pc[n['pitch'] % 12, lo:hi], k, out=pc[n['pitch'] % 12, lo:hi])
        e = exact.setdefault(n['pitch'], np.zeros(T, np.float32))
        np.maximum(e[lo:hi], k, out=e[lo:hi])
    return pc, exact


def wholes(wb):
    """How long a written bar is played, in whole notes: its contents, except that an empty bar
    is as long as its time signature says — an unfinished score's placeholder rests seldom fill
    it exactly, and the performer plays the bar, not the rests."""
    return wb['duration'] if wb['notes'] or not wb.get('signature') else wb['signature']


def segment_scores(written, bars, W, pc, exact, dt, T, miss=0.35):
    """seg[b, w, t]: what bar b scores if it starts at frame t with W[w] seconds a whole note."""
    zero = np.zeros(T, np.float32)
    seg = np.full((len(bars), len(W), T), -np.inf, np.float32)
    lengths = np.zeros((len(bars), len(W)), np.int32)
    for bi, b in enumerate(bars):
        wb = written[str(b)]
        for wi, w in enumerate(W):
            L = max(1, int(round(wholes(wb) * w / dt)))
            lengths[bi, wi] = L
            if L >= T:
                continue
            total = np.full(T - L, -miss * len(wb['notes']), np.float32)
            for off, midi in wb['notes']:
                o = int(round(off * w / dt))
                total += 0.6 * pc[midi % 12][o:o + T - L] + 0.4 * exact.get(midi, zero)[o:o + T - L]
            seg[bi, wi, :T - L] = total
    return seg, lengths


HOLDS = (1.2, 1.45, 1.75, 2.1)


def hold_cost(factor):
    """What holding a bar `factor` times its tempo's length costs: about a missed note and a half for
    a fifth longer, rising with the stretch, and always under a jump to anywhere (3.0)."""
    return 1.5 + 1.5 * math.log2(factor)


def hold_grid(W, ratio, holds):
    """The tempo grid extended on the slow side, and each hold as grid steps with its cost: a bar
    held `factor` times as long is scored at tempo index w + steps while the tempo carried on is w's.
    Little Drummer Boy (RUNS.md run 18): steady at 85–93 bpm but bar 52 held to 73 and bar 62 to 53;
    a tempo that may move 3% a bar cannot follow a single bar 20–60% long, so both searches lost
    the score there — the free one jumped back to bar 1, the fixed one fell behind and stopped."""
    if not holds:
        return W, []
    levels = [(int(round(math.log(f) / math.log(ratio))), hold_cost(f)) for f in holds]
    extra = max(k for k, _ in levels)
    return np.concatenate([W, W[-1] * ratio ** np.arange(1, extra + 1, dtype=np.float32)]).astype(np.float32), levels


def arrivals(t, L, nw, levels, start_score, seg_at, NEG):
    """Each state's best way to END at frame t: its bar played at its tempo, or held. `start_score(sc)`
    reads the DP at the bars' start frames, `seg_at(k, sc)` the bar's score there at tempo index w + k.
    Returns the arrivals and the hold level each used (0: none)."""
    s = t - L[:, :nw]
    sc = np.clip(s, 0, None)
    arrive = np.where(s >= 0, start_score(sc) + seg_at(0, sc), NEG)
    used = np.zeros(arrive.shape, np.int8)
    for h, (k, cost) in enumerate(levels, 1):
        s = t - L[:, k:k + nw]
        sc = np.clip(s, 0, None)
        held = np.where(s >= 0, start_score(sc) + seg_at(k, sc) - cost, NEG)
        better = held > arrive
        arrive = np.where(better, held, arrive)
        used = np.where(better, np.int8(h), used)
    return arrive, used


def search(score, heard, dt, W, steps, end_seconds, gap=0.6, structural=0.8, anywhere=3.0, start_free=None, ratio=None, holds=()):
    """Which written bar is played when: the best path of bars over the audio frames.

    A bar follows its predecessor in the score's own performed order for free; a jump to a
    bar the score itself jumps to (a repeat start, an ending) costs `structural`; any other
    jump `anywhere`. Tempo moves at most `steps` grid steps a bar; with `holds` (factors, on a grid
    of `ratio`) a bar may also be held that much longer, at `hold_cost`, the tempo carried on unmoved.
    Audio before the first bar and after the last costs `gap` a second. Returns rows of (bar, start,
    end, tempo index).
    """
    written = score['written']
    bars = sorted(int(b) for b in written)
    index = {b: i for i, b in enumerate(bars)}
    nb, nw = len(bars), len(W)
    T = int(end_seconds / dt) + 2
    pc, exact = proximity(heard, T, dt)
    W_all, levels = hold_grid(W, ratio, holds)
    seg, L = segment_scores(written, bars, W_all, pc, exact, dt, T)
    free = np.zeros((nb, nb), bool)                                   # [from, to]: the score's own steps
    for a, b in score['edges']:
        free[index[a], index[b]] = True
    for b in bars:
        if b + 1 in index:
            free[index[b], index[b + 1]] = True
    starts = np.array([b in set(score['structuralStarts']) for b in bars])
    first = index[score['order'][0]]
    start_cost = np.where(starts, structural, anywhere).astype(np.float32)
    start_cost[first] = 0
    NEG = np.float32(-1e9)
    V = np.full((nb, nw, T), NEG, np.float32)
    back_bar = np.full((nb, nw, T), -1, np.int16)
    back_w = np.full((nb, nw, T), -1, np.int16)
    back_h = np.zeros((nb, nw, T), np.int8)                           # the previous bar's hold
    best = (NEG, None)
    bar_idx = np.arange(nb)[:, None]
    w_idx = np.arange(nw)[None, :]
    start_limit = T if start_free is None else int(start_free / dt)
    for t in range(T):
        # Bars that END at t: started at t - L, scored there (or held, and scored longer).
        arrive, used = arrivals(t, L, nw, levels, lambda sc: V[bar_idx, w_idx, sc], lambda k, sc: seg[bar_idx, w_idx + k, sc], NEG)
        if arrive.max() > NEG / 2:
            # Finish here: the rest of the audio unexplained.
            fin = arrive - gap * max(0.0, end_seconds - t * dt)
            k = np.unravel_index(np.argmax(fin), fin.shape)
            if fin[k] > best[0]:
                best = (fin[k], (k[0], k[1], t, int(used[k])))
            # Tempo smoothing: the next bar's tempo within `steps` of this one's.
            M = np.full((nb, nw), NEG, np.float32)
            Mw = np.zeros((nb, nw), np.int16)
            for d in range(-steps, steps + 1):
                shifted = np.full((nb, nw), NEG, np.float32)
                if d >= 0:
                    shifted[:, d:] = arrive[:, :nw - d]
                else:
                    shifted[:, :d] = arrive[:, -d:]
                better = shifted > M
                M = np.where(better, shifted, M)
                Mw = np.where(better, (w_idx - d).astype(np.int16), Mw)
            # Free steps: the best predecessor along the score's own order.
            cand = np.where(free[:, :, None], M[:, None, :], NEG)        # [from, to, w]
            src = np.argmax(cand, axis=0)                                 # [to, w]
            val = np.take_along_axis(cand, src[None], axis=0)[0]
            # Jumps: from the best bar anywhere.
            top = np.argmax(M, axis=0)                                    # [w]
            topv = M[top, np.arange(nw)]
            jump = topv[None, :] - np.where(starts, structural, anywhere)[:, None]
            take_jump = jump > val
            val = np.where(take_jump, jump, val)
            src = np.where(take_jump, top[None, :], src)
            better = val > V[:, :, t]
            V[:, :, t] = np.where(better, val, V[:, :, t])
            back_bar[:, :, t] = np.where(better, src, back_bar[:, :, t])
            src_w = Mw[src, np.arange(nw)[None, :]]
            back_w[:, :, t] = np.where(better, src_w, back_w[:, :, t])
            back_h[:, :, t] = np.where(better, used[src, src_w], back_h[:, :, t])
        if t < start_limit:
            # Start here: the audio before it unexplained.
            fresh = -gap * t * dt - start_cost[:, None]
            better = fresh > V[:, :, t]
            V[:, :, t] = np.where(better, fresh, V[:, :, t])
            back_bar[:, :, t] = np.where(better, -1, back_bar[:, :, t])
    if best[1] is None:
        return [], float(NEG)
    rows = []
    bi, wi, t_end, h = best[1]
    while True:
        start = t_end - L[bi, wi + (levels[h - 1][0] if h else 0)]
        rows.append((bars[bi], start * dt, t_end * dt, wi))
        pb, pw, ph = back_bar[bi, wi, start], back_w[bi, wi, start], back_h[bi, wi, start]
        if pb < 0:
            break
        bi, wi, t_end, h = int(pb), int(pw), start, int(ph)
    rows.reverse()
    return rows, float(best[0])


def onset_scores(written, bars, W, heard, dt, T, reward=1.0):
    """seg as segment_scores gives it, except that a bar with no written notes scores a heard
    onset at its bar line instead of nothing: an unwritten bar is placed by where something is
    played, and between its neighbours by the tempo."""
    pc, exact = proximity(heard, T, dt)
    seg, lengths = segment_scores(written, bars, W, pc, exact, dt, T)
    onset = pc.max(axis=0) * reward
    for bi, b in enumerate(bars):
        if written[str(b)]['notes']:
            continue
        for wi in range(len(W)):
            L = lengths[bi, wi]
            if L < T:
                seg[bi, wi, :T - L] = onset[:T - L]
    return seg, lengths


def follow(score, heard, dt, W, steps, end_seconds, prior=None, window=None, gap=0.6, ratio=None, holds=()):
    """The fixed-order search: where each bar of the score's own performed order falls.

    No jumps: performed bar k+1 follows performed bar k, so lookalike bars and unwritten ones
    cannot pull the path elsewhere. Tempo moves at most `steps` grid steps a bar; audio before
    the first bar and after the last costs `gap` a second, so a recording that stops early ends
    the path early. With `prior` (seconds at each performed bar line, None where unknown) and
    `window`, bar k may only start within `window` seconds of prior[k]: a tighten of an existing
    sync, which cannot wander off it. Returns rows of (bar, start, end, tempo index).
    """
    written, order = score['written'], score['order']
    bars = sorted(int(b) for b in written)
    index = {b: i for i, b in enumerate(bars)}
    K, nw = len(order), len(W)
    T = int(end_seconds / dt) + 2
    W_all, levels = hold_grid(W, ratio, holds)                         # a bar may be held (search's holds)
    seg, L = onset_scores(written, bars, W_all, heard, dt, T)
    row_bar = np.array([index[b] for b in order])
    LR = L[row_bar]                                                   # [row, w]
    lo = np.zeros(K + 1, np.int64)
    hi = np.full(K + 1, T, np.int64)
    if prior is not None and window is not None:
        for k, p in enumerate(prior[:K + 1]):
            if p is not None:
                lo[k], hi[k] = max(0, int((p - window) / dt)), min(T, int((p + window) / dt) + 1)
    NEG = np.float32(-1e9)
    S = np.full((K, nw, T), NEG, np.float32)                          # row k STARTS at t, tempo w
    back_w = np.full((K, nw, T), -1, np.int16)                        # the previous row's tempo
    back_h = np.zeros((K, nw, T), np.int8)                            # the previous row's hold
    best = (NEG, None)
    k_idx = np.arange(K)[:, None]
    w_idx = np.arange(nw)[None, :]
    for t in range(T):
        if lo[0] <= t < hi[0]:
            S[0, :, t] = np.maximum(S[0, :, t], -gap * t * dt)
        # Rows that END at t: started at t - L, scored there (or held, and scored longer).
        arrive, used = arrivals(t, LR, nw, levels, lambda sc: S[k_idx, w_idx, sc], lambda k, sc: seg[row_bar[:, None], w_idx + k, sc], NEG)
        if arrive.max() <= NEG / 2:
            continue
        # Finish here: the rest of the audio unexplained (the last row's end must sit in its window).
        fin = arrive - gap * max(0.0, end_seconds - t * dt)
        if not lo[K] <= t < hi[K]:
            fin[K - 1] = NEG
        k = np.unravel_index(np.argmax(fin), fin.shape)
        if fin[k] > best[0]:
            best = (fin[k], (int(k[0]), int(k[1]), t, int(used[k])))
        # The next row starts here, its tempo within `steps` of this one's.
        M = np.full((K, nw), NEG, np.float32)
        Mw = np.zeros((K, nw), np.int16)
        for d in range(-steps, steps + 1):
            shifted = np.full((K, nw), NEG, np.float32)
            if d >= 0:
                shifted[:, d:] = arrive[:, :nw - d]
            else:
                shifted[:, :d] = arrive[:, -d:]
            better = shifted > M
            M = np.where(better, shifted, M)
            Mw = np.where(better, (w_idx - d).astype(np.int16), Mw)
        nxt = np.arange(1, K)
        allowed = (lo[nxt] <= t) & (t < hi[nxt])
        cand = np.where(allowed[:, None], M[:-1], NEG)
        better = cand > S[1:, :, t]
        S[1:, :, t] = np.where(better, cand, S[1:, :, t])
        back_w[1:, :, t] = np.where(better, Mw[:-1], back_w[1:, :, t])
        back_h[1:, :, t] = np.where(better, np.take_along_axis(used[:-1], Mw[:-1].astype(np.int64), axis=1), back_h[1:, :, t])
    if best[1] is None:
        return [], float(NEG)
    rows = []
    k, wi, t_end, h = best[1]
    while k >= 0:
        start = t_end - L[row_bar[k], wi + (levels[h - 1][0] if h else 0)]
        rows.append((order[k], start * dt, t_end * dt, wi))
        pw, ph = back_w[k, wi, start], back_h[k, wi, start]
        if k == 0 or pw < 0:
            break
        k, wi, t_end, h = k - 1, int(pw), start, int(ph)
    rows.reverse()
    return rows, float(best[0])


def follow_path(score, heard, end_seconds, prior=None, window=None):
    """The fixed-order search, coarse then fine, then the ending it cannot reach on its own."""
    coarse = tempo_grid(40, 320, 1.05)
    rows, _ = follow(score, heard, 0.03, coarse, 1, end_seconds, prior, window)
    if not rows:
        sys.exit('structure: no path found in the score\'s order' + (' near the existing sync' if window else ''))
    centre = float(np.median([240 / coarse[r[3]] for r in rows]))
    dt = 0.01 if end_seconds < 240 else 0.02
    rows, total = follow(score, heard, dt, tempo_grid(centre / 1.3, centre * 1.3, 1.015), 2, end_seconds, prior, window, ratio=1.015, holds=HOLDS)
    rows, closed = close_ending(rows, score, heard)
    return rows, total, closed


def found_rows(rows, written, heard):
    """Per row: the bar, where it is, its tempo, and how many of its written notes a heard note
    of the same pitch class answers within 70 ms."""
    heard_start = np.array([n['start'] for n in heard])
    heard_pitch = np.array([n['pitch'] for n in heard])
    out = []
    for bar, start, end, wi in rows:
        wb = written[str(bar)]
        w = (end - start) / wholes(wb)
        found = sum(1 for off, midi in wb['notes']
                    if np.any((np.abs(heard_start - (start + off * w)) <= 0.07) & (heard_pitch % 12 == midi % 12)))
        out.append({'bar': bar, 'start': round(start, 3), 'end': round(end, 3), 'qbpm': round(240 / w, 1),
                    'notes': len(wb['notes']), 'found': found})
    return out


def weak_runs(report_rows, at_least=3):
    """Runs of consecutive weak bars (written notes, under 60% found): where a recording leaves
    the order it was held to — the fixed-order search's only way of saying so."""
    runs, run = [], []
    for i, r in enumerate(report_rows):
        if r['notes'] >= 3 and r['found'] / r['notes'] < 0.6:
            run.append(i)
            continue
        if r['notes'] >= 3 and run:
            if len(run) >= at_least:
                runs.append(run)
            run = []
    if len(run) >= at_least:
        runs.append(run)
    return [{'fromRow': run[0], 'toRow': run[-1], 'bars': [report_rows[i]['bar'] for i in run]} for run in runs]


def unexplained(rows, heard, bars=2):
    """Notes heard more than `bars` bar-lengths before the path starts or after it ends: music
    the path does not account for. A free search would have jumped to explain it; a fixed-order
    one stops instead, so this is the other way it says the recording left the score's order
    (or plays an intro or an ending the score does not have)."""
    if not rows or not heard:
        return {}
    bar = float(np.median([r[2] - r[1] for r in rows]))
    first, last = heard[0]['start'], max(n['start'] for n in heard)
    out = {}
    if rows[0][1] - first > bars * bar:
        out['beforeSeconds'] = round(rows[0][1] - first, 2)
    if last - rows[-1][2] > bars * bar:
        out['afterSeconds'] = round(last - rows[-1][2], 2)
    return out


def tempo_grid(low_bpm, high_bpm, ratio):
    """Seconds per whole note, geometric between two quarter-note tempos."""
    count = int(math.ceil(math.log(high_bpm / low_bpm) / math.log(ratio))) + 1
    return np.array([240 / (low_bpm * ratio ** i) for i in range(count)][::-1], np.float32)


def found_fraction(rows, written, heard_start, heard_pitch, shift=0.0, tol=0.07):
    ex = pcf = total = 0
    for bar, start, end, _ in rows:
        wb = written[str(bar)]
        w = (end - start) / wholes(wb)
        for off, midi in wb['notes']:
            t = start + off * w + shift
            near = np.abs(heard_start - t) <= tol
            ex += bool(np.any(near & (heard_pitch == midi)))
            pcf += bool(np.any(near & (heard_pitch % 12 == midi % 12)))
            total += 1
    return ex / max(total, 1), pcf / max(total, 1), total


def find_path(score, heard, end_seconds):
    """The bar search, coarse then fine, then the ending it cannot reach on its own."""
    # Pass 1, coarse and wide: the score's marked tempo is not trusted.
    coarse = tempo_grid(40, 320, 1.05)
    rows, _ = search(score, heard, 0.03, coarse, 1, end_seconds)
    if not rows:
        sys.exit('structure: no path found')
    centre = float(np.median([240 / coarse[r[3]] for r in rows]))
    # Pass 2, fine, around what pass 1 heard.
    dt = 0.01 if end_seconds < 240 else 0.02
    rows, total = search(score, heard, dt, tempo_grid(centre / 1.3, centre * 1.3, 1.015), 2, end_seconds, ratio=1.015, holds=HOLDS)
    rows, closed = close_ending(rows, score, heard)
    return rows, total, closed


def close_ending(rows, score, heard, missing_at_most=2, window=0.15):
    """A held-back ending. The search moves its tempo a step or two a bar, so a final
    ritardando or a chord placed late leaves it a bar or two short of the score's end. When
    the path follows the score's order and only that much is missing, each missing bar starts
    at the first onset where most of its downbeat's exact pitches sound within `window`
    (exact, not pitch class: the bar before often shares the chord's pitch classes), and the
    bar before ends there. Returns the rows and how many were placed this way."""
    order, written = score['order'], score['written']
    missing = len(order) - len(rows)
    if not 0 < missing <= missing_at_most or [r[0] for r in rows] != order[:len(rows)]:
        return rows, 0
    starts = np.array([n['start'] for n in heard])
    pitches = np.array([n['pitch'] for n in heard])
    rows, closed = list(rows), 0
    for bar in order[len(rows):]:
        prev, s0, e0, wi = rows[-1]
        down = {midi for off, midi in written[str(bar)]['notes'] if off == 0}
        if not down:
            break
        best = None
        # In a ritardando each bar outlasts the one before, and the bar it follows was itself
        # given that bar's length: so the downbeat may come well past it (run 14: the final
        # chord 2.2× a bar late). The earliest onset sounding the most of it wins.
        for t in starts[(starts >= s0 + 0.6 * (e0 - s0)) & (starts <= e0 + 2 * (e0 - s0))]:
            sounding = set(pitches[(starts >= t - 0.01) & (starts <= t + window)].tolist()) & down
            if len(sounding) * 2 >= len(down) and (best is None or len(sounding) > best[1]):
                best = (float(t), len(sounding))
        if best is None:
            break
        whole = (e0 - s0) / wholes(written[str(prev)])
        rows[-1] = (prev, s0, best[0], wi)
        rows.append((bar, best[0], best[0] + wholes(written[str(bar)]) * whole, wi))
        closed += 1
    return rows, closed


def wav_seconds(path):
    """The recording's own length, which a sync must stay inside (align.ts verify refuses past it).
    Not the last heard note's end: MuScriptor's notes run on past the file (Little Drummer Boy: 161.38 s
    of notes on a 160.33 s download). Recorded in structure.json so a sibling run without audio has it."""
    if not os.path.exists(path):
        return None
    with wave.open(path, 'rb') as w:
        return w.getnframes() / w.getframerate()


def structure(out, fixed=False, near_sync=None):
    score, (heard, _) = load(out, 'score.json'), load_heard(out)
    heard_end = max(n['end'] for n in heard)
    end_seconds = heard_end + 0.5
    media_seconds = wav_seconds(os.path.join(out, 'audio', 'mono.wav'))
    if media_seconds:
        # No bar may end past the file, less the margin align.ts verify keeps for YouTube's streams.
        end_seconds = min(end_seconds, media_seconds - 0.05)
    prior = score.get('existingSync')
    if near_sync is not None and not prior:
        sys.exit('structure: --near-sync needs the recording\'s existing sync (score.json existingSync: rerun align.ts score after fetch)')
    if fixed:
        rows, total, closed = follow_path(score, heard, end_seconds, prior if near_sync is not None else None, near_sync)
    else:
        rows, total, closed = find_path(score, heard, end_seconds)
    heard_start = np.array([n['start'] for n in heard])
    heard_pitch = np.array([n['pitch'] for n in heard])
    written = score['written']
    report_rows = found_rows(rows, written, heard)
    ex, pcf, notes = found_fraction(rows, written, heard_start, heard_pitch)
    rng = np.random.default_rng(1)
    chance = float(np.mean([found_fraction(rows, written, heard_start, heard_pitch, rng.choice([-1, 1]) * rng.uniform(0.3, 0.9))[1] for _ in range(10)]))
    # Downbeats: how far the bar line sits from a heard note that belongs on it.
    offsets = []
    for r in report_rows:
        pcs = {midi % 12 for off, midi in written[str(r['bar'])]['notes'] if off == 0}
        near = [abs(h - r['start']) for h, p in zip(heard_start, heard_pitch) if p % 12 in pcs and abs(h - r['start']) <= 0.1]
        if near:
            offsets.append(min(near))
    order = score['order']
    follows = [r['bar'] for r in report_rows] == order[:len(report_rows)]
    departures = [i for i in range(1, len(report_rows)) if [report_rows[i - 1]['bar'], report_rows[i]['bar']] not in score['edges']
                  and report_rows[i]['bar'] != report_rows[i - 1]['bar'] + 1]
    tempos = [r['qbpm'] for r in report_rows]
    summary = {
        'bars': len(report_rows), 'start': report_rows[0]['start'], 'end': report_rows[-1]['end'], 'audioEnd': heard_end,
        'mediaSeconds': media_seconds,
        'foundPitchClass': pcf, 'foundExact': ex, 'chance': chance, 'scoreNotes': notes,
        'downbeatsHeard': len(offsets), 'downbeatMedianMs': 1000 * float(np.median(offsets)) if offsets else None,
        'downbeat90Ms': 1000 * float(np.percentile(offsets, 90)) if offsets else None,
        'tempoMin': min(tempos), 'tempoMax': max(tempos), 'tempoMedian': float(np.median(tempos)),
        'followsScoreOrder': follows, 'performedOrdinals': len(order),
        'closedEnding': closed,
        'departures': [{'row': i, 'from': report_rows[i - 1]['bar'], 'to': report_rows[i]['bar']} for i in departures],
        'weakBars': [{'row': i, **r} for i, r in enumerate(report_rows) if r['notes'] >= 3 and r['found'] / r['notes'] < 0.6],
        'mode': 'fixed' if fixed else 'free', 'nearSync': near_sync,
        # Bars with no written notes: placed by heard onsets and the tempo, nothing to confirm them.
        'onsetOnly': [{'row': i, 'bar': r['bar']} for i, r in enumerate(report_rows) if r['notes'] == 0],
        'weakRuns': weak_runs(report_rows),
        'unexplained': unexplained(rows, heard),
    }
    if prior:
        moved = [r['start'] - prior[i] for i, r in enumerate(report_rows) if i < len(prior) and prior[i] is not None]
        if moved:
            summary['fromExistingSync'] = {'medianMs': 1000 * float(np.median(moved)), 'abs90Ms': 1000 * float(np.percentile(np.abs(moved), 90)),
                                           'absMaxMs': 1000 * float(np.max(np.abs(moved))), 'bars': len(moved)}
    save(out, 'structure.json', {'summary': summary, 'rows': report_rows})
    speed = load(out, 'transcription.json').get('speed', 1.0) if os.path.exists(os.path.join(out, 'transcription.json')) else 1.0
    summary['transcriptionSpeed'] = speed
    lines = [f'# Alignment report', '',
             f"- **Transcribed at:** {'half speed (times scaled back)' if speed == 0.5 else 'full speed'}; {len(heard)} notes heard",
             f"- **Order:** {' '.join(str(r['bar']) for r in report_rows)}",
             (f"- **Search:** held to the score's performed order{f' within {near_sync:.2f} s of the existing sync' if near_sync is not None else ''} "
              f"(fixed-order search: assumed, not tested; see weak runs) — {len(report_rows)} of {len(order)} performed bars"
              if fixed else f"- **Follows the score's performed order:** {'yes' if follows else 'NO'} ({len(report_rows)} of {len(order)} performed bars)"),
             f"- **Span:** {summary['start']:.2f}–{summary['end']:.2f} s of {summary['audioEnd']:.2f} s heard"
             + (f"; the file is {summary['mediaSeconds']:.2f} s, and no bar line may pass it" if summary.get('mediaSeconds') else ''),
             *([f"- **Held-back ending:** the last {closed} bar(s) placed at their downbeat's notes, past the search's reach"] if closed else []),
             f"- **Notes found:** {pcf:.0%} by pitch class, {ex:.0%} exact, of {notes}; chance {chance:.0%}",
             f"- **Downbeats:** {len(offsets)} heard, median {summary['downbeatMedianMs'] or 0:.0f} ms, 90th percentile {summary['downbeat90Ms'] or 0:.0f} ms",
             f"- **Tempo:** {summary['tempoMin']:.0f}–{summary['tempoMax']:.0f} bpm (median {summary['tempoMedian']:.0f})",
             *([f"- **From the existing sync:** bar lines moved {summary['fromExistingSync']['medianMs']:+.0f} ms (median, signed), "
                f"90% within {summary['fromExistingSync']['abs90Ms']:.0f} ms, at most {summary['fromExistingSync']['absMaxMs']:.0f} ms"]
               if 'fromExistingSync' in summary else []),
             *([f"- **Placed by onsets only** (no written notes): {len(summary['onsetOnly'])} bars"] if summary['onsetOnly'] else []), '',
             '| row | bar | start | end | bpm | found |', '|---|---|---|---|---|---|']
    lines += [f"| {i} | {r['bar']} | {r['start']:.2f} | {r['end']:.2f} | {r['qbpm']:.0f} | {r['found']}/{r['notes']} |" for i, r in enumerate(report_rows)]
    with open(os.path.join(out, 'report.md'), 'w') as f:
        f.write('\n'.join(lines) + '\n')
    head = lines[2:]
    print('\n'.join(head[:head.index('')]))
    if departures:
        print('DEPARTURES: ' + ', '.join(f"row {d['row']}: {d['from']}→{d['to']}" for d in summary['departures']))
    if summary['weakBars']:
        print('WEAK BARS: ' + ', '.join(f"row {w['row']} (bar {w['bar']}, {w['found']}/{w['notes']})" for w in summary['weakBars']))
    longest = run = 0
    for i, o in enumerate(summary['onsetOnly']):
        run = run + 1 if i and o['row'] == summary['onsetOnly'][i - 1]['row'] + 1 else 1
        longest = max(longest, run)
    if fixed and longest >= 4 and near_sync is None:
        # Nothing but the tempo holds a long unwritten stretch: it can stretch to fill whatever audio follows.
        print(f'UNWRITTEN STRETCH: {longest} bars in a row placed by onsets and the tempo alone; '
              'with an existing sync pass --near-sync, otherwise trust those bar lines only after listening')
    if fixed and summary['unexplained']:
        u = summary['unexplained']
        print('UNEXPLAINED (the recording may leave the score\'s order, or play what the score does not; compare the free search): '
              + ', '.join(([f"{u['beforeSeconds']:.1f} s of notes before the first bar"] if 'beforeSeconds' in u else [])
                          + ([f"{u['afterSeconds']:.1f} s of notes after the last"] if 'afterSeconds' in u else [])))
    if fixed and summary['weakRuns']:
        print('WEAK RUNS (the recording may leave the score\'s order here; compare the free search): '
              + ', '.join(f"rows {r['fromRow']}–{r['toRow']} (bars {' '.join(map(str, r['bars']))})" for r in summary['weakRuns']))


# ---------------------------------------------------------------- selftest

def perform(rng, written, played, whole, drift=0.0, held=None, hold_at=None):
    """A synthetic transcription of `played`: steady or drifting tempo, an optional final
    ritardando over the last two bars, single bars held longer (`hold_at`: position → factor,
    the tempo after them unchanged), notes missed, octave errors and spurious notes, as a
    transcriber hears them. Returns the notes, the true bar starts and the end."""
    heard, truth, t = [], [], 1.0 + rng.uniform(0, 1)
    for b in played:
        w = whole * (1 + drift) ** len(truth)
        if held and len(truth) >= len(played) - 2:
            w *= held                                                      # a final ritardando: the last two bars
        w *= (hold_at or {}).get(len(truth), 1.0)                          # a bar held: the tempo comes back after
        truth.append((b, t))
        for off, midi in written[str(b)]['notes']:
            if rng.random() < 0.12:
                continue                                                   # missed by the transcriber
            at = t + off * w + rng.normal(0, 0.012)
            pitch = midi + (12 if rng.random() < 0.08 else 0)              # octave errors
            heard.append({'start': at, 'end': at + 0.3, 'pitch': pitch, 'amp': 0.6, 'bends': []})
        for _ in range(rng.integers(0, 3)):                                # spurious notes
            at = t + rng.uniform(0, written[str(b)]['duration'] * w)
            heard.append({'start': at, 'end': at + 0.2, 'pitch': int(rng.integers(40, 80)), 'amp': 0.3, 'bends': []})
        t += written[str(b)]['duration'] * w
    heard.sort(key=lambda n: n['start'])
    return heard, truth, t


def selftest_tuning():
    """A recording off pitch: when to retune, and how far it sounds from a score named either way."""
    cases = [(retune_cents(-48), 48), (retune_cents(3), 0), (retune_cents(-35), 0), (retune_cents(36), -36),
             (recording_cents(-48, 0), -48), (recording_cents(-48, 1), 52), (recording_cents(52, -1), -48)]
    bad = [(got, want) for got, want in cases if got != want]
    print(f"{'FAIL' if bad else 'ok  '} tuning: {bad or 'A=428 is -48 from open E♭, +52 from open D'}")
    return ['tuning'] if bad else []


def selftest_score_pitch():
    """Heard notes into the score's pitch by the stored tuning, never twice (RUNS.md run 16's capo 2 take)."""
    import tempfile
    bad = []
    for cents, retuned, want in [(100, None, 1), (100, 1, 0), (-48, None, 0), (52, None, 1), (-100, None, -1), (None, None, 0)]:
        with tempfile.TemporaryDirectory() as out:
            save(out, 'piece.json', {'recording': {'provenance': json.dumps({} if cents is None else {'tuningCents': cents})}})
            if retuned is not None:
                save(out, 'transcription.json', {'retune': {'semitones': retuned}})
            save(out, 'notes.json', [{'start': 0.0, 'end': 0.1, 'pitch': 64, 'amp': 1.0, 'bends': []}])
            heard, shift = load_heard(out)
            if shift != want or heard[0]['pitch'] != 64 - want:
                bad.append((cents, retuned, shift))
    print(f"{'FAIL' if bad else 'ok  '} score pitch: {bad or '+100 cents comes down a semitone, once'}")
    return ['score pitch'] if bad else []


def selftest(_out):
    """Both searches against synthetic performances with known answers. The free search: drift, a
    cut, a jump. The fixed-order search: the same, lookalike and unwritten bars, the tighten of an
    early sync — and a recording that leaves the score's order must come out flagged."""
    rng = np.random.default_rng(7)
    nb = 12
    written = {str(b): {'duration': 1.0 if b != 5 else 1.5,
                        'notes': [[k / 4, int(rng.integers(45, 70))] for k in range(4 if b != 5 else 6)]} for b in range(1, nb + 1)}
    for b in written.values():  # a bass note under each downbeat, as fingerstyle has
        b['notes'].append([0.0, int(rng.integers(38, 45))])
    order = list(range(1, 9)) + list(range(1, 9)) + list(range(9, 13))   # a repeat of 1–8
    score = {'written': written, 'order': order, 'structuralStarts': [1, 9],
             'edges': [[order[i], order[i + 1]] for i in range(len(order) - 1)]}
    failures = selftest_tuning() + selftest_score_pitch()

    def judge(name, rows, played, truth, flagged=None):
        got = [r[0] for r in rows]
        worst = max(abs(r[1] - tt) for r, (_, tt) in zip(rows, truth)) if len(rows) == len(truth) else float('inf')
        ok = got == played and worst < 0.05 if flagged is None else flagged
        detail = f'{len(got)} bars, worst bar line {worst * 1000:.0f} ms' if flagged is None else 'flagged' if flagged else 'NOT flagged'
        print(f"{'ok  ' if ok else 'FAIL'} {name}: {detail}")
        if not ok:
            failures.append(name)
            print(f'     expected {played}\n     found    {got}')

    cases = {
        'steady, as written': (order, 1.15, 0.0),
        'drifting tempo': (order, 1.05, 0.004),
        'stops early': (order[:13], 1.2, 0.0),
        'skips the repeat': (list(range(1, 13)), 1.1, 0.0),
        'holds back the end': (order, 1.15, 0.0, 1.5),
        'holds back the end hard': (order, 1.15, 0.0, 2.3),            # run 14: the last bars at less than half speed
        # Run 18 (Little Drummer Boy): steady, but one bar lingered on mid-piece and two held at the end.
        'one bar held mid-piece': (order, 1.15, 0.0, None, {10: 1.45}),
        'bars held near the end': (order, 1.15, 0.0, None, {16: 1.25, 18: 1.7}),
    }
    performances = {}
    for name, (played, whole, drift, *more) in cases.items():
        held = more[0] if more else None
        heard, truth, t = perform(rng, written, played, whole, drift, held, more[1] if len(more) > 1 else None)
        performances[name] = (played, heard, truth, t)
        rows, _, _ = find_path(score, heard, t + 1.5)
        judge(name, rows, played, truth)

    # The fixed-order search, on the same performances: right wherever the recording keeps the
    # score's order, and a weak run where it does not.
    for name, (played, heard, truth, t) in performances.items():
        rows, _, _ = follow_path(score, heard, t + 1.5)
        if played == order[:len(played)]:
            judge(f'fixed: {name}', rows, played, truth)
        else:
            signs = weak_runs(found_rows(rows, written, heard)) or unexplained(rows, heard)
            judge(f'fixed: {name}', rows, played, truth, flagged=bool(signs))

    # Lookalike bars: 5–8 are 1–4 again, played straight through.
    alike = {b: dict(written[str(int(b) - 4)] if 5 <= int(b) <= 8 else written[b]) for b in written}
    straight = list(range(1, nb + 1))
    alike_score = {'written': alike, 'order': straight, 'structuralStarts': [1], 'edges': [[b, b + 1] for b in straight[:-1]]}
    heard, truth, t = perform(rng, alike, straight, 1.1, 0.002)
    judge('fixed: lookalike bars', follow_path(alike_score, heard, t + 1.5)[0], straight, truth)

    # Unwritten bars: the score has 9–11 empty, holding placeholder rests half as long again as
    # their time signature, and the recording plays them; then the same with an existing sync
    # 150 ms early, tightened.
    unwritten = {b: ({'duration': 1.5 * v['duration'], 'signature': v['duration'], 'notes': []} if b in ('9', '10', '11') else v)
                 for b, v in written.items()}
    unwritten_score = {**score, 'written': unwritten}
    heard, truth, t = perform(rng, written, order, 1.1, 0.003)
    judge('fixed: unwritten bars', follow_path(unwritten_score, heard, t + 1.5)[0], order, truth)
    prior = [tt - 0.15 + rng.normal(0, 0.03) for _, tt in truth] + [t - 0.15]
    judge('fixed: tightens an early sync', follow_path(unwritten_score, heard, t + 1.5, prior, 0.3)[0], order, truth)
    if failures:
        sys.exit(f'selftest: {len(failures)} case(s) failed')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument('command', choices=['transcribe', 'check', 'structure', 'selftest'])
    parser.add_argument('--out', default='.')
    parser.add_argument('--half-speed', action='store_true', help='transcribe: a half-speed stretch, times scaled back')
    parser.add_argument('--audio', help='transcribe: the audio to read instead of <out>/audio/source.wav (else mono.wav)')
    parser.add_argument('--instruments', default='acoustic_guitar',
                        help='transcribe: MuScriptor instrument groups playing (muscriptor list-instruments); add voice for a singer')
    parser.add_argument('--keep', help='transcribe: groups whose notes to keep (default: all of --instruments but voice)')
    parser.add_argument('--retune', action='store_true', help='transcribe: pitch a recording well off concert pitch onto the grid first')
    parser.add_argument('--fixed-order', action='store_true',
                        help="structure: hold the search to the score's performed order instead of searching for it")
    parser.add_argument('--near-sync', nargs='?', type=float, const=0.3, metavar='SECONDS',
                        help="structure --fixed-order: each bar line within SECONDS (default 0.3) of the existing sync")
    a = parser.parse_args()
    if a.near_sync is not None and not a.fixed_order:
        parser.error('--near-sync tightens a sync in the score\'s order: it needs --fixed-order')
    out = os.path.abspath(a.out)
    if a.command == 'transcribe':
        transcribe(out, a.half_speed, a.audio and os.path.abspath(a.audio), a.instruments, a.keep, a.retune)
    elif a.command == 'structure':
        structure(out, a.fixed_order, a.near_sync)
    else:
        {'check': check, 'selftest': selftest}[a.command](out)
