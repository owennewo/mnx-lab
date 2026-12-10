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


def search(score, heard, dt, W, steps, end_seconds, gap=0.6, structural=0.8, anywhere=3.0, start_free=None):
    """Which written bar is played when: the best path of bars over the audio frames.

    A bar follows its predecessor in the score's own performed order for free; a jump to a
    bar the score itself jumps to (a repeat start, an ending) costs `structural`; any other
    jump `anywhere`. Tempo moves at most `steps` grid steps a bar. Audio before the first bar
    and after the last costs `gap` a second. Returns rows of (bar, start, end, tempo index).
    """
    written = score['written']
    bars = sorted(int(b) for b in written)
    index = {b: i for i, b in enumerate(bars)}
    nb, nw = len(bars), len(W)
    T = int(end_seconds / dt) + 2
    pc, exact = proximity(heard, T, dt)
    seg, L = segment_scores(written, bars, W, pc, exact, dt, T)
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
    best = (NEG, None)
    bar_idx = np.arange(nb)[:, None]
    w_idx = np.arange(nw)[None, :]
    start_limit = T if start_free is None else int(start_free / dt)
    for t in range(T):
        # Bars that END at t: started at t - L, scored there.
        s = t - L
        ok = s >= 0
        arrive = np.where(ok, V[bar_idx, w_idx, np.clip(s, 0, T - 1)] + seg[bar_idx, w_idx, np.clip(s, 0, T - 1)], NEG)
        if arrive.max() > NEG / 2:
            # Finish here: the rest of the audio unexplained.
            fin = arrive - gap * max(0.0, end_seconds - t * dt)
            k = np.unravel_index(np.argmax(fin), fin.shape)
            if fin[k] > best[0]:
                best = (fin[k], (k[0], k[1], t))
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
            back_w[:, :, t] = np.where(better, Mw[src, np.arange(nw)[None, :]], back_w[:, :, t])
        if t < start_limit:
            # Start here: the audio before it unexplained.
            fresh = -gap * t * dt - start_cost[:, None]
            better = fresh > V[:, :, t]
            V[:, :, t] = np.where(better, fresh, V[:, :, t])
            back_bar[:, :, t] = np.where(better, -1, back_bar[:, :, t])
    if best[1] is None:
        return [], float(NEG)
    rows = []
    bi, wi, t_end = best[1]
    while True:
        start = t_end - L[bi, wi]
        rows.append((bars[bi], start * dt, t_end * dt, wi))
        pb, pw = back_bar[bi, wi, start], back_w[bi, wi, start]
        if pb < 0:
            break
        bi, wi, t_end = int(pb), int(pw), start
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


def follow(score, heard, dt, W, steps, end_seconds, prior=None, window=None, gap=0.6):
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
    seg, L = onset_scores(written, bars, W, heard, dt, T)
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
    best = (NEG, None)
    k_idx = np.arange(K)[:, None]
    w_idx = np.arange(nw)[None, :]
    for t in range(T):
        if lo[0] <= t < hi[0]:
            S[0, :, t] = np.maximum(S[0, :, t], -gap * t * dt)
        # Rows that END at t: started at t - L, scored there.
        s = t - LR
        ok = s >= 0
        sc = np.clip(s, 0, T - 1)
        arrive = np.where(ok, S[k_idx, w_idx, sc] + seg[row_bar[:, None], w_idx, sc], NEG)
        if arrive.max() <= NEG / 2:
            continue
        # Finish here: the rest of the audio unexplained (the last row's end must sit in its window).
        fin = arrive - gap * max(0.0, end_seconds - t * dt)
        if not lo[K] <= t < hi[K]:
            fin[K - 1] = NEG
        k = np.unravel_index(np.argmax(fin), fin.shape)
        if fin[k] > best[0]:
            best = (fin[k], (int(k[0]), int(k[1]), t))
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
    if best[1] is None:
        return [], float(NEG)
    rows = []
    k, wi, t_end = best[1]
    while k >= 0:
        start = t_end - L[row_bar[k], wi]
        rows.append((order[k], start * dt, t_end * dt, wi))
        pw = back_w[k, wi, start]
        if k == 0 or pw < 0:
            break
        k, wi, t_end = k - 1, int(pw), start
    rows.reverse()
    return rows, float(best[0])


# ---------------------------------------------------------------- note timing

# Bar lines come from a note-by-note alignment of the written notes, in the order the bars are
# played, to the heard ones. Nothing is assumed about how a bar may bend: the one timing term
# is a cost proportional to how much the local tempo changes from one matched note to the next,
# so a held bar, a slowing one or a rushed beat each costs just the change it makes. Run 18
# (Little Drummer Boy): bars held to 73 and 53 bpm in a piece at 89 lost the bar search, which
# moves its tempo a few percent a bar; hold templates were tried and removed. On it this places
# the hand-placed bars 52–65 on the same onsets; on the Jansch run within 66 ms of the stored
# sync, whose one outlier (bar 8) it corrects. The bar search still chooses the ORDER.
ALIGN_EXACT, ALIGN_PC, ALIGN_MISS = 0.4, 0.6, 0.35   # as segment_scores scores a bar
ALIGN_EXTRA = 0.25          # a heard onset no written note accounts for
ALIGN_TEMPO = 1.0           # per unit |log| change in local tempo (0.5–1.5 measured alike; 0 slips in
                            # runs of identical chords, 3 is too stiff)
ALIGN_TEMPO_MEMORY = 0.5    # the tempo a step is judged against: this much of the running tempo, the rest
                            # the step itself (in log) — not the last step alone, which one wrong match
                            # makes wrong (run 18's bar 49: a transcription error in bar 48 moved its line 0.6 s)
ALIGN_CHORD = 0.04          # heard notes this close are one onset
ALIGN_SPREAD = 3            # a written chord may take this many heard onsets (a strum heard as several)
ALIGN_SPREAD_COST = 0.1
ALIGN_SPREAD_SECONDS = 0.3  # ... within this long (Blackwaterside's rolled chords: 0.26 s; run 18's strums 0.18 s).
                            # Whether a note just before a chord starts it or strays is left to the tempo term.
ALIGN_ONSET = 0.5           # an empty bar's downbeat on a heard onset (onset_scores' rule): nothing written
                            # places it otherwise but the notes around it


def written_events(written, bars):
    """The written notes of `bars` played in turn, as onsets: (row, position in wholes, pitches),
    and each row's opening position; the total length last."""
    events, opens, pos = [], [], 0.0
    for k, b in enumerate(bars):
        wb = written[str(b)]
        opens.append(pos)
        at = {}
        for off, midi in wb['notes']:
            at.setdefault(round(off, 6), []).append(midi)
        events += [(k, pos + off, at[off]) for off in sorted(at)] if at else [(k, pos, [])]
        pos += wholes(wb)
    return events, opens + [pos]


def heard_onsets(heard):
    """Heard notes within ALIGN_CHORD of the first of them as one onset: [time, pitches, starts]."""
    out = []
    for n in sorted(heard, key=lambda n: n['start']):
        if out and n['start'] - out[-1][0] <= ALIGN_CHORD:
            out[-1][1].append(n['pitch']); out[-1][2].append(n['start'])
        else:
            out.append([n['start'], [n['pitch']], [n['start']]])
    return out


def pcs_hit(pcs, ps):
    return pcs[:, [p % 12 for p in ps]].any(axis=1)


ALIGN_BACK_EVENTS = 6        # a match looks back over this many written events (those between it and
ALIGN_BACK_ONSETS = 10       # its predecessor unheard) and this many heard onsets (unexplained)


def align_notes(events, onsets, tempo_weight=ALIGN_TEMPO):
    """({written event index: heard time}, total) for the best monotone alignment. A match takes one
    heard onset or a spread chord's few (ALIGN_SPREAD within ALIGN_SPREAD_SECONDS) and scores the
    pitches as segment_scores does, less ALIGN_TEMPO x |log| of the step's tempo against the
    running tempo (ALIGN_TEMPO_MEMORY); written events between it and its predecessor go unheard
    (ALIGN_MISS a note), heard onsets between unexplained (ALIGN_EXTRA). It may start and stop
    anywhere in the written events; onsets before the first match and after the last are unexplained.

    Every way a match can sit — its event, its first onset (whose time it takes) and how many it
    takes — is kept apart, and each weighs its predecessors explicitly, each with its own tempo.
    Keeping one best per cell lost the right reading before the step after it could show it right,
    three times: a stray note's tempo (the selftest's unwritten bars), a stray grouped into a chord
    ending at the same onset (its steady performance), and a chord spread onto the next one's
    onset (wowy's bar 90: its downbeat went 0.41 s late)."""
    nW, nH = len(events), len(onsets)
    if not nW or not nH:
        return {}, None
    S = ALIGN_SPREAD
    times = np.array([o[0] for o in onsets])
    exact = np.zeros((nH, 128), bool)
    for j, (_, ps, _) in enumerate(onsets):
        exact[j, [p for p in ps if 0 <= p < 128]] = True
    onset_pcs = np.zeros((nH, 12), bool)
    for c in range(12):
        onset_pcs[:, c] = exact[:, c::12].any(axis=1)
    union, fits = [None], [None]                         # onsets js .. js+m-1 together; within a spread
    for m in range(1, S + 1):
        ex = np.zeros((nH, 128), bool)
        for d in range(m):
            ex[:nH - d] |= exact[d:]
        pcs = np.zeros((nH, 12), bool)
        for c in range(12):
            pcs[:, c] = ex[:, c::12].any(axis=1)
        union.append((ex, pcs))
        last = np.clip(np.arange(nH) + m - 1, 0, nH - 1)
        fits.append((np.arange(nH) + m <= nH) & (times[last] - times <= ALIGN_SPREAD_SECONDS))
    pitches = [[p for p in e[2] if 0 <= p < 128] for e in events]
    miss = np.array([ALIGN_MISS * max(1, len(ps)) if e[2] else 0.0 for e, ps in zip(events, pitches)])
    cm = np.r_[0.0, np.cumsum(miss)]                     # cm[k]: missing events 0..k-1
    NEG = -1e18
    js = np.arange(nH)
    widths = np.arange(1, S + 1)
    # Per (event i - 1 matched, first onset, onsets taken - 1): score, its time, running tempo, the way back.
    M = np.full((nW + 1, nH, S), NEG)
    Tm = np.full((nW + 1, nH, S), np.nan)
    Tin = np.full((nW + 1, nH, S), np.nan)
    back = np.zeros((nW + 1, nH, S, 3), np.int32)        # (events back, predecessor's first onset, its width - 1); 0 back: the start
    for i in range(1, nW + 1):
        _, pos, _ = events[i - 1]
        ps = pitches[i - 1]
        empty = not events[i - 1][2]
        hit = np.ones(nH, bool) if empty else onset_pcs[:, [p % 12 for p in ps]].any(axis=1)
        for m in range(1, 2 if empty else S + 1):
            ex, pcs = union[m]
            if empty:
                gain = np.full(nH, ALIGN_ONSET)
                ok = fits[m].copy()
            else:
                gain = np.where(ex[:, ps], ALIGN_EXACT + ALIGN_PC, np.where(pcs[:, [p % 12 for p in ps]], ALIGN_PC, -ALIGN_MISS)).sum(axis=1)
                gain -= ALIGN_SPREAD_COST * (m - 1)
                # It hears at least one of its pitch classes: otherwise a note missed and an onset unexplained.
                ok = fits[m] & pcs[:, [p % 12 for p in ps]].any(axis=1)
            # A spread chord's time is its first onset that is part of it, not a stray ahead of it.
            tm = np.full(nH, np.nan)
            for d in range(m):
                at = np.clip(js + d, 0, nH - 1)
                tm = np.where(np.isnan(tm) & hit[at] & (js + d < nH), times[at], tm)
            best = np.where(ok, gain - ALIGN_EXTRA * js - cm[i - 1], NEG)
            bTin = np.full(nH, np.nan)
            bback = np.zeros((nH, 3), np.int32)
            for di in range(1, min(ALIGN_BACK_EVENTS, i - 1) + 1):
                ip = i - di
                dpos = pos - events[ip - 1][1]
                if dpos <= 0:
                    continue
                skipped = cm[i - 1] - cm[ip]
                for back_onsets in range(1, ALIGN_BACK_ONSETS + S + 1):
                    src = js - back_onsets                  # the predecessor's first onset
                    s = np.clip(src, 0, nH - 1)
                    between = back_onsets - widths[None, :]  # [onset, predecessor width]: onsets unexplained between
                    prevM, prevT, prevTin = M[ip, s], Tm[ip, s], Tin[ip, s]
                    okk = ok[:, None] & (src >= 0)[:, None] & (between >= 0) & (between <= ALIGN_BACK_ONSETS) & (prevM > NEG / 2)
                    if not okk.any():
                        continue
                    with np.errstate(invalid='ignore', divide='ignore'):
                        step = (tm[:, None] - prevT) / dpos
                        okk &= step > 0
                        pen = np.where(np.isnan(prevTin), 0.0, tempo_weight * np.abs(np.log(step / prevTin)))
                        carried = np.where(np.isnan(prevTin), step, np.exp(ALIGN_TEMPO_MEMORY * np.log(prevTin) + (1 - ALIGN_TEMPO_MEMORY) * np.log(step)))
                    cand = np.where(okk, prevM + gain[:, None] - skipped - ALIGN_EXTRA * between - np.nan_to_num(pen, nan=0.0, posinf=1e9), NEG)
                    k = np.argmax(cand, axis=1)
                    c = cand[js, k]
                    better = c > best
                    best = np.where(better, c, best)
                    bTin = np.where(better, carried[js, k], bTin)
                    bback[better] = np.stack([np.full(nH, di), src, k], axis=1)[better]
            M[i, :, m - 1] = best
            Tm[i, :, m - 1] = tm
            Tin[i, :, m - 1] = bTin
            back[i, :, m - 1] = bback
    final = M - ALIGN_EXTRA * (nH - js[None, :, None] - widths[None, None, :])   # onsets after the last match unexplained
    i, j, w = (int(x) for x in np.unravel_index(np.argmax(final), final.shape))
    total = float(final[i, j, w])
    match = {}
    while i > 0 and total > NEG / 2:
        # Its time: at the first heard note of the chord in it — exact pitches first: a stray may
        # share a pitch class with a missed one.
        written_ps = set(events[i - 1][2])
        heard_here = [(p, s) for o in onsets[j:j + w + 1] for p, s in zip(o[1], o[2])]
        mine = [s for p, s in heard_here if p in written_ps] or [s for p, s in heard_here if p % 12 in {q % 12 for q in written_ps}]
        match[i - 1] = float(min(mine)) if mine else float(Tm[i, j, w])
        di, src, k = (int(x) for x in back[i, j, w])
        if di == 0:
            break
        i, j, w = i - di, src, k
    return match, total


def retime(rows, score, heard, end_seconds):
    """`rows` with their bar lines from the note alignment (the bars, their order and their tempo
    indices kept). A bar line is the time the bar's own first onset was heard when it falls on the
    bar line; otherwise read off the matched onsets around it, extended past the last by the
    tempo of the last few. Rows beyond the last heard match are dropped, except bars with nothing
    struck in them (run 18's last bar: a chord tied over from the bar before), which follow by the
    tempo; the last row ends where its written length runs out at that tempo, inside the recording."""
    if not rows:
        return rows, None
    written = score['written']
    events, opens = written_events(written, [r[0] for r in rows])
    onsets = heard_onsets(heard)
    match, total = align_notes(events, onsets)
    # Only a match that hears most of its written pitches anchors the timing: one taking a stray
    # note that shares a pitch class (its own notes unheard) would pull its bar line to it.
    starts = np.array([s for o in onsets for s in o[2]])
    pcs_at = np.array([p % 12 for o in onsets for p in o[1]])

    def heard_most(i, t):
        near = pcs_at[(starts >= t - 0.001) & (starts <= t + ALIGN_SPREAD_SECONDS)]
        return 2 * sum(p % 12 in near for p in events[i][2]) >= len(events[i][2])
    match = {i: t for i, t in match.items() if not events[i][2] or heard_most(i, t)}
    if len(match) < 2:
        return rows, total
    pts = sorted((events[i][1], t) for i, t in match.items())
    xs, ts = np.array([p for p, _ in pts]), np.array([t for _, t in pts])
    # Past the matches, the median local tempo of the nearest eight gaps: the last few alone can be
    # one note smeared over audio the order does not explain.
    slopes = np.diff(ts) / np.maximum(np.diff(xs), 1e-9)
    head, tail = float(np.median(slopes[:8])), float(np.median(slopes[-8:]))
    at_open = {events[i][0]: t for i, t in match.items() if abs(events[i][1] - opens[events[i][0]]) < 1e-9}

    def when(x):
        if x < xs[0]:
            return float(ts[0] - (xs[0] - x) * head)
        if x > xs[-1]:
            return float(ts[-1] + (x - xs[-1]) * tail)
        return float(np.interp(x, xs, ts))

    last = max(events[i][0] for i in match)
    while last + 1 < len(rows) and not written[str(rows[last + 1][0])]['notes']:
        last += 1                                        # nothing struck to hear (a chord tied on): by the tempo
    lines = [at_open.get(k, when(opens[k])) for k in range(last + 1)]
    lines.append(min(when(opens[last + 1]), end_seconds))
    for k in range(1, len(lines)):                       # strictly in order, however the matches fell
        lines[k] = max(lines[k], lines[k - 1] + 0.01)
    lines[0] = max(lines[0], 0.0)
    return [(rows[k][0], lines[k], lines[k + 1], rows[k][3]) for k in range(last + 1)], total


def follow_path(score, heard, end_seconds, prior=None, window=None):
    """The fixed-order search, coarse then fine, then the ending it cannot reach on its own."""
    coarse = tempo_grid(40, 320, 1.05)
    rows, _ = follow(score, heard, 0.03, coarse, 1, end_seconds, prior, window)
    if not rows:
        sys.exit('structure: no path found in the score\'s order' + (' near the existing sync' if window else ''))
    centre = float(np.median([240 / coarse[r[3]] for r in rows]))
    dt = 0.01 if end_seconds < 240 else 0.02
    rows, total = follow(score, heard, dt, tempo_grid(centre / 1.3, centre * 1.3, 1.015), 2, end_seconds, prior, window)
    rows, closed = close_ending(rows, score, heard)
    if window is None:
        # The order is the score's, however far the search's tempo model reached: the notes time it all.
        rows = retime(in_score_order(rows, score), score, heard, end_seconds)[0]
    return rows, total, closed


def in_score_order(rows, score):
    """The score's whole performed order, as rows to retime: the search's where it reached."""
    wi = rows[-1][3] if rows else 0
    return list(rows) + [(b, 0.0, 0.0, wi) for b in score['order'][len(rows):]] if [r[0] for r in rows] == score['order'][:len(rows)] \
        else [(b, 0.0, 0.0, wi) for b in score['order']]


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
    rows, total = search(score, heard, dt, tempo_grid(centre / 1.3, centre * 1.3, 1.015), 2, end_seconds)
    rows, closed = close_ending(rows, score, heard)
    found, fit = retime(rows, score, heard, end_seconds)
    # The bar search's order against the score's own, judged by the notes alone: a bar held or
    # slowed past the search's tempo steps reads to it as a departure (run 18: bar 52, held, became
    # a jump back to bar 1), but the score's order explains those notes better. A real departure
    # (a repeat skipped) explains them better than the score's order can.
    own, own_fit = retime(in_score_order([], score), score, heard, end_seconds)
    if own_fit is not None and (fit is None or own_fit >= fit) and [r[0] for r in found] != [r[0] for r in own]:
        return own, total, closed
    return found, total, closed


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

def perform(rng, written, played, whole, drift=0.0, held=None, hold_at=None, slow_at=None):
    """A synthetic transcription of `played`: steady or drifting tempo, an optional final
    ritardando over the last two bars, single bars held longer (`hold_at`: position → factor,
    the tempo after them unchanged), single bars slowing steadily through themselves (`slow_at`:
    position → how much of its length the bar ends late; each beat longer than the last), notes missed, octave errors and spurious notes, as a
    transcriber hears them. Returns the notes, the true bar starts and the end."""
    heard, truth, t = [], [], 1.0 + rng.uniform(0, 1)
    for b in played:
        w = whole * (1 + drift) ** len(truth)
        if held and len(truth) >= len(played) - 2:
            w *= held                                                      # a final ritardando: the last two bars
        w *= (hold_at or {}).get(len(truth), 1.0)                          # a bar held: the tempo comes back after
        truth.append((b, t))
        D, slow = written[str(b)]['duration'], (slow_at or {}).get(len(truth) - 1, 0.0)
        for off, midi in written[str(b)]['notes']:
            if rng.random() < 0.12:
                continue                                                   # missed by the transcriber
            at = t + (off + slow * off * off / D) * w + rng.normal(0, 0.012)
            pitch = midi + (12 if rng.random() < 0.08 else 0)              # octave errors
            heard.append({'start': at, 'end': at + 0.3, 'pitch': pitch, 'amp': 0.6, 'bends': []})
        for _ in range(rng.integers(0, 3)):                                # spurious notes
            at = t + rng.uniform(0, written[str(b)]['duration'] * w)
            heard.append({'start': at, 'end': at + 0.2, 'pitch': int(rng.integers(40, 80)), 'amp': 0.3, 'bends': []})
        t += D * (1 + slow) * w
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
        # Run 18's bar 62: each beat longer than the last, the bar ending ~70% late, the tempo back after.
        'slows within a bar': (order, 1.15, 0.0, None, None, {6: 0.7, 18: 0.7}),
    }
    performances = {}
    for name, (played, whole, drift, *more) in cases.items():
        held = more[0] if more else None
        heard, truth, t = perform(rng, written, played, whole, drift, held, more[1] if len(more) > 1 else None,
                                  more[2] if len(more) > 2 else None)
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
