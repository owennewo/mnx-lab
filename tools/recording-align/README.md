# recording-align

Find where each bar of a studio piece falls in a recording, and write that as the piece's
sync. Driven by the [`sync-recording` skill](../../.claude/skills/sync-recording/SKILL.md),
which holds the judgement; these scripts hold the mechanics. [RUNS.md](RUNS.md) is the
record of every run and what it taught.

Two halves, split by what each needs:

- **`align.ts`** (vite-node) speaks studio's language through studio's modules: the piece as
  the library stores it (`fetch`), the score as the player performs it (`score`), the
  recording's audio (`audio`), and the sync as the sync bar edits it (`sync`, built with
  `segmentsFromBarStarts` in `src/model/syncSegments.ts` and checked by studio's decoders).
- **`align.py`** (the MuScriptor environment's Python, below) does the audio: `transcribe`
  (MuScriptor), `check` (key/capo, tuning, density), `structure` (the bar search and its report: free order by
  default, or held to the score's order with `--fixed-order [--near-sync [s]]`) and `selftest` (the search on synthetic performances).

Each command reads and writes files in `--out`:

| file | written by | what |
|---|---|---|
| `piece.json`, `score.mnx.json` | `fetch` | the piece, its recording, its stored score |
| `score.json` | `score` | performed order, bars (with the length their time signature gives), notes, the score's own jumps, the recording's existing sync as bar-line seconds |
| `audio/mono.wav` | `audio` | 22.05 kHz mono; downloaded data, kept apart |
| `notes.json`, `transcription.mid`, `transcription.json`, `transcription.events.json` | `transcribe` | what MuScriptor heard (its raw events too), which instruments were asked for and kept, the tuning measured from the audio, and at which speed (`--half-speed`: a pitch-preserving stretch, times scaled back) |
| `check.json` | `check` | key fit by shift, tuning, density, flags. `check`, `structure`, `sync` and `verify` all read the heard notes in the score's pitch: a recording whose stored tuning is a semitone or more off its score (a capo 2 take of a capo 1 score, +100 cents) comes down by it, in whole semitones, less what `--retune` already moved |
| `structure.json`, `report.md` | `structure` | bar by bar: when, how fast, notes found; which search, bars placed by onsets only, weak runs, unexplained notes, how far the bar lines moved from the existing sync |
| `sync-payload.json` | `sync` | the segments and sync points that would be written |
| `checkpoint.gp`, `checkpoint.png` | `checkpoint` | the file a scripted edit would store, and its changed bars drawn |
| `verify.json` | `sync`, `verify`, `resegment` | the sync as the player would play it, bar by bar: written notes heard, against chance; bars that went stale, bar lines it would miss, stretches that leave the recording; heard notes are first taken into the score's pitch by the recording's stored tuning, in whole semitones (a capo 2 take of a capo 1 score, at +100 cents, comes down one) |
| `screen/pages.json`, `screen/page-NN*.png` | `screen.py pages` | the notation a video shows: when each page is on screen, each page and overlapping slices of it |
| `pdf.draft.tab.txt` | `pdf` | a tab PDF's frets, bar by bar, as a draft of `score.tab.txt` |
| `score.gp`, `score.built.mnx.json`, `score.storage.json`, `score.mnx.json`, `preview.png` | `build` | from `score.tab.txt`: the `.gp` studio would store, the built document, its storage check, the document read back from the `.gp` (what `score` reads), a picture of it |
| `piece.json` | `create`, `attach` | the piece made from `score.gp`, then the recording put on it |
| `heard.json`, `voice.16k.wav` | `lyrics.py hear` | the words Parakeet heard in a voice track: each word's start and syllables, numbered for fixes |
| `lyrics.txt`, `lyrics.mnx.json` | `lyrics` | the words on the notes as the lyric panel's text, and the document to save with `checkpoint` |

## The MuScriptor environment

`transcribe` runs [MuScriptor](https://github.com/muscriptor/muscriptor) (Kyutai and Mirelo,
2026) — it replaced Basic Pitch on 2026-10-27 (RUNS.md run 7: a wider margin over chance on all
four recorded runs). Its code is MIT; **its weights are CC-BY-NC: non-commercial use only**, so
it serves the owner's own library and research, never anything sold or commercially hosted. The
weights are gated: log in to Hugging Face once and accept the licence on the
[medium](https://huggingface.co/MuScriptor/muscriptor-medium) model's page.

```bash
git clone https://github.com/muscriptor/muscriptor ~/src/muscriptor && git -C ~/src/muscriptor checkout 8a1ef88   # 0.4.0
uv venv --python 3.12 ~/.venvs/muscriptor
VIRTUAL_ENV=~/.venvs/muscriptor uv pip install ~/src/muscriptor librosa
VIRTUAL_ENV=~/.venvs/muscriptor uv pip install --reinstall-package torch torch==2.14.1 --index-url https://download.pytorch.org/whl/cu126   # last: cu126 still runs a GTX 10-series (sm_61)
~/.venvs/muscriptor/bin/python -c "import torch; print(torch.__version__, torch.zeros(1, device='cuda').normal_().device)"   # 2.14.1+cu126 cuda:0
uvx --from huggingface_hub hf auth login
```

Torch goes last: installed first, it was replaced by `2.15.0+cu132` on 2026-11-03, which has no kernels
for the GTX 1060. `torch.cuda.is_available()` still says True and the selftest still passes, because
neither runs anything on the GPU; only the check above, or a transcription, fails
("no kernel image is available").

What to know about its output, all measured (RUNS.md runs 6–7): it is deterministic (two runs,
byte-identical); it gives no loudness, so `amp` is 1; and **a note's end is the next onset of any
note** (961 of 961 within 30 ms), so it says nothing about how long a note is written.

## Separating the guitar

What to separate depends on what plays with the guitar. Measured 2026-10-28 on benches with a
known answer, as MuScriptor medium's fretless note accuracy (the owner's priority; RUNS.md run 8):

| recording | separate with | accuracy | time here (GTX 1060 Max-Q) |
|---|---|---|---|
| guitar alone | nothing — separators pass solo guitar through unchanged | same with or without | — |
| guitar + voice | **Gabox Mel-Band INSTV7N** (the default) | 94.25% (unseparated 92.8%) | ~0.7–1.3× the recording |
| guitar + voice, a hard piece | **HyperACE v2** (the quality choice, opt-in) | 95.3% | **~16×** (~48 min a 3-minute song) |
| a band under the guitar | **BS-RoFormer SW**, its guitar stem | 93.4% | ~5× |

Every separator reads 44.1 kHz stereo (`ffmpeg -i audio/source.wav -ar 44100 -ac 2 …`);
`bs-roformer-infer` does not resample. None of these weights states a licence (community
RoFormer weights); like MuScriptor's, they serve the owner's own library and research.

- **INSTV7N** is in [audio-separator](https://github.com/nomadkaraoke/python-audio-separator)'s
  registry: `audio-separator <wav> -m mel_band_roformer_instrumental_instv7n_gabox.ckpt`; use the
  `(Instrumental)` file. Gabox's other Mel-Band instrumentals (v5n, FV8, FV8b, Bleedless V3) are
  the same architecture and scored 93.6–94.1%: one tier, not worth choosing between.
- **HyperACE v2** ([pcunwa/BS-Roformer-HyperACE](https://huggingface.co/pcunwa/BS-Roformer-HyperACE),
  `v2_inst/`: `bs_roformer.py`, `config.yaml`, `bs_roformer_inst_hyperacev2.ckpt`, kept in
  `~/.cache/sepnext/hyperace/`) ships its own model code, read before it was allowed to run;
  [separate_hyperace.py](separate_hyperace.py) refuses any other version of it. Use its
  `_instrument.wav` — the `_instrumental.wav` beside it is the voice.
- **SW** (`enerjazzer/BS-ROFO-SW-Fixed`, `bs-roformer-infer`'s default model) — use its
  `_guitar.wav`. Not htdemucs_6s, which files guitar as "piano" or "other" (half of one voice +
  guitar recording). Never use `bs-roformer-infer`'s `_instrumental.wav`: it is the mix minus the
  model's *first* stem, which for SW is the bass — in effect the unseparated mix.
- Both instrumental models leave a ghost of the voice where only the voice sounds, and MuScriptor
  hears it as guitar (~250 notes in 14 s of unaccompanied singing). Expect strays there.

The environments here: `~/.venvs/separation` (Python 3.11, audio-separator 0.47.1, torch
2.14.1+cu126) and `~/.venvs/sepnext` (Python 3.12, bs-roformer-infer 0.1.5, torch 2.14.1+cu126).

## Lyrics from a recording

For a song: what the singer sings, each word on the note it is sung with, through the recording's sync
(RUNS.md run 15). Three steps, after the recording is synced:

1. **Separate the voice** (above): the separator's `(Vocals)` file.
2. **Hear it**: `lyrics.py hear --audio <vocals.wav> --out <run>` runs Parakeet (NVIDIA's English recogniser,
   CC-BY-4.0, via onnx-asr) and prints the words numbered. Read them against what you know of the song.
3. **Place it**: `align.ts lyrics --out <run> [--fix fixes.json]`, where the fixes are
   `{"9": "hard", "78": "i-ron", "79": ""}` — a word's number, its replacement (hyphens split syllables, spaces
   make several words, `""` drops it). It writes `lyrics.txt` in the lyric panel's format, checks it with studio's
   own parser, and prints the `checkpoint` that saves it (a dry run first, as always).

Each syllable goes on the lyric slot nearest when it is sung, never before the syllable ahead of it nor onto the
next word's slot; the notes a syllable is held over are skipped (`mid- _ | -win- _ _ -ter`). A syllable's time is
the time of the recogniser's piece of the word that holds it. A phrase's first word is moved back to where the
voice gets loud, looked for up to 0.5 s before it: Parakeet hears it 0.08–0.33 s late, later words within 0.06 s
(RUNS.md run 16). A fix with as many syllables as were heard keeps their times; any other fix's syllables follow
on. Words more than 0.25 s from their note are listed, so a misplaced one is easy to find.
A verse the singer repeats becomes the next lyric row, as the panel does it.

```bash
uv venv --python 3.12 ~/.venvs/lyrics
VIRTUAL_ENV=~/.venvs/lyrics uv pip install "onnx-asr[cpu,hub]" pyphen cmudict
~/.venvs/lyrics/bin/python -I tools/recording-align/lyrics.py hear --audio <vocals.wav> --out <run>
```

The model (~2.5 GB) downloads to the Hugging Face cache on first use; CPU is fast enough (a 4-minute song in
under a minute). Syllables: the CMU pronouncing dictionary says how many, pyphen where to split.

## Redrawing part of a sync by hand

The note alignment places bar lines. Where a player slows through a bar, or holds a chord past where the
written bar would end, the owner may want lines inside a bar, or the next bar started elsewhere:
`resegment` redraws a run of the stored segments without touching the rest (RUNS.md run 17).

```bash
$T fetch --out $OUT --piece <id> --recording <id> && $T score --out $OUT   # and notes.json, for the check
$T segments --out $OUT                                             # the stored segments, numbered
$T segments --out $OUT --onsets 115.5-121                          # the heard chords there, and the lines on them
$T resegment --out $OUT --segments 59 --pieces 1@115.93,1@116.44,1@116.97,1@117.56          # bar 26 at its beats
$T resegment --out $OUT --segments 62-63 --pieces 1@117.56,1@118.32,3@119.08 [--write]     # bar 27 starts mid-hold
```

Each piece is so many beats from a heard time (`segments --onsets` lists the heard chords in a window,
in the score's pitch, with the segment each falls in and the line already on it); together they
hold the same beats as the segments they replace, so no bar changes length, and the span's end stays
put. The pieces are named by where they fall ("Beat 4 of bar 26", "Beats 2-4 of bar 27", "Bar 26" when a
piece is one whole bar). It verifies before and after as the player would play it, and writes only
with `--write`, only if that passes, and only if neither the score nor the sync moved since `fetch`.

**While any segment is named other than "Bar N", studio's stale-sync check stands down** for that
recording (it pairs segments with bars by name): a bar whose length changes later leaves the sync
wrong without a warning. Merging the pieces back into whole bars restores it.

## A piece that does not exist yet

`align.ts pieces --query <words>` says whether it does: every piece whose title or artist holds all
the words, case and accents aside, with its id and revision (no `--out`; the library's list has no
text search of its own, so it reads the whole list).

Some videos show the arranger's notation on screen. `screen.py pages --video <file>` finds
the panel (bright, unsaturated, steady across frames), cuts the video where the page changes
and saves each page at full resolution with overlapping slices; download the best stream
(`yt-dlp -f 'bv*[height<=2160]'`). The reading is done by eye, into **tab text**
(`score.tab.txt`, format in [tabText.ts](tabText.ts)): a header, then each bar's voices as
`duration:string/fret` events —

```
title: Smells Like Teen Spirit
key: 1
tempo: 96

bar 5 segno section="Verse"
  v1: q:r 8:2/0 q:2/3 q:1/0 8:3/0~
  v2: 8:6/0 q.:3/0 q:5/0 q:4/2
bar 10 = 6
bar 32 = 30 ds-al-coda
```

Note suffixes: `~` tie, `h` natural harmonic (pitched at its node, so `3/7h` sounds the twelfth; a fret that is no node is refused), `a` artificial (harp) harmonic — held at the
fret written, touched and sounding an octave up — `x` dead, `p` hammer-on/pull-off, `s` slide.
A suffix belongs to the one note it follows: a tied chord is `2/7~+3/7~`, and `build` warns
when a chord ties some notes and an untied one sounds again next.

A **tab PDF** exported by a notation program carries its fret numbers as text, so they need not
be read by eye: `align.ts pdf --pdf <file>` joins each page's drawing (`pdftocairo -svg`: the
six-line staves and the barlines) to its words (`pdftotext -bbox`) and writes
`pdf.draft.tab.txt` — the title (less the exporter's "- Full Score"), the tuning the staff's
string letters name, the tempo the page marks, and every bar's fret columns in order, each at
its place in the bar, over a voice to fill in. It also drafts what the page prints as text:
a number set smaller is a grace note (`g:2/2`), one under a harmonic's box glyph a harmonic
(`1/12h`), repeat dots in the tab staff become `|:` and `:|`, a label over a system's or bar's
start (Intro, Verse 2 — not a chord symbol) becomes `section="…"`, and a bar the page numbers
otherwise than the draft is flagged beside it (a pickup, or a misread barline). Words pdftotext
ran together ("X0", "30") are pulled apart by width: a real two-digit fret is set tight. What
is left to read from the page is the rhythm, which voice each note is in, the slides,
hammer-ons and ties (drawn, not text), and the key signature. Once a transcription is
built in the same run directory, `pdf` also names every bar where it strikes frets the page
does not print, or misses ones it does (a tie's landing is not struck; tab leaves it
unwritten; a harmonic or grace note counts by its string and fret). On With Or Without You
that check found twelve bars the eye had misread. A scanned PDF has no text to read and is
refused; brackets round a number are drawn, not text, so a bracketed note reads as a plain one.
The words are read through the drawing: an exporter that paints a digit over another (a white
mask, then the digit shown) leaves pdftotext both, and only the one a reader sees is kept; and a
page that prints a tie's landing again is not counted as striking it (run 20).

**A piece from a PDF alone** (no video to read; With Or Without You, You've Got a Friend in
Me): `pdf` into a run directory — `~/.cache/mnx-lab-runs/<slug>/`, as every run's (the session
scratchpad has been wiped mid-run, and run 18 began there); copy `pdf.draft.tab.txt` to `score.tab.txt` and fill each
bar's voices from the page, keeping the drafted markers; `build` until it passes; `pdf` again
and resolve every bar it names; then `create`. A recording comes later with `attach`, and
`/sync-recording` syncs it.

`build` refuses a bar whose voice does not fill it and a tie that lands nowhere or on another
pitch, then makes what studio would store and reads it back, so `score`, `check` and
`structure` can judge the transcription against the recording **before** the piece exists.
`create` and `attach` (each a dry run without `--write`) make the piece and put the video on
it; from there the run is an ordinary sync.

## The bar search

States are (written bar, tempo, frame). A bar scores the notes of its first visit found near
where they should fall (60% pitch class, 40% exact pitch, an onset within ~80 ms) minus a
cost for each one missing. A bar follows the score's own performed order for free, jumps to
a bar the score itself jumps to (a repeat start, an ending) for a little, anywhere else for
more; tempo moves a step or two a bar; audio before the first bar and after the last costs
a little a second. Two passes: coarse and wide (40–320 bpm — the marking is not trusted),
then fine around what the first heard. That path gives the **order**; the bar lines come from
the notes (below).

## Bar lines: the note alignment

The bar search scores whole bars at a steady tempo, so a bar the player bends — lingers on,
slows through, rushes — is outside it. Run 18 (Little Drummer Boy) lost the score at bars held to
73 and 53 bpm in a piece at 89; templates for how a bar may bend (held evenly, slowing, its last
beat held) each fitted one shape and cost a 150 MB table more, and were removed. Instead
`align_notes` matches the written notes, in the order the bars are played, to the heard onsets
one by one:

- a match scores its pitches as a bar does (60% pitch class, 40% exact) and must share one pitch
  class; a written note unmatched costs as a bar's missing note, a heard onset unexplained a little;
- **the one timing term** is a cost proportional to |log| of how much a step's tempo (heard
  seconds per written whole) differs from the running tempo (`ALIGN_TEMPO`, `ALIGN_TEMPO_MEMORY`).
  A held bar, a slowing one or a rushed beat costs just the change it makes; nothing names them;
- a written chord may take up to three heard onsets within 0.3 s (a strum or a roll heard as
  several), and takes the time of the first heard note of it;
- an empty bar's downbeat scores a heard onset, as before; a bar after the last match with nothing
  struck in it (a chord tied on) follows by the tempo.

Each bar line is its downbeat's heard time, or read off the matches around it (only matches that
hear most of their pitches anchor). The free search's order is kept only if the notes fit it
better than the score's own order: a bar the search could not follow reads to it as a departure,
but the score's order explains those notes better. The fixed-order search aligns the score's
whole order, however far its own tempo model reached. Every way a match can sit is kept apart
with its own tempo: keeping one best per cell lost the right reading three times (see
`align_notes`). Five pieces' runs, old and new, are compared in RUNS.md run 18.

No bar ends past the recording's file (`audio/mono.wav`, recorded in `structure.json` as
`mediaSeconds`), less 0.05 s: the transcription's last notes can run on past it, and a sync that
does is refused by the player outright. `verify` checks the same.

A held-back ending — a final ritardando, a last chord placed late — is beyond tempo steps of
a step or two a bar, so the search stops a bar or two short. When the path otherwise follows
the score's order, `close_ending` places each missing bar at the first onset where most of
its downbeat's exact pitches sound together, and the report says so; the note alignment then
times them with the rest.

**The bench** (`bench.py`, `bench.json`) runs both searches on synced library pieces whose run's
transcription is kept in `~/.cache/mnx-lab-runs/bench/<name>/`, judges each as the player would
(written notes heard against chance; `align.ts sync`, a dry run) and against the stored sync, and
fails a piece that hears fewer notes than its recorded baseline or stops following its order.
`--against <ref>` runs the search as it was at a git ref beside it; `--record` sets the baseline;
its docstring says how to add a piece. The selftest (synthetic performances) runs in the landing
gate whenever `align.py` changes; the bench needs the library and the cached transcriptions, so it
is run by hand.

Promotion: the search is ~300 lines of numpy and could become TypeScript in `src/audio/`
for an in-app "sync automatically" — once a few more runs say it generalises.
