"""What a singer sings, word by word, from a separated voice track: Parakeet (NVIDIA's English
speech recogniser, via onnx-asr) with each word's start time and its syllables (CMU dictionary, pyphen). The score
half, `align.ts lyrics`, puts the words on the piece's notes through the recording's sync.

  ~/.venvs/lyrics/bin/python -I tools/recording-align/lyrics.py hear --audio <voice.wav> --out <dir>

Writes <dir>/heard.json and prints the words numbered, for a fixes file (README, "Lyrics from a
recording"). Its own environment, not MuScriptor's: see the README for setting it up. First run:
In the Bleak Midwinter (RUNS.md run 15), where it heard about nine words in ten of separated singing.
"""
import argparse, json, os, re, subprocess

MODEL = 'nemo-parakeet-tdt-0.6b-v2'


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
    segments, words = [], []
    for seg in model.with_vad(vad, min_silence_duration_ms=min_silence_ms).with_timestamps().recognize(wav):
        first = len(words)
        current = None
        # Tokens are word pieces, each with its start (seconds into the segment); a leading space starts a word.
        for token, t in zip(seg.tokens, seg.timestamps):
            if token.startswith(' ') or current is None:
                if current: words.append(current)
                current = {'word': token.strip(), 'start': round(seg.start + t, 2)}
            else:
                current['word'] += token
        if current: words.append(current)
        segments.append({'start': round(seg.start, 2), 'end': round(seg.end, 2), 'text': seg.text, 'words': [first, len(words)]})
    for i, w in enumerate(words):
        bare = re.sub(r"[^\w']", '', w['word'])
        w['i'] = i
        w['syllables'] = syllabify(bare) if bare else []
    json.dump({'model': model_name, 'audio': os.path.abspath(audio), 'segments': segments, 'words': words}, open(os.path.join(out, 'heard.json'), 'w'), indent=1)
    for seg in segments:
        a, b = seg['words']
        print(f"{seg['start']:7.2f}  " + ' '.join(f"{w['i']}:{'-'.join(w['syllables']) or w['word']}" for w in words[a:b]))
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
