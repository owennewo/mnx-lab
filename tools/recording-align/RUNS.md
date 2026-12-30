# Recording alignment runs

The `sync-recording` skill's memory: one entry per run, newest last, each ending with what
it taught. The skill reads this before every run and appends to it after (its Step 8).
Numbers come from `report.md`; "improvised" lists everything done that the skill did not say
to do — each is a gap to close.

## Lessons so far

- The score's marked tempo is not to be trusted (220 marked, 202 played): the search's
  tempo range is wide on purpose.
- A forced full-score alignment fails loudly with impossible tempos (330–440 bpm); that is
  the signal that the recording does not cover what was assumed.
- The key check's runner-up is often a fourth or fifth away and scores ~0.8 on a modal tune;
  only a near tie means anything.
- A transcription's repeat structure can be wrong (an ending no pass reaches); `score` prints
  it as a pass diagnostic, and it is worth telling the owner.
- Judge a transcription by notes found **minus chance**, not found alone: a denser
  transcription (half speed, run 3) finds more of the score and matches more by accident.
- **The owner's tolerance is ~80 ms** (2026-10-15: "I'm unlikely to notice anything under
  80ms time sync being incorrect"). Timing differences of tens of milliseconds between two
  methods decide nothing; what matters is a bar or a beat in the wrong place — the order, the
  margin over chance, the weak bars. Run 3's ±11 ms between speeds was measured against
  full speed's own sync, so it says neither is more precise.
- **Tuning readings of +33 cents were Basic Pitch's**, not the recordings': +33 is one of its
  pitch-bend steps (a third of a semitone). Measured from the audio (run 7), Teen Spirit is +7
  and the Quaker +0.
- A transcriber that hears fewer stray notes is worth more than one that finds a few more of
  the score's: it lowers chance, and the margin is what keeps a lookalike passage out (run 7:
  Sun Did Glide's outro, which Basic Pitch took for bars 9–14).

- **A sync with the right order can be tightened without searching for the order** (run 9):
  `--fixed-order --near-sync` held to the existing sync's bar lines finds the timing even on a
  half-written score, where the free search wanders. Two of two Soundslice syncs measured were
  early (runs 6, 9); whether that is general is the next thing to measure.

- **Score a sync as the player plays it, not as the search proposed it** (run 9): the report's numbers
  looked fine while the player ran bar 80 onward 1.5× fast. `sync` and `verify` now replay the written
  notes through the player's own sync (`verifySync.ts`). On the real runs: Jansch, Teen Spirit, Sun Did
  Glide, the Quaker, Blackbird and Everybody Wants all pass (74–95% against 12–41%), and run 9's stale
  sync, rebuilt, fails on bars 80–84 and 102–109 with the drift named. Threshold: four bars running
  under 50%. No audio work: it reuses the run's notes, in seconds.

## Open questions

- A recording that departs from the score's order: which of the three options do owners
  choose, and should the tool help edit the score's repeats? Run 4: the owner chose to
  restructure the score, once three recordings showed the score was the outlier; the edit
  needed a hand-written script (gap 6 below), so yes, the tool should help.
- A singer: answered in run 8, revising runs 6–7. Those found the unseparated mix as good as
  separating, but the stem they compared against had been damaged by htdemucs_6s. Against a
  vocal model's instrumental, the mix loses about 1.5 points of notes; Step 3 now separates a
  singer with Gabox INSTV7N (HyperACE v2 on request), and a band with SW.
- Recordings longer than ~4 minutes: the search drops to 20 ms frames there; is that enough?
- **Half-speed transcription** (`transcribe --half-speed`): on a fast piece with triplets, does
  it beat full speed on found − chance, weak bars or bar placement? Run 3 is the control at
  ~200 bpm, where it does not. Owner's question, 2026-10-15: "this song is quite fast and has
  triplets. Perhaps if we do fast and slow we can compare both".

---

## Run 1 — 2026-10-14 — The First Time Ever I Saw Your Face (Bert Jansch)

- **Piece** `66384ce413d05771` — a GP4 transcription (John Sejer), DADGAD, imported with
  *From a file*, capo set to 1 by the owner. 31 written bars, 56 performed (1–21, 1–20, 22–24,
  26–31 ×2; bar 25's "2nd and 3rd" ending unreachable).
- **Recording** YouTube `MlDVbPBl45Q`, 55 s, solo guitar, close-up, capo 1. No voice.
- **Method**: improvised end to end in a session — this run is what the skill was written from.
- **Found**: 1–21, 1–20, 22–24 (44 of 56 performed bars; the clip ends there). 86% of score
  notes by pitch class (85% exact) against 19% chance; downbeats median 5 ms; 198–209 bpm.
- **Gates**: key fit +0 (capo 1 confirmed); a first, forced full-score alignment failed with
  330–440 bpm and was abandoned for the free-order search.
- **Written**: 45 cuts, 38 snapped to a heard downbeat; studio sync segments, one per bar.
- **Owner**: "You've done an excellent job of syncing a recording to a track — it really was superb."
- **Lessons**: the seven habits now in SKILL.md.

## Run 2 — 2026-10-15 — regression of run 1 with the committed tools

- **Purpose**: the skill's tools must reproduce run 1 without improvisation.
- **Result**: the same order; 86% / 85% against 19% chance; 45 cuts, 38 snapped; every sync
  point within 20 ms of run 1's stored sync (mean 2 ms). Bar search 3 s (run 1: 86 s).
- **Fixed on the way**: the key check compared twelve shifts instead of seven, and a fifth's
  0.83 tripped the ambiguity flag; the flag now needs a near tie (< 0.05).
- **Not written** (dry run): the piece already has run 1's sync.

## Run 3 — 2026-10-15 — half-speed transcription, controlled on run 1's recording

- **Question** (owner): does slowing the audio to half speed before Basic Pitch help a fast
  song with triplets? Tested first where the right sync is known: run 1's recording, ~200 bpm,
  few triplets. Half speed = a pitch-preserving stretch, times scaled back after.
- **Result** (bar lines compared with run 1's stored sync, which slightly favours full speed):

  | | full speed | half, ffmpeg `atempo` | half, Rubber Band crisp |
  |---|---|---|---|
  | notes heard | 472 | 784 | 909 |
  | score notes found (pitch class / exact) | 86% / 85% | 87% / 81% | 91% / 88% |
  | chance | 19% | 28% | 32% |
  | found − chance | **67** | 59 | 59 |
  | weak bars | 2 | 3 | **1** |
  | bar lines vs stored: median / max | 0 / 20 ms | 11 / 70 ms | 11 / 50 ms |
  | systematic offset (signed median) | — | 1 ms | 1 ms |

  Same order in all three. Slowed, Basic Pitch hears more of everything: more of the score
  (Rubber Band recovers two of three weak bars) and more that is not there, so the margin over
  chance falls and bar lines scatter ~±11 ms with no bias.
- **Verdict at this tempo**: full speed for the sync; half speed (Rubber Band) as a second
  opinion on which bars the transcription got wrong. Not yet a reason to change the default.
- **Kept**: `transcribe --half-speed [--audio <wav>]` (Rubber Band, crisp, percussive
  detector) and a `transcription.json` beside `notes.json` saying which speed made it; the
  skill's Step 3 runs both on a fast or triplet-heavy piece and compares found − chance.
- **Next**: the owner's fast song with triplets is the real test.

## Run 4 — 2026-10-15 — Merrily Kissed The Quaker (three candidate recordings)

- **Piece** `8ab33f9e192ee9de` — a GP transcription tagged Pierre Bensusan, DADGAD, capo 4,
  4/4 at a marked 128 bpm in triplet eighths; 45 written bars, no repeats, 45 performed. In
  content it is three 4-bar parts written A B C · A B C · A′ B′ · A B C (A′ and B′ an octave
  down; bars 1–12 = 13–24 = 33–44 nearly note for note).
- **Recording 1** YouTube `TuUnWQV-c8U` (Bensusan, *Merrily Kissed the Quaker/Cunla*, 257 s):
  key +0, tuning +33 cents. 6–105 s is this tune played A A B B C C twice (83% found, 88% at
  half speed); from 107 s it is another tune, *Cunla* (50–59%). Overall 67% / 36% chance,
  44 weak bars, 104–121 bpm. **Owner rejected the pairing** — a medley is not a good pair.
  Half speed, first 105 s: same order, bar lines median 0 / max 40 ms apart, weak bars
  4 → 0, overall margin 31 → 28 points: a tie on what a listener hears; full speed kept.
- **Recording 2** YouTube `eynTWo8xXGs` (Nik Davies, *Celtic Fingerstyle Guitar*, 119 s):
  key +0, +33 cents; 80% / 77% exact against 37% chance, 2 weak bars, downbeats 6 ms,
  116–123 bpm. Played A A B B C C · A′ A′ B′ B′ C C · A A (56 bars, octaves checked by exact
  pitch: low bars 71–92% against their high twins' 12–43%), with first/second-time endings
  that are the score's own pickup-less and pickup bars.
- **Recording 3** YouTube `HhsCSPxFz0c` (Matthias Siegrist, same title): **key fit −2**
  (capo 2 or a whole step down). Against the score shifted −2: 79% / 35%, 5 weak bars, the
  same 56-bar form as Davies — the same arrangement two frets lower.
- **Owner's choice**: Davies, with the score restructured to the doubled form. Written
  as a checkpoint (version "Doubled form: A B C A′ B′ C A, each part repeated"): 32 written
  bars, 57 performed, each part in repeats, voltas where the score had a pickup and a
  pickup-less ending (one copy of bar 44 with fresh note ids); storage check `gains` only
  (explicit `repeatEnd.times`). Bensusan recording removed (unsynced), Davies attached.
- **Against the restructured score**: the free search followed the score's order for all
  57 bars; 80% / 37%; downbeats median 6 ms, 90th percentile 24 ms; 113–123 bpm.
- **Written**: 57 segments, 58 cuts (55 snapped), 0.38–114.57 s; piece revision 5.
- **Owner**: "I think it lines up very well."
- **Improvised** (each a gap to close):
  1. **Assessing a candidate video not on the piece**: `fetch` only reads attached
     recordings, so each candidate got its own run directory with `piece.json`'s
     `external_id` swapped by hand. Wanted: `audio --video <url>` for assessment runs.
  2. **Lookalike bars**: the DEPARTURES list (21 on recording 1, 8 on recording 2) was mostly
     the search choosing between identical bars. I grouped bars by content (exact and by
     pitch class) and mapped the found order to parts by hand. Wanted: the report names
     lookalike bars and prints the order as content classes.
  3. **Finding where a recording stops being this score**: the report has one overall found
     figure. I computed found per stretch (83% / 59% / 50%) and a self-similarity check —
     each later bar against the well-matched first 105 s (0.52–0.62, against 0.87 within the
     first half and 0.49 for bars shifted half a beat). A wrong-key copy of the score as a
     chance baseline **failed**: the search drifted to 32 bpm and is not comparable.
  4. **Octave variants**: pitch class cannot tell A from A′; I compared exact-pitch found
     against each variant per row.
  5. **Assessing a recording at a different capo**: Step 4 says stop; to answer the owner's
     "is it a closer match" I shifted a copy of the score −2 and searched that. Right for
     assessment, never for a sync.
  6. **Restructuring the score**: no tool. A scratchpad script rebuilt the global and part
     measures from a plan of parts (repeats, voltas, a copied bar with renamed ids, slide
     targets checked to stay within their bars), compiled the passes, ran
     `checkStorage`, checked the stored `.gp` reads back in the same order, and posted a
     checkpoint (`POST /pieces/:id/renditions`, tags from `projectPieceTags`). Dry run first.
  7. **Swapping a recording's media**: the library refuses a media change on an existing
     recording ("Attach a new recording to use different media"), so the swap is attach
     (`PUT` with a new `studio-<uuid>` and `video`) then remove (`DELETE`), by hand with
     curl. Claude Code's auto-mode classifier blocked both until the owner said to do them;
     a removal needs the owner's explicit word, like `--replace`.
- **Time**: one session; three candidates downloaded and transcribed.
- **Next**: gaps 1 and 7 are small `align.ts` commands (`audio --video`, `attach`); gap 2
  belongs in the report; gap 6 is the larger one (a plan-of-parts restructure that writes a
  checkpoint) and earns its place when a second run needs it.

## Run 5 — 2026-10-22 — Smells Like Teen Spirit (a piece made from the screen)

- **Recording** YouTube `uJmRqAa9Hrk`, 182 s, Nikola Milovanovic's classical guitar
  arrangement, standard tuning, E minor (Nirvana's F minor a semitone down), ~96 bpm. No piece
  existed: the owner asked for one to be made from the video.
- **Method**: the video shows the arranger's notation + tab for 4–95 s, then nothing (the second
  half is a repeat). `screen.py pages` found the panel and its six pages unaided (4K stream);
  the 33 bars were read by eye into tab text and built (`build`), the preview compared with the
  pages, then judged against the audio **before** the piece was made; `create`, `attach`,
  `fetch` (the stored score read back byte-identical), `sync --write`.
- **The score's notation ≠ the performance**: the first ending's `:|` (bars 29–32) returns, by
  the notation, to the `|:` at bar 21; he plays back to bar 5. Measured first by chroma
  self-similarity (the second half = the first shifted 80.3 s = 32 bars), confirmed by the
  search. Written as segno 5 / To Coda 28 / D.S. al Coda 32 / coda 33, keeping the arranger's
  `|: 21–24 :|` (`passes.ts` does not nest repeats). Sections added: Intro, Verse, Pre-chorus,
  Chorus, Interlude, Ending.
- **Found**: 65 of 65 performed bars in the score's order; 90% of score notes by pitch class
  (89% exact) against 13% chance — the widest margin yet; downbeats median 13 ms, 90th
  percentile 31 ms; 93–100 bpm until a final ritardando (72 bpm). Key fit +0, tuning +33 cents.
  One weak bar: the last bar 28 (2/9), a ritardando no straight stretch fits — its bar lines
  are right.
- **Gates**: none fired. The search first stopped one bar short: the final chord lands 0.8 s
  after the tempo it could reach.
- **Written**: piece `ccef043db55deb0d` (revision 2), 65 segments, 66 cuts (62 snapped),
  5.15–168.68 s.
- **Fixed on the way** (each was improvised first):
  1. No way to make a piece from a transcription → tab text (`tabText.ts`) + `build` /
     `create` / `attach`.
  2. Finding and saving the on-screen score → `screen.py pages`.
  3. `audio` needed a piece (run 4's gap 1) → `audio --video <url>`.
  4. A held-back ending → `close_ending` places the last bar or two at their downbeat's exact
     pitches; a selftest case fails without it. Jansch regression unchanged (45 cuts, max
     20 ms / mean 2 ms from the stored sync).
- **Lessons**: reading errors come from placing a digit on the wrong tab line in a downscaled
  image — calibrate each page on a bar the notation confirms, and zoom ×2 when in doubt (one
  page here needed it). Build and run the bar search before making the piece: the numbers say
  whether the reading is right while it is still a text file.
- **Checked against the arranger's PDF** (the owner bought it, after the run): all 33 bars
  match — every string, fret, rhythm, tie and voice. The PDF has no `|:` at bar 5 either, so
  the return to bar 5 is the performer's, not a misreading. The screen-reading method's first
  oracle check: no errors in 33 bars.
- **Owner**: "Wow - you did brilliantly" (2026-10-22, after the PDF check).
- **Time**: one session; reading the 33 bars was most of it.

## Run 6 — 2026-10-27 — Sun Did Glide (Chris Brain), the owner's own transcription

- **Piece** `dcbc40c2dcd33f45` — the owner's transcription (the only one there is), EADGAE capo 4,
  160 bpm marked; vocal + guitar. **Recording** YouTube `iol5eETQsqw`, 231 s, synced earlier in
  Soundslice (154 points).
- **The score's notation ≠ studio's reading**: the Interlude (bars 47–68) was a lone "2." ending
  holding the `:|x3` of the 9–68 strain. Soundslice and the performer read A, A + Interlude, A
  (153 bars); `passes.ts` took the skipped ending's repeat sign with it (55 bars), so in studio
  the sync was right only through bar 46. Fixed in `passes.ts` at the owner's word (c4205727,
  then 5721c252 for a loop it introduced on "1.3. / 2."). MuseScore reads the old way (55 bars);
  tested on tiny scores, the notation all three agree on is "1.3." on bar 46 with `:|`, a copy of
  bar 46 starting "2." through the Interlude — written so at the owner's choice (78 bars).
- **Method**: vocals out (BS-RoFormer) then htdemucs_6s's guitar stem; the bar search on the
  stem with the recording's 153-bar order (score.json's `order`, `edges` and the never-performed
  bars 47–68 in `written` filled in by hand, before the `passes.ts` fix); bars 75–77, a
  ritardando to ~107 bpm outside the search's tempo range, placed by hand on heard downbeats.
- **Found** (Basic Pitch): 88% exact against 21% chance; downbeats median 7 ms; 154–175 bpm.
- **The Soundslice sync was early**: MuScriptor's notes (not used in the fit) within ±70 ms of
  it 51%, of the new sync 92% (±40 ms: 27% → 91%).
- **Written**: `sync --write --replace` at the owner's word — 153 segments, 154 cuts (148
  snapped); rewritten with the same cuts when bar 46 was split, to rename the segments.
- **Checking the transcription**: written notes no listener hears in any pass, and notes ≥ 2
  listeners hear in every pass but not written (`disagreements.py` in the session's research
  code), each shown to the owner as score bar + pass with the video time and per-pass evidence.
  The owner settled them by ear: 14 changes, 4 left as written (heard by eye, too quiet to
  hear), one dead note marked (an attack with no pitch: a low thud plus a high click).
- **Improvised** (each a gap to close):
  1. A recording that plays more of the score than `passes.ts` performs: no way to give the
     search another order → score.json edited by hand. Fixed at the root (`passes.ts`).
  2. A ritardando ending beyond the search's tempo range → bars placed by hand. Run 5 had one
     too; `close_ending` places one or two bars, not three slowing bars.
  3. Editing the owner's score (add, remove, retune notes; split a bar; mark a dead note) →
     hand-written scripts over the MNX document, each checked by a storage round trip and a
     bar-by-bar diff before saving. The tool should help (run 4's gap 6 again).
- **Owner**: settled every finding by ear; the sync itself not yet judged.

## Run 7 — 2026-10-27 — MuScriptor in place of Basic Pitch, against the recorded runs

- **Why**: on drafting tests MuScriptor (medium) found 92–95% of notes where Basic Pitch found
  79–84%, held on Sun Did Glide, which no model can have trained on. The owner chose to replace
  Basic Pitch outright.
- **Regression**, the same audio through both (dry runs):

  | run | order (Basic Pitch / MuScriptor) | found exact vs chance | margin | weak bars | vs stored sync |
  |---|---|---|---|---|---|
  | 1 Jansch | 44/56 both | 85/19 → 86/11 | 66 → 75 | 2 / 2 | 2/20 ms → mean 12, max 39 ms |
  | 4 Quaker | 57/57 · 56/57 | 77/37 → 71/25 | 40 → 46 | 2 / 4 | last bar unplaced; one point 130 ms |
  | 5 Teen Spirit | 65/65 both | 89/13 → 92/9 | 76 → 83 | 1 / 1 | last bar + end 250–270 ms |
  | 6 Sun Did Glide | departs at the outro · follows | 88/21 → 92/13 | 67 → 79 | 2 / 0 | bar 76 200 ms |

  Mid-piece the two place bar lines within ~40 ms of each other everywhere; every larger
  difference is a final bar in a ritardando. MuScriptor is weaker on the Quaker's fast triplet
  eighths (half as many notes heard) and leaves its last bar unplaced.
- **Changed**: `align.py transcribe` runs MuScriptor (`--instruments`, `--keep`), `check` reads
  tuning measured from the audio, the skill's environment is `~/.venvs/muscriptor`, and the Jansch
  gate is re-baselined (Step 8). MuScriptor is deterministic: two runs, byte-identical notes.


## Run 8 — 2026-10-28 — which separator, per kind of recording (a drafting experiment, no sync written)

- **Why**: separation was chosen by hand and inconsistently: an htdemucs_6s guitar stem for a band,
  none for a singer. The question was asked three times, once per kind of recording, with the
  decision rule set before anything ran: the best fretless note F1 (MuScriptor medium, with the
  repeat vote), and a 0.5-point tie margin.
- **Benches**: guitar alone (Teen Spirit, Jansch); guitar + voice (Teen Spirit with Cormorant's
  vocal laid over it; Sun Did Glide, live); a band (Teen Spirit with Cormorant's vocal, drums
  and keys). The truth for each is its studio piece. Bar lines were fixed and identical for every
  candidate.

  | recording | candidates (F1 averaged over the benches) | time for a 3-minute song |
  |---|---|---|
  | guitar alone | unseparated 88.6% = Gabox 88.6% = HyperACE 88.6% (identical) | — |
  | guitar + voice | unseparated 92.8 · ep_317 instrumental 94.0 · Gabox Mel-Band v5n 94.05 · **INSTV7N 94.25** · FV8 93.8 · FV8b 93.7 · Bleedless V3 93.6 · SW 94.6 · **HyperACE v2 95.3** | 0 · 9 · 2–3 (every Gabox) · 15 · 48 min |
  | a band | **SW guitar 93.4** · ep_317 then SW 93.8 (a tie) | 15 · 25 min |

  On Sun Did Glide, HyperACE got 62% of bars right ignoring string; INSTV7N got 44%, SW 50%.
- **Owner's choice** (2026-10-28): "lets make the INSTV7N the default choice with HyperACE v2 as
  the quality choice offered only for more challenging pieces". INSTV7N won among four siblings
  of one architecture, by an amount inside the tie margin. It is unconfirmed until it holds on a
  voice + guitar recording it was not chosen on.
- **Traps found**: `bs-roformer-infer`'s `_instrumental.wav` is the mix minus the model's
  first stem, so for SW it is in effect the unseparated mix, and for HyperACE it is the voice. Both
  instrumental models leave a ghost of the voice where only the voice sounds, which MuScriptor
  hears as guitar notes.
- **Changed**: Step 3 separates by kind of recording; README "Separating the guitar" has the table,
  the models and the environments; `separate_hyperace.py` runs HyperACE and refuses any model
  code other than the version that was audited.

## Run 9 — 2026-10-29 — Everybody Wants To Rule The World (Gabriella Quevedo): the fixed-order search

- **Piece** `2b156138db0c7716` r4 — the owner's transcription of Gabriella Quevedo's arrangement,
  Open E♭ (D♯ A♯ D♯ G A♯ D♯), 12/8; 111 bars laid out from Soundslice with sections, bars 1–45
  and 52–57 written, the rest placeholder rests. **Recording** YouTube `aqx5AO4fxDU`, 250 s, guitar
  alone; Soundslice sync on every bar. First piece of the glow-up log.
- **Tuning**: she tunes to A=428 (her description). `check` read −48 cents and **key fit −1**:
  near a quarter-tone flat, most notes round down. Retuned +48 cents (Rubber Band) and transcribed
  again: +3 cents, key +0, 3213 notes heard instead of 2330.
- **The free search wandered**: 87% / 79% found against 49% chance, but 20 departures — the empty
  bars score nothing anywhere, and the riff bars (6–13, 28–31, the outro) are lookalikes.
- **The existing sync** (measured per bar against the written notes): 100 ms early at the start,
  200 ms by bar 40 — past the owner's 80 ms. On it, the written bars score 57%; with each bar's
  best offset, 84% exact against 4% chance.
- **Built: the fixed-order search** (`structure --fixed-order [--near-sync [s]]`): the score's
  performed order, timing only; unwritten bars placed by heard onsets and measured by their time
  signature; weak runs and unexplained notes flag a recording that leaves the order; the report
  says how far bar lines moved from the existing sync. `score` now writes the existing sync
  (through `createRecordingSync`) and each bar's time-signature length, and lists bars whose
  contents do not fill it. Selftest: the free cases unchanged, the same five in fixed order (the
  skipped repeat flagged), lookalike bars, unwritten bars with misfit placeholders, an early sync
  tightened. Jansch: free search unchanged (86/86 against 11%, within 39 ms of the stored sync);
  fixed order identical to it, with and without `--near-sync`.
- **On this piece**: `--fixed-order --near-sync`: 111 of 111 bars, 86% / 82% found against 44%
  chance (the riff makes chance high), downbeats median 10 ms; bar lines moved +100 ms median,
  90% within 182 ms. Without the window, the 54 unwritten bars after bar 57 stretched up to 7 s
  to fill the recording's tail — hence the UNWRITTEN STRETCH warning.
- **Findings about the score**: the pickup is wrong — she plays six eighths (D♯5 A♯4 D♯4 G4 D♯4
  G4, 1.34–2.45 s), bar 1 holds four sixteenths and is a sixteenth over its 4/8; so bar 2 starts
  ~150 ms early and the sync's beat unit falls to 1/16. Placeholder rests misfit 12/8 in 46–51
  (2 wholes), 80–84 and 102–111 (1 whole).
- **Improvised** (gaps): retuning (now in Step 4; a `transcribe --retune` would save the
  command); measuring the existing sync's offset per bar (now the report's "from the existing
  sync"); the lookalike map of unwritten bars against written ones (which written bar an empty
  bar sounds like — the copy list for an unfinished score) and the recording's self-similarity by
  section (does she repeat closely enough for repeat signs) — both one-off scripts, kept out until
  a second piece wants them.
- **Then, with the owner's go-ahead** (same day): five named versions corrected the written half
  (GLOWUP_LOG.md has the list), and the sync was replaced by the fixed-order search, held near
  the old one (revision 11): no weak bars, 89% / 82% found against 44% chance.
- **Slaps** (thumb hits on beats 2 and 4, written as dead notes): MuScriptor's guitar transcription
  hears each as ~4 pitched notes (open D♯2 + D♯3 and the held chord); `transcribe --instruments
  acoustic_guitar,drums` hears them as snare / side-stick hits (81, recall ~60%, precise where
  checked); a high-band percussive onset measure (HPSS, 2–8 kHz) separates them from plain beats
  (median 1.9 against 0.6). The video settled the in-between ones: a lighter slap, not a missing
  one. Studio plays a dead note at its open string's pitch, so a slap written on string 5 reads
  as a "missing A♯2" to the notes check.
- **A weak bar at a tempo jump can be a bar of another length**: bar 5 measured as an 8% rush the
  search's tempo smoothing could not follow; its eighths were even — it is 11/8. Read the heard
  onsets of a weak bar before blaming the transcription.
- **Gaps**: `transcribe` with `drums` kept writes the hits into `notes.json` as pitches (D2, C♯2)
  — percussion wants a file of its own, and the notes check should judge a dead note against it;
  the edits were a one-off script (`save-version`: export check, other bars unchanged, a picture,
  a named version) — run 4's and run 6's gap a third time, so it now earns a tool.
- **A stale sync, then a short one** (same day): copying choruses into placeholder bars of 8
  eighths made them 12, and the sync, which counts beats per bar, played them 1.5× fast (the owner
  heard it). Rewriting it, `score` read the old sync through the player's map — by beats, so wrong
  from bar 81 — the near-sync window held the search to bar 80, and an 80-bar sync went out because
  the report was read through a filter. Restored from the old sync's cuts (revision 17). Fixed:
  `score` takes a one-segment-a-bar sync's bar lines from its cuts and reports STALE SYNC bars;
  `sync` refuses a replacement that reaches fewer bars; Step 7 says both.
- **Drafting the empty bars from the recording** (the solo, 66–71): 118 notes heard, 15 dropped as
  slap ring, 14 slaps; the owner's review changed one event in six bars. Two things the draft
  cannot hear yet, both found there: a **bass overtone taken for a note** (an F5 that rose and fell
  with the C♯3 under it — its 5th partial; the real top note was 9 dB louder and already sounding),
  and a **natural harmonic taken for a fretted note** (G4 written s2 f9; its attack and an almost
  undecayed ring said s3 12th-fret harmonic — the owner's ear first). Both are checks for the next
  draft: a high note on a simultaneous bass note's 3rd–6th partial is suspect; a long-ringing note
  at an open string's 12th/7th/5th-fret harmonic is offered as one.
- **Drafting solo 2 (72–79) revised all three draft rules**, each by a failure on it:
  the **overtone check** runs only over a fretted bass note — over an open-string pedal (D♯2 on every
  eighth) it dropped eight G4s that are melody, since an open string's partials are always there;
  **slaps** come from the percussive measure on beats 2 and 4 as well as from drum hits — the drum
  transcription heard none of this section's 13; a slap removes **only the open D♯2/D♯3 it rings** —
  dropping notes "re-sounded" before it ate the chord she plays with each slap and a repeating
  figure (45 notes, then 35, then the right 24). **Harmonic detection was tried and dropped**: in an
  open tuning the open strings sound the harmonic pitches and ring in sympathy — 23 candidates in
  the solo for one real harmonic. Harmonics stay with the owner's ear and the video.
- **A passage played more than once is drafted from all its passes voting** (the interlude, three
  passes): each pass cleaned and quantized alone, then a note (pitch, sixteenth ±1) stands where
  most passes have it, slaps likewise. 40 single-pass notes fell away — open-string ring, a G♯1
  below the lowest string, a few one-off melody notes — and what stood was one figure repeated
  exactly, which then matched every pass (16–23 notes found a bar). A vote is the cheapest cleaner
  there is; use it wherever a section repeats.
- **The pipeline's `quantize` drops a note heard before the first bar line** of what it is given,
  rather than snapping it onto beat 1 — bar 86's downbeat F2, 20 ms early, was lost. Drafting a
  section from the middle of a piece, notes up to 50 ms before its first bar line are now moved
  onto it first.
- **The same chord reported on every eighth is ringing, not strumming** (the outro): the transcriber
  re-reports a held chord, open strings and all, each time something new is plucked — six notes
  twelve times in a bar. I read it as strumming and saw strumming in the video because I expected
  it; the owner heard the opening riff, and bars 8–13 fit. Look for a repeated identical cluster
  before believing a dense bar; the video confirms nothing it is asked leading questions.
- **A ringing final chord breaks the bar search's tempo model**: bar 109 slows, the last chord
  rings 11.6 s; bar 110 placed by hand from the chord's attack to the end of the recording.
- **The fret step prefers open strings, and in an open tuning that is often wrong** (the bridge's
  bar 47: an E♭ chord at frets 5-4-3-5 drafted as open strings). A per-bar position hint — from the
  video or the owner — is the next thing the drafting step needs; here a no-open re-run did it.
- **A unit can be shorter than a section**: the bridge is a two-bar unit played three times — one
  analysis compared its halves misaligned (0.14) and called it unrepeated. Vote over the unit.
- **Wrapped up**: every bar written; sync covers all 110 (revision 29). Owner: *"much improved but
  some string selection issues … pitch is pretty good"*. The weak link of drafting is the fret step,
  as the bridge showed: strings and positions need evidence it does not have (video, the owner's
  hand). The session's tools wait in `.scratchpad/glowup/` for a second piece to earn promotion.
- **Time**: one long session — analysis, two tool changes landed (fixed-order search; stale-sync
  and shorter-sync guards), 20 named versions, five drafted sections.
- **Afterwards, from what run 9 could not hear** (2026-10-30): `verify` above; `sync` refuses bars that
  do not fill their time signature (`--misfit`) and a score saved since the fetch; the Mix panel warns
  when bars changed length under a one-segment-a-bar sync (`staleSegmentBars`); `transcribe --retune`
  does what was done by hand here and resolves −48 from +52 by the key fit, and `check` flags a recording
  whose sound differs from its stored tuning by over 25 cents.
  What `sync` will write is decided in `decisions.ts`, and `checkpoint` (the session's save script, on its
  third use) in `checkpoint.ts`, so both are tested without a library or a run.

## Run 10 — 2026-11-02 — Fields of Gold (Dominic Miller, Serge Kottelat's transcription): a piece from the screen, a freely played intro

- **Recording** YouTube `DcYB98RRvWw`, 175 s, Miller alone on classical guitar, standard tuning, capo 3, with
  Kottelat's notation + tab on screen for all 79 bars (0–165 s) and a cursor. No piece existed: the owner asked for one.
- **Piece** `18b7fb82180507ec` r2 on the local dev library: 79 bars, 79 performed (no repeats printed),
  Intro / Interlude / Verse 1–4 / Bridge / Coda, recording attached and synced.
- **Method**: page turns from `ffmpeg`'s scene detection on the chord-name row (the cursor never reaches it), each page
  stitched cursor-free from a late frame's left half and an early frame's right half (`screen.py` could not run yet; the
  environment was missing). Read in one pass into tab text; the stored score drawn page by page with `barsAlone` and
  compared by eye on 9 of 20 pages. The piece was made before any audio check, at the owner's direct request, because the
  environment could not be installed then (Claude Code's auto-mode classifier refused it; the owner installed it the next day).
- **Found**: key fit +0 (1.00 against 0.80), tuning +25 cents. Free search 82% / 81% against 10% chance, downbeats median
  10 ms, 90th percentile 40 ms, 106–126 bpm, with four departures. Fixed order 79% / 78%, downbeats median 10 / 30 ms, with
  weak runs at bars 3–5, 10–12 and 76–79.
- **Gates**: the departures and weak runs fired, and none was a departure. Heard note by note, bars 1–12 and 76–79 follow the
  score in order: he plays freely, past what the tempo model allows (bars 3–5 up to 0.93 s out), and a stray bar 1 stood in
  for the breath after bar 12 and the a tempo at bar 53.
- **Written**: at the owner's word, from a copy of `structure.json` with 18 bars placed on heard downbeats (1–13, 53, 76–79;
  bar 77 opens on a tie, so its line is an estimate from the tempo): 79 segments, 80 cuts (64 snapped), 0.16–161.83 s,
  revision 2. `verify`, on what was stored: OK, 84% of 556 written notes against 6% chance (80% before the placing).
- **A finding about the print**: bar 8 reads frets 4, 2, 1 on string 4 and the zoom confirms it; full and half speed both hear
  2, 1, 0 (G3, F♯3, F3). Kept as printed at the owner's word, for the owner's ear. Bars 14 and 33's sixteenths sound about
  150 ms ahead of the print; left alone.
- **Fixed on the way**: tab text had no triplets (`t3(…)`), grace notes (`g:`), hammers/pulls (`p`) or slides (`s`); bars 8,
  12, 41, 51 and the bridge cannot be written without them. A slide's `direction` does not survive a `.gp`, so it is not
  written. The README's install order let torch be replaced by a build with no kernels for the GPU, past the selftest.
- **Traps**: `double` marks a bar's *closing* line, so it goes on the bar before a new section. An explicit `final` is lost by
  the export (verdict `differs`) and adds nothing on the last bar. `barsAlone` keeps the first tempo only: slices all print
  158, while the document has 158/116/120/110. A grace note reads in `score.json` as the end of the bar before it, so bar 18
  answers for bar 19's grace.
- **Unmetered intro**: bars 1–12 print no time signature ("freely", dashed bar lines); written as what each bar holds (2/8, 3/4,
  5/8, 2/4 …), so the score shows signatures the arranger did not print.
- **Not carried**: chord names and diagrams, let ring, fingerings, arpeggio signs, fermatas, ral. Tab text has no way to say them.
- **Improvised** (gaps): placing bar lines by hand, in a copied `structure.json`: Step 5 now says how, and a fourth run doing it
  earns a command; per-bar misses and extras, heard against written, were a one-off script, and they are what told misplaced
  bars from misread ones, so the report should carry them.
- **Owner**: chose the sync with placed bars and to keep bar 8 as printed for now; the sync and bar 8 not yet heard.

## Run 11 — 2026-11-08 — Strolling Down the Highway (Bert Jansch): a singer, and the reader's own bug under the "overfull" bars

- **Recording** the piece's attached audio (`9423a33a…`), 182 s, Jansch singing and playing, capo 5, A=440 within −14 cents.
  **Piece** `4cc190c6b61e55f2` on the local dev library, a Soundslice import.
- **Method**: voice separated with Gabox INSTV7N (the `~/.venvs/separation` environment had to be built first: `uv venv
  --python 3.11`, `audio-separator[gpu]==0.47.1`, torch 2.14.1+cu126 — the README names the versions, not the commands);
  MuScriptor on the instrumental; fixed-order search; first and last bar lines placed on heard downbeats by hand.
- **First sync** (revision 5): 98 segments, 99 cuts (94 snapped), 74% of 1276 written notes against 21% chance; 124–136 bpm.
  Before it, bars 9, 14 and 15 read as a half beat **overfull** and were "fixed" provisionally (grace notes, a sixteenth
  triplet). That was wrong: **the Guitar Pro reader dropped any triplet that opened with sixteenths** (and, the same evening,
  swallowed the triplet after a long-short one) — 62a59d40, 2cc4b811. Read with the fixed reader, the original Soundslice
  file has every bar at 4 beats; the owner has since re-entered bars 14–15.
- **Form**: the owner wrote alternative endings (bars 14–18). Tested against the recording on copies before any change:
  "1. 5." on bar 15 alone, followed by 16–17 for passes 2, 3, 4, 6, needs 103 bars where the recording holds ~98 (58% found,
  tempo forced to 162 bpm); the ending **starting at bar 14** fits — 74% / 71% against 20%, 95 downbeats (90% within 20 ms),
  124–138 bpm. The free search picks each pass's ending as written except pass 6 (bars 14, 16 and 18 open alike); swapping
  any single pass's ending lowers the fit, pass 6 included. Bar 18 as 3/4 fits the last pass (≈126 bpm; as 4/4 it was
  squeezed to 216).
- **Written** (at the owner's word): endings fixed in the owner's own tab (revision 148: bar 14 `ending 1,5 for 2`, bar 15
  `repeat end 7`), then the sync (revision 149): 98 segments, 99 cuts (94 snapped), 0–179.7 s; `verify` OK, 74% of 1266
  written notes against 21% chance.
- **Weak**: bars 9–11 in pass 3 (≈66–71 s); bar 17 in pass 3 (8 of 14, ≈76.2 s). Notes questions, not timing ones.
- **Improvised** (gaps): testing ending layouts meant hand-editing copies of `score.mnx.json` and running `score` with
  `--local`; a "which ending does each pass play" report — the per-pass swap — would be one command. The skill should say to
  **re-read the source with the current reader** before trusting an "overfull" bar.
- **Owner**: chose the ending fix and the rewrite; the sync not yet watched.

## Run 12 — 2026-11-14 — Imagine (Tim Van Roy): a piece read from a tutorial's tab, then checked bar by bar

- **Recording** YouTube `Z4DHY0qbRVg`, Tim Van Roy's playthrough of Tommy Emmanuel's arrangement, Drop D. **Tab** from his
  tutorial `S9SBMhlMGeU` (on-screen tab panel, no notation). **Piece** `389e012102576c3f` "Imagine (tab reading)", made by
  this run; the owner's Soundslice "Imagine" (`7c1f69e8a92f21b4`) was the comparison and is now deleted.
- **Method**: the tutorial's pages from `screen.py` (2.5 GB video), read by hand into tab text (strings and frets; slots
  provisional), each column snapped to the 16th where the playthrough sounds one of its pitches (`snap.py`, reach 2.5
  16ths). Then a fixed-order search and, bar by bar, written-against-heard tables from per-section clip transcriptions
  (MuScriptor; half speed where full speed was unclear), each proposed change rendered as a before/after PNG and approved.
- **Sync** (revision 3): 67 segments, 68 cuts (51 snapped to a heard downbeat), 0.30–254.80 s; `verify` OK, 72% of 774
  written notes against 12% chance. Bars 54–62's lines were found late and moved (revision 14, 74% of 796). After the notes
  passes (revision 15): **77% of 807 against 12%**, 67 of 67 bars placed.
- **Fixed on the way**: `screen.py` held every frame of the video in memory and was OOM-killed (/tmp is tmpfs here; run files
  belong in `~/.cache/mnx-lab-runs/`) — it now streams in two passes (63b3fbd6). Artificial harmonics did not exist: built and
  landed (`core-artificial-harmonics`), tab text gained the `a` suffix.
- **Guitar Pro storage limits met** (each a checkpoint refusal, each worked around): at most 4 bend points per note (a 5-point
  bend became two tied notes); bend positions on a coarse grid (quarters, not sevenths); a tuplet's outer value as eighth×2;
  invisible rests (`space`) are lost; a grace container needs `graceType`; an arpeggio is stored with `arrow: true`.
- **Traps**: a proposal regenerated from its script drops hand edits made to its output (bars 28 and 43 came back) — keep every
  change in the script. A helper that `exec`s a loader overrides the document loaded before it. Clip-transcription tables read
  arpeggiated chords as separate 16ths; their spacing (≈140 ms against a 230–250 ms 16th) tells a roll from a figure.
- **Not carried**: fermatas and let-ring; the held bars are written in 4/4 and the sync absorbs the rubato (bar 35 runs 5.1 s
  against ≈4 s).
- **Owner**: approved every note change by picture; heard bar 25's G-string 0 and bar 37's rolled chord, both confirmed in the
  transcription; asked for the piece to be promoted to the deployed library and the old one removed (done).

## Run 13 — 2026-11-15 — Blackwaterside (Bert Jansch): a piece read from photographs of a book, form as the recording plays it

- **Recording** YouTube `f5Gcu0Sv6lk`, Jansch's *Jack Orion* recording, 225 s, voice and guitar, drop D, capo 4, +40 cents.
  **Source** six phone photographs of the owner's book (pages 46–47 and the coda page: tab and notation, 36 bars, with
  block lyrics). **Piece** `94f7ec7a2b23cfad` "Blackwaterside (book)", made by this run. The owner's two earlier attempts
  (Soundslice "Blackwaterside" `71a3ad5c18aec9c4`, "Blackwaterside lesson" `fb8d1013ffab87ca`) were not consulted, and were
  deleted at the owner's request once this one was synced (restorable from studio's deleted list).
- **Method**: each bar read from full-resolution crops of the photos (rotated upright; crops of a few bars at a time), tab
  first, notation for rhythm and voices, into tab text (`score.tab.txt`). Voice separated with Gabox INSTV7N, MuScriptor on the
  instrumental, then transcribed again with `--retune` (+40 cents → +1). `build`, then free and fixed-order searches against
  the transcription before the piece existed; `create`, `attach`, `tuning --cents 40`, `sync`.
- **Form**: the book repeats bars 13–30 six times ("1 & 2° only" on bar 29, a "1–6." ending, To Coda at bar 28, and no
  D.S.), which the player cannot express: its To Coda fires only after a D.S./D.C. The first draft wrote that as endings
  (1,2 / 3,4,5 / 6 = the coda). The free search on it (86% of 1184 written notes by pitch class, against 18% chance) found
  one departure: **verse 3, the instrumental, replays intro bars 1–8 instead of verse bars 13–19**, then verse bars 20–28,
  with **bar 22 cut to two beats**. The owner chose to write the form as played: intro 1–12; `|: 13–29 :|` for verses 1–2
  with endings 30 / 31 (the intro's pickup); the instrumental written out (32–48); `|: 49–64 :|x3` for verses 4–6 with ending
  65; the coda (66–72) as ending 3. 72 bars written, 122 performed.
- **Sync** (revision 3): free and fixed-order searches agree bar for bar. Follows the score's order (122 of 122 bars),
  **86% by pitch class, 83% exact, of 1183 written notes, against 18% chance**; downbeats median 10 ms, 90th percentile
  20 ms; 102–116 bpm (median 107) against 104 marked. 122 segments, 123 cuts (117 snapped), 0.26–219.35 s. `verify`: 90% of
  1073 against 19%, but FAILED on performed bars 100–103 (bars 49–52 in verse 6), so it was written with `--unverified`
  after the owner agreed. Weak bars: 42 (a rolled chord: its onsets spread past the matching window) and 49–52 in verse 6.
- **A wrong diagnosis, retracted**: in verse 6, bars 49–52 (2:54.9–3:00.2), MuScriptor wrote nearly every note a semitone
  low. I told the owner that was a pitch dip in the tape. It was not: measured afterwards, the tuning (`librosa.estimate_tuning`)
  is +36 to +40 cents throughout, and the bars' chroma matches verses 4 and 5 unshifted (0.996, 0.997; shifted ±1, 0.80–0.83).
  The transcription failed there, probably on the voice left in the separated track. **Lesson: measure the audio before
  telling the owner about a fault in the recording**; a transcription a semitone off for a few seconds is evidence about the
  transcription first. `verify`'s "under 50% heard" there is a false failure; the bar lines are anchored on both sides.
- **Improvised, not in the skill**: Step 0b assumes a video showing the score; a book photographed by phone needs rotation
  and per-bar crops (pages curl at the spine and slope across the page, so each digit's string is read against that bar's
  own lines). The book's numbering diverges from the score's after bar 29 (header comment maps them). `build`'s storage check
  rejects a repeated time signature on a copied bar (bar 31). `create` in a fresh run directory needs `score.built.mnx.json`
  beside `score.gp`.
- **Not carried by tab text**: accents, slide-ins from no fret, rolled chords, palm-muted bass / let ring, the coda's
  half-step bends (written as unbent quarters, one attack each).
- **Fixed on the way** (asked for by the owner while listening): a legato slide's tab arc floated in the technique lane,
  detached from its digits (e0643f47); switching Mix layers while paused parked the cursor and the BAR readout on bar 1,
  because the new source's start was read as the playhead moving (d25a6b8b).
- **Owner**: chose the form as played; asked for the piece to be the only version, the old two deleted, and the piece
  promoted to the deployed library.

## Run 14 — 2026-11-20 — With Or Without You (Tim Van Roy): a piece read from a PDF, one bar more in the playthrough

- **Recording** YouTube `5hrBObcvuCo`, Tim Van Roy's playthrough of Jacques Stotzem's arrangement (Patreon), guitar
  alone, drop D, 254 s. **Piece** `cb825f7b750b67f4`, made the same day from his PDF (`align.ts build` / `create`;
  the frets then checked against the PDF's own text with `align.ts pdf`, which found 12 half-tied chords).
- **Check**: key fit +0 (1.00, next 0.78), tuning +0 cents, 1733 notes heard against 1724 written. No separation.
- **Departure**: the free search followed the score for 108 of 109 bars and stopped before the final chord. Between
  the second bar 104 and the last bar he plays a bar the PDF does not have — harmonics (A4 D5 F#5 D5 A4 G4 A4) over
  the open low D, slowing. The owner chose to add it to the score: bar 105, frets inferred from the pitches
  (7th-fret harmonics on D, G and B, the G string's 12th), saved as a checkpoint with `--resize`. 106 bars written,
  110 played.
- **Sync** (revision 4): follows the score's order (110 of 110), **89% by pitch class, 83% exact, of 1732; chance 37%**;
  downbeats median 10 ms, 90th percentile 20 ms; 105–112 bpm (median 110) against 110 marked, the last two bars
  slowing to 76 and 48. `verify` OK: 92% of 1660 written notes against 23%. 110 segments, 111 cuts (109 snapped),
  0.20–251.20 s. Weak bars 30, 46, 51, 83, 87 — every one holds dead-note strums, which have no pitch to hear —
  and 104–105, the ritardando.
- **Fixed on the way**: `close_ending` looked for a held-back bar's downbeat at most one bar past the bar before,
  whose length it had itself guessed at the old tempo, so the final chord (2.2× a bar late) was never placed; bar 105's
  line was put on the heard chord by hand in a copy of `structure.json`. The window now reaches two bars past, and
  a selftest case ('holds back the end hard', the last bars at 2.3×) fails without it. Rerun with the fix, the search
  places 105 and 106 exactly where the hand did (236.90, 241.95 s). Jansch regression unchanged: the same order,
  86% / 86% against 11%, cuts mean 13 ms, max 39 ms from the stored sync.
- **Improvised, not in the skill**: a piece `create` made has no recording, so `fetch` refuses it; the run directory
  was seeded from the build directory and `piece.json`'s revision and canonical refreshed by hand, then `attach`, then
  `fetch`. `checkpoint` needs exactly the bars that changed: a tie's landing bar does not count (bars 12, 15 … refused).
- **Owner**: "lines up well". Asked about repeats: two passages are exact repeats (2–5, 66–69) and verses 2 and 3
  differ only by one note's fretting; the owner kept the score written out. Promoted to the deployed library
  (`sync:library --piece`, backups under `library-sync/2026-11-20T22-15-06-128Z`).

## Run 15 — 2026-12-05 — In the Bleak Midwinter (Chris Brain): a piece drafted from two takes, and its lyrics heard

- **Recordings** YouTube `GLM3ww_Uo6o` (capo 1, the lead) and `phz7mnc46F0` (capo 2, `tuningCents: 100`), Chris
  Brain singing his own arrangement after Bert Jansch, drop D. **Piece** `f8907cb725a76929`. Neither the songbook
  (owner's photos) nor a Guitar Pro transcription of Bert's recording is what he plays, so the notes were drafted
  from the audio.
- **Separation is not optional with a singer.** The first draft ran MuScriptor on the mix and its accuracy fell as
  soon as he sang (the owner noticed first). Redrafted from the Gabox INSTV7N instrumental: the skill's separation
  step applies to every sung recording, not just loud ones.
- **Two independent drafts**: this session's, and a fresh agent's that saw none of it. They agree on 83% of notes;
  each finds 86–88% of the other take's notes against 16% by chance; the agent's was slightly the better. The two
  takes agree bar for bar (0.84 of heard notes against 0.89 verse to verse within one take), so one score, capo 1,
  carries both recordings.
- **Form**: 27 bars written, 61 played: verses as a repeat whose endings 1–2 take the interlude and ending 3 goes to
  the outro. **Sync**: capo 1 87% of 742 written notes against 13%; capo 2 89% against 8%. **Bar 26 split into its
  four beats** on both (he slows into beat 4): one-beat segments named "Beat k of bar 26", because `staleSegmentBars`
  and `verifySync` pair segments with bars only when every name reads "Bar N" — so stale-sync detection stands down
  for these recordings.
- **Lyrics** (new: `lyrics.py hear`, `align.ts lyrics`): Parakeet TDT 0.6B v2 (onnx-asr, Silero VAD, 400 ms
  silences) on the separated voice heard 92 words of take 1, all but five right; three fixes ("out as iron" → "hard as
  iron" ×2, "was fallen" → "had fallen") and a dropped duplicate. Placed through the sync on studio's lyric slots:
  91 of 91 words within 0.21 s of their note (median 0.05 s), 107 syllables in three rows, parsed by studio's lyric
  parser without a diagnostic. The prototype first placed on note onsets and spilled; placing on `lyricEventWalk`'s
  slots (now `lyricSlotsByBarPlayed`) fixed it. Syllables: pyphen alone leaves "ago" and "iron" whole, so the count
  comes from the CMU dictionary.
- **Fixed on the way** (`checkpoint`): a note added to bar 26 renumbered bar 27's ids on reading back, and bar 27's
  arpeggio (which names its notes) read as a change — bars now compare with their own ids by order; a lyric save
  was refused for the syllable types the `.gp` *gains* — gains now pass, as studio's storage check lets them; and a
  title alone could not be saved — `--bars none --settings` now saves an edit outside the bars.
- **Improvised, not in the skill**: the work directory was in the session scratchpad and was wiped twice; runs now
  live in `~/.cache/mnx-lab-runs/<piece>/`. The title is the document's `_x.mnxLab.work.title` (the library refuses
  derived tags), so it goes through `checkpoint`.

## Run 16 — 2026-12-06 — In the Bleak Midwinter: lyrics timed by syllable and phrase start

- **Asked by the owner**: in run 15's lyrics, each phrase's first word was a note late, and "-ter" of "midwinter"
  half a bar early.
- **First words** are Parakeet's: against where the separated voice first passes 10% of the take's loudest
  (10 ms frames), the first word of every phrase is heard late, 19 of 19 across both takes: +0.08 to +0.33 s,
  median +0.26 (take 1) and +0.20 (take 2). Later words sit within +0.06 s (median; IQR −0.05 to +0.14, n=150) of
  the latest voice onset before them. The lag varies too much to subtract. The VAD's segment start matched the
  voice in 18 of 19, but in the 19th (take 2's first phrase) began 0.65 s early, on something before the word, so
  the voice is read instead: the start of the loud run at or before the heard time, at most 0.5 s back, and no
  move when the run reaches that edge.
- **Later syllables** were the tool's: Parakeet times each piece of a word (" m" 13.52, "id" 13.76, "w" 14.00,
  "in" 14.48, "ter" 15.12 s; a fresh voice onset at 15.19), but run 15 kept only the word's start and put its
  later syllables on the next notes. Each syllable now takes the time of the piece holding its first letter and
  goes on its own nearest slot, never onto the next word's.
- **Result** (revision 81): 91 of 91 words placed, the same words; 14 of 61 played bars changed: every phrase start
  one slot earlier, "mid- _ | -win- _ _ _ _ -ter", "i- _ _ -ron", "shep- | _ _ _ -herd", "a- | _ -go". Sync
  unchanged (`verify` 87% against 13%).
- **Open**: take 2 hears "Korazayam" at 49.3 s (only take 1's words are on the piece). Phrase starts are corrected
  but other words keep Parakeet's +0.06 s; at slower tempos that is well under a note.

## Run 17 — 2026-12-07 — In the Bleak Midwinter: bars 26–27 redrawn, and the tool to do it

- **Asked by the owner**: bar 26's timing was still wrong; would the last chord fall on beat 2 or 3 of bar 27?
  The stored lines sat on the heard chords (within ~10 ms); the notation made beat 4 of bar 26 last 1.52 s
  (capo 1) / 1.20 s (capo 2) after beats of 0.51–0.63 s. As an ordinary beat 4, the chord falls on **beat 2** in
  both takes as the ritardando goes on (0.76 / 0.60 s a beat); beat 3 would need him to speed up. Saved as
  revision 91 (bar 26's last chord tied into bar 27's beat 1, the final chord a dotted half on beat 2); syncs
  revisions 92–93, bar 27's line halfway through the held chord (nothing sounds there to place it). Capo 1 89%
  against 13%, capo 2 91% against 8%.
- **Built**: this, and run 15's beat split of bar 26, were each a one-off script in the run directory. Now
  `align.ts segments` lists the stored segments and `align.ts resegment --segments a-b --pieces beats@time,…`
  redraws a run of them: the same beats in all, starts in order inside the span, verified before and after, and
  written only if the score and the sync are as fetched. On the piece, redrawing 62–64 as stored gives the same
  names and verdict; merging bar 26's four beats gives "Bar 26".

## Run 18 — 2026-12-10 — Little Drummer Boy (Tim Van Roy, Doyle Dykes's arrangement): rebuilt from the PDF, a held bar and a tag

- **Recording** YouTube `wdfaJ4ZXYc4`, Tim Van Roy's playthrough, guitar alone, drop D, 160.33 s (YouTube's streams
  160.32–160.45 s). **Piece** `3693f7c39ebc21a5`, a partial Soundslice transcription (65 bars, ~25 empty, key
  C) **replaced** from his PDF: `align.ts pdf` drafted all 63 bars' frets, the rhythm read by eye, `build` then
  `pdf` again: 63 of 63 bars strike the printed frets. Saved by `checkpoint --resize --settings` (revision 3).
  The 2/4 bars are 7, 12, 17, 22, 28, 37, 42, 47, 52, 58 — not 2/2.
- **Check**: key fit +0 (1.00, next 0.72), +3 cents, 801 notes heard against 758 written. No separation.
- **Search**: the free search followed bars 1–51 (80% / 71% against 18% over its rows), then jumped to bar 1 at
  117 s and never came back; the fixed-order search fell behind from bar 49 and stopped at bar 60. The heard notes
  follow the score to the end: bar 52 (a 2/4 bar) held to 73 bpm among bars at 85–93, bars 61–62 at 76 and 53.
  Bars 52–63 were placed on the heard downbeats by hand in a sibling `structure.json`. After the last bar he plays
  a **tag** the PDF does not have (F#4 ×3, ×3, F# A D E, a D chord; fretted at the nut, per the video), added by
  the owner's choice as bars 64–66 with the tempo 97 (revision 5).
- **Sync** (revision 7): 66 segments, 67 cuts (65 snapped), 0.10–160.30 s; `verify` OK, 83% of 744 written notes
  against 22%. Weak: bar 52 (the grace ahead of the chord), 62 (three beats in time, then held), 64 (the tag
  slows).
- **What went wrong**: revision 6 put the last cut at 161.30 s — where the transcription's last notes ended — on
  the 160.33 s file. `verify` said OK; the player, told 160.36 s by YouTube, turned score following off for the
  whole recording ("no score position"). Moved to 160.30 s (revision 7).
- **Fixed on the way** (`align-sync-guards`): `verify` (and `sync`, `resegment`) fails a sync with any time past
  the recording's end less 0.03 s (`past-the-end`), the length read from `audio/mono.wav` or, in a sibling
  directory, `structure.json`'s new `mediaSeconds`; `structure` ends its search there too. Both searches may
  **hold** a bar (1.2–2.1×, at `hold_cost`) without moving the tempo; selftest cases 'one bar held mid-piece'
  and 'bars held near the end' fail without it. Rerun on this recording, the fixed-order search places all 66
  bars with no hand work: `verify` OK, 83% against 22%, the same as the hand sync; the free search now follows
  1–60 and still trades 61–62 for 1–3 (bar 62's hold is not even: three beats in time, then the last held).
  Jansch regression: the same order, 86% / 86% against 11%; cuts within 29 ms for 90%, the most 87 ms at bar 8,
  where the stored sync is 66 ms early on the heard downbeat (bar 7 played at ~183 among 200; now held).
- **Also found** (landed separately, `tab-grace-tuplet-render`): a grace group drawn a column early in a two-voice
  bar, and tab triplet brackets left on the hammer-on slurs under them in the viewer.
- **Improvised, not in the skill**: the first run directory was in the session scratchpad until the skill's
  `~/.cache` rule was read; the tag's rhythm was read from the heard notes and the fingering from video frames.

## Run 19 — 2026-12-10 — Bar lines from the notes, not bar templates: five pieces, old against new

- **Asked by the owner**, after run 18: stop classifying how a bar bends ("holds", "slows") and find the bar
  lines with no assumptions. Run 18's holds were removed. The bar search now only chooses the **order**;
  `align_notes` matches the written notes, in the order played, to the heard onsets one by one, its only
  timing term a cost on how much each step's tempo differs from the running tempo (README, "Bar lines: the
  note alignment"). The free search keeps its order only if the notes fit it better than the score's own.
- **Built on the way, each from a piece that broke it**: a match must share a pitch class (Little Drummer
  Boy's bar 49: matching a wrong note was cheaper than admitting a miss); a running tempo rather than the
  last step (bar 49 again: one misheard bar 48 moved its line 0.6 s); chords spread over up to three onsets
  within 0.3 s, timed at their first own note (Blackwaterside's rolled chords, 0.26 s); and every way a
  match can sit kept apart with its own tempo — keeping one best per cell lost the right reading three
  times (the selftest's unwritten bars and steady performance; With Or Without You's bar 90, 0.41 s late).
- **Selftest**: every case passes with no holds, and a new one — a bar slowing through itself, each beat
  longer than the last, run 18's bar 62 — which the holds could not fit.
- **Five pieces, against each piece's stored sync** (`~/.cache/mnx-lab-runs/bench-*`: the current piece
  and sync fetched, the run's own transcription). Notes heard is `verify`, as the player plays the sync:

  | Piece | Old free | Old fixed | New (free = fixed) | Stored sync |
  |---|---|---|---|---|
  | Jansch (run 1) | follows; 90 / 13% | 90 / 13% | follows; max 66 ms; 90 / 14% | 89 / 13% |
  | Little Drummer Boy (18) | DEPARTS | max 2.2 s; 83 / 22% | follows; 3 over 100 ms; 84 / 22% | 83 / 22% |
  | Imagine | DEPARTS | 77 / 12%, FAILED | follows; 6 over 100 ms; 82 / 12% | 77 / 12% |
  | Blackwaterside (13) | 90 / 19% | 90 / 19% | follows; 4 over 100 ms; 90 / 19% | 90 / 19% |
  | With Or Without You (14) | DEPARTS | 92 / 23% | follows; max 25 ms; 92 / 23% | 92 / 23% |

  Where new and stored disagree, read against the heard notes: Imagine's five with a downbeat to hear are
  all on it in the new sync and 0.12–0.45 s off it in the stored one; Blackwaterside's are a rolled chord
  (stored on its first note, new on its first written one, 110 ms) and bars 50–52, where under half the
  written notes are heard and the stored sync already fails `verify`; the rest have nothing struck on the
  downbeat. Blackwaterside's FAILED is that stretch, in all three.
- **Cost**: slower than the bar search — the free search runs the alignment twice: 50 s (Little Drummer
  Boy) to 170 s (With Or Without You), the fixed order about half. Memory: a few tens of MB.
- **Open**: a last bar with nothing to place its end ends by the tempo; With Or Without You's stored sync
  runs it on to the final chord struck again 5.7 s later. Asked the owner which they want.

## Run 20 — 2026-12-15 — While My Guitar Gently Weeps (Acoustica): a piece from a bought PDF, and the PDF read as drawn

- **Recording** YouTube `CUM_ZzaduZo`, 137 s, Acoustica's fingerstyle classical-guitar cover, solo guitar,
  standard tuning, A minor. The owner bought the arranger's PDF (Payhip, the same seller as Smells Like
  Teen Spirit's); no piece existed. Piece `b45f007b30e13005`.
- **Method**: `pdf` drafted the frets; the rhythm and voices were read from the page at 300 dpi, system by
  system, into `score.tab.txt` (50 bars, `|: 25–32 :|` with two endings; bars 17–21, 34–49 written as
  copies after the draft's columns matched and the rhythm rows were compared). `build` passed first time;
  `pdf` then found one real misreading (bar 26: an E written in both voices, struck once on the page).
- **Found** (before the piece existed, unseparated — guitar alone): 57 of 57 performed bars in the score's
  order, the repeat taken as written; 92% of 453 notes by pitch class against 14% chance; key fit +0
  (0.97, next 0.90), tuning −2 cents. Weak bars: 5–8 (the intro's chords, every written pitch heard, placed
  freely — the middle chord ~⅙ beat late) and 49 (a ritardando, 76 bpm), and **29–30 on both passes**.
- **The page against the player**: bars 29–30 print F3 (4/3) five times, and no sharp in the notation; the
  player — the arranger — plays F#3 every time, 10 of 10 across both passes, in Bm7. Written as played
  (4/4), with the departure in the tab text's header; the page gives no tempo, so 115, the median played.
  After: 94% found, 29–30 no longer weak. The sync: 57 segments, 58 cuts (57 snapped), 5.83–127.48 s;
  `verify` 94% against 4% chance. Owner: "lines up well".
- **Gates**: none fired.
- **Improvised, and fixed** (each a gap):
  1. **The PDF's first two systems drafted wrong** (bars 1–8: a top-string 5 read as `1/5` and `1/0` in
     two columns, `1/05`): the exporter draws a digit, paints a white mask over it and draws the digit the
     page shows in the same place, and pdftotext reports both. `pdf` now reads the words through the
     drawing (`visibleWords`: a glyph covered by a later white fill is hidden; a word keeps its visible
     glyphs). The draft's bars 1–8 now match the eye's reading; You've Got a Friend in Me's draft is
     byte-identical.
  2. **The check flagged every printed tie landing** (30 bars "PDF only"; this exporter prints the tied
     digit again): `compareFrets` now sets one printed copy of each landing aside. After both fixes the
     check reads 48 of 50 bars as the page's — the other two are the F# above, the one deliberate change.
  3. **Finding whether a piece exists** took a hand query of the library API (`/pieces`, whose cursor is
     `after`, and `q` a title prefix). Not fixed: worth a `pieces --query` in `align.ts` if a second run needs it.
- **Lesson**: a bar weak on **every** pass of a repeat, with the same notes missed each time, is the page
  (or the reading), not the transcriber — list the heard notes against the written ones there first.
  Here it found a misprint.

## Run 21 — 2026-12-30 — There She Goes (Ukulele Hunt): the first ukulele piece, and bar lines on the end of a roll

- **Recording** YouTube `feM815nDkeI`, 143 s, "There She Goes (The La's Ukulele Cover)", Al Wood, solo
  high-G ukulele, C. Linked from the arrangement's page, which offers the tab PDF. Piece `091a3eec9636c75e`,
  54 written bars: the pickup, then printed bars 1–53, so **printed bar N is written bar N+1**.
- **Method**: the PDF was read by eye into `score.tab.txt`. A one-off script then took the frets off the
  page (`pdftotext -bbox` against the staff lines of a 200 dpi render) and compared them with the document
  read back from the `.gp`: 54 of 54 bars, 714 struck notes, no differences.
- **Transcription**: MuScriptor medium, unseparated, full speed. Found against chance, fixed order:
  `acoustic_guitar` 85/27, `orchestral_harp` 84/26, `acoustic_guitar` + `clean_electric_guitar` **87/27**
  (used). Asking for voice, bass and drums too gave 87/27, no voice or bass and one drum hit. Key fit +0
  (1.00, next 0.79), tuning −6 cents, left unset.
- **Found**: 64 of 64 performed bars in the score's order; on the `acoustic_guitar` notes the free and fixed
  searches gave the same bar lines (58 s and 27 s). `verify` on those lines: 87% against 14%, 91–133 bpm.
- **Refitted**: the player rolls chords over 80–170 ms. `align.py` takes the first note as the downbeat; the
  eighths around it put the beat at the **end** of the roll. A one-off script fitted the bar lines to all
  the matched eighths (robust least squares, lightly smoothed tempo) and snapped each to a heard chord note
  within 40 ms. Nine lines moved by more than 50 ms (written bars 9, 15 ×2, 18 ×2, 23, 30, 35, 43). Beats
  2–4 more than 80 ms from an even bar, leaving out written bar 53: 1 of 165 after, about 21 before (counted
  by an earlier matcher). Tempo 106–123 bpm, median 113, before the last two bars.
- **Written**: 65 segments, 0.53–134.83 s; written bar 53, where the player slows, is split at beat 4
  (131.60 s) with `resegment`. `verify` on the stored piece: 92% of 778 notes against 12% chance. The owner
  has not yet watched it.
- **Improvised** (each a gap, none fixed):
  1. Rolled chords: the refit above. Its smoothing also pulled the final chord's line 0.26 s early, put
     back by hand to the heard 132.43 s.
  2. `pdf` finds no staves in this file (made by macOS Quartz), and the command only looks for six lines.
  3. Tab text always writes the guitar's octave transposition, and leaving it out makes the `.gp` writer add
     it. The ukulele's staff read an octave high until the part stated a transposition of 0. Chord symbols
     and slides in from nowhere were also added to the document after `buildTabText`.
  4. Nothing measures how even the beats inside a bar are, which is what says whether a bar needs a second
     point.
  5. `sync` cannot be tried in full before the piece exists: it verifies, then needs `piece.json`.
- **Cost time**: the library server was off, and the agent needed the owner's word to start it.
- **Lesson**: the report's median downbeat error of 0 ms is circular, since the lines are placed on those
  notes. When a player rolls chords, compare the bar lines with the eighths around them.

## Comparison — 2026-12-29 — JIT-MPE against MuScriptor as the transcriber

Not a sync run: the owner asked whether [JIT-MPE](https://github.com/Frieve-A/jit-mpe) (MIT, 86k parameters,
causal, at `08bbd5a`) could replace MuScriptor medium here. **It should not; MuScriptor stays.** JIT-MPE is fast
enough to run live, so it became the listener for [the performance follower](../../experiments/performance-follower/README.md).

- **Speed** (GTX 1060 Max-Q / i7-8750H): MuScriptor 3.0–3.1× real time on the GPU, about 0.7× on the CPU;
  JIT-MPE 162–186× and 14–23×. MuScriptor works in 5 s chunks, so it cannot run live.
- **Notes against the written score**, pitch right and within 100 ms, six recordings (runs' pieces: Jansch, Little
  Drummer Boy, Imagine, With Or Without You, Blackwaterside, While My Guitar Gently Weeps):

  | | MuScriptor | JIT-MPE |
  |---|---|---|
  | F1 | .829 | .751 |
  | Found / correct | .852 / .811 | .732 / .781 |
  | F1 within 50 / 150 ms | .790 / .853 | .677 / .781 |
  | Repeated notes / chords / bass, found | .820 / .804 / .874 | .517 / .575 / .568 |

  By piece: .857/.811, .776/.657, .782/.690, .851/.641, .745/.795, .966/.909. Time-shifted controls score .07–.09.
  JIT-MPE's thresholds were chosen for each piece on the other five.
- **The sync search** on each one's notes (`align.py structure`): the right bar order in 6 of 6 pieces with both;
  weak bars 31 against 104, bar lines more than 100 ms off 13 against 33, of 466. JIT-MPE's worst was Little
  Drummer Boy bars 31–34, up to 3.07 s early.
- **Variants and settings**: the team publishes seven designs of 84–96k parameters and no larger one; the main one
  is the best (.738–.751 over three seeds). Listening delay: 160 ms .751, 80 ms .739, 40 ms .703, 20 ms .684.
  Of 24 settings (gain, levelling, pitch range, note rules, slowed audio, averaged seeds) none gained more than
  about a point, which is noise.
- **Caveats**: most reference bar times came from syncs made with MuScriptor's own notes, which favours it. The
  model scored is the published research one, not the browser variant in `@effetune/dsp`.
