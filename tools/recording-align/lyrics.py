"""What a singer sings, word by word, from a separated voice track: Parakeet (NVIDIA's English
speech recogniser, via onnx-asr) with each word's start time and its syllables (CMU dictionary, pyphen). The score
half, `align.ts lyrics`, puts the words on the piece's notes through the recording's sync.

  ~/.venvs/lyrics/bin/python -I tools/recording-align/lyrics.py hear --audio <voice.wav> --out <dir>

Writes <dir>/heard.json and prints the words numbered, for a fixes file (README, "Lyrics from a
recording"). Its own environment, not MuScriptor's: see the README for setting it up. First run:
In the Bleak Midwinter (RUNS.md run 15), where it heard about nine words in ten of separated singing.

Two corrections to Parakeet's times, both measured on that run's two takes (RUNS.md run 16):
- a word's later syllables start where the piece of the word that holds them was heard ("win-ter":
  "ter" a second after "win"), not straight after the first;
- a phrase's first word starts where the voice gets loud: Parakeet puts it 0.08-0.33 s late (19 of
  19 phrases), while later words are within 0.06 s (median of 150).
"""
import argparse, json, os, re, subprocess, wave

import numpy as np

MODEL = 'nemo-parakeet-tdt-0.6b-v2'


# A phrase's first word: the start of the loud run of voice at or just before Parakeet's time, looked
# for this far back. Loud: a 10 ms frame's RMS at least this share of the take's loudest.
ONSET_WINDOW_S, LOUD_SHARE, FRAME_S = 0.5, 0.1, 0.01


def loudness(wav_path):
    with wave.open(wav_path) as w:
        rate, y = w.getframerate(), np.frombuffer(w.readframes(w.getnframes()), dtype=np.int16).astype(np.float32)
    hop = int(rate * FRAME_S)
    frames = y[: len(y) // hop * hop].reshape(-1, hop)
    rms = np.sqrt((frames ** 2).mean(axis=1))
    return rms >= LOUD_SHARE * rms.max()


def voice_onset(loud, heard_at):
    """Where the voice starts before a phrase's first word, or None when there is no clear start:
    silent through the whole window, or loud all the way back to its edge (still the last phrase)."""
    at, edge = int(heard_at / FRAME_S), max(0, int((heard_at - ONSET_WINDOW_S) / FRAME_S))
    at = min(at, len(loud) - 1)
    while at > edge and not loud[at]: at -= 1
    if not loud[at]: return None
    while at > edge and loud[at - 1]: at -= 1
    return None if at == edge else round(at * FRAME_S, 2)


def syllable_starts(syllables, pieces):
    """Each syllable's start: the time of the recogniser's piece of the word that holds its first
    letter, moved on through that piece in proportion when the syllable starts inside it."""
    spans, at = [], 0
    for text, start in pieces:
        letters = re.sub(r"[^\w']", '', text)
        spans.append((at, at + len(letters), start)); at += len(letters)
    starts, offset = [], 0
    for syllable in syllables:
        for k, (a, b, start) in enumerate(spans):
            if a <= offset < b:
                after = spans[k + 1][2] if k + 1 < len(spans) else start
                starts.append(round(start + (after - start) * (offset - a) / (b - a), 2)); break
        else:
            starts.append(starts[-1] if starts else spans[0][2])
        offset += len(syllable)
    return starts


def syllabifier():
    """A word → its sung syllables. How many: the CMU pronouncing dictionary (a vowel per syllable),
    else the word's vowel groups. Where: pyphen's hyphenation when it makes that many pieces; else a
    split before the consonant ahead of each later vowel group (a-go, i-ron, fros-ty). Hyphenation
    alone marks where print may break a word, not its syllables: it leaves "ago" whole."""
    import cmudict, pyphen
    pronounce, dic = cmudict.dict(), pyphen.Pyphen(lang='en_US')
    groups = lambda w: [m.start() for m in re.finditer(r"[aeiouy]+", w.lower())] or [0]
    def count(word):
        options = pronounce.get(word.lower().strip("'"))
        return sum(ch[-1].isdigit() for ch in options[0]) if options else len(groups(word))
    def split(word):
        n = count(word)
        pieces = dic.inserted(word).split('-')
        if len(pieces) == n or n <= 1: return pieces if n > 1 else [word]
        starts, cuts = groups(word), []
        for g in starts[1:n]:
            cut = g - 1 if g - 1 > (cuts[-1] if cuts else 0) and word[g - 1].lower() not in 'aeiouy' else g
            if g - 2 > (cuts[-1] if cuts else 0) and word[g - 2].lower() not in 'aeiouy' and word[g - 1].lower() not in 'aeiouy': cut = g - 1
            cuts.append(cut)
        bounds = [0] + cuts + [len(word)]
        return [word[a:b] for a, b in zip(bounds, bounds[1:]) if word[a:b]]
    return split


def hear(audio, out, model_name, min_silence_ms):
    import onnx_asr
    os.makedirs(out, exist_ok=True)
    wav = os.path.join(out, 'voice.16k.wav')
    subprocess.run(['ffmpeg', '-loglevel', 'error', '-y', '-i', audio, '-ac', '1', '-ar', '16000', '-sample_fmt', 's16', wav], check=True)
    model = onnx_asr.load_model(model_name)
    vad = onnx_asr.load_vad('silero')
    syllabify = syllabifier()
    loud = loudness(wav)
    segments, words = [], []
    for seg in model.with_vad(vad, min_silence_duration_ms=min_silence_ms).with_timestamps().recognize(wav):
        first = len(words)
        current = None
        # Tokens are word pieces, each with its start (seconds into the segment); a leading space starts a word.
        for token, t in zip(seg.tokens, seg.timestamps):
            if token.startswith(' ') or current is None:
                if current: words.append(current)
                current = {'word': token.strip(), 'start': round(seg.start + t, 2), 'pieces': []}
            else:
                current['word'] += token
            current['pieces'].append((token.strip(), round(seg.start + t, 2)))
        if current: words.append(current)
        if len(words) > first:
            opening = words[first]
            onset = voice_onset(loud, opening['start'])
            opening['heardStart'] = opening['start']
            if onset is not None: opening['start'] = onset
            opening['phraseStart'] = True
        segments.append({'start': round(seg.start, 2), 'end': round(seg.end, 2), 'text': seg.text, 'words': [first, len(words)]})
    for i, w in enumerate(words):
        bare = re.sub(r"[^\w']", '', w['word'])
        w['i'] = i
        w['syllables'] = syllabify(bare) if bare else []
        w['syllableStarts'] = syllable_starts(w['syllables'], w.pop('pieces')) if w['syllables'] else []
        if w['syllableStarts']: w['syllableStarts'][0] = w['start']
    json.dump({'model': model_name, 'audio': os.path.abspath(audio), 'segments': segments, 'words': words}, open(os.path.join(out, 'heard.json'), 'w'), indent=1)
    for seg in segments:
        a, b = seg['words']
        moved = words[a].get('heardStart', words[a]['start']) - words[a]['start'] if b > a else 0
        print(f"{seg['start']:7.2f}  " + ' '.join(f"{w['i']}:{'-'.join(w['syllables']) or w['word']}" for w in words[a:b])
              + (f"   (first word moved {moved:.2f} s earlier, to where the voice starts)" if moved else ''))
    print(f'→ {os.path.join(out, "heard.json")}: {len(words)} words in {len(segments)} phrases')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument('command', choices=['hear'])
    parser.add_argument('--audio', required=True, help='the separated voice track (the separator\'s "(Vocals)" file)')
    parser.add_argument('--out', default='.')
    parser.add_argument('--model', default=MODEL)
    parser.add_argument('--min-silence-ms', type=int, default=400, help='a pause this long ends a phrase')
    a = parser.parse_args()
    hear(a.audio, a.out, a.model, a.min_silence_ms)
