# Performance follower

Finds where a player is in a known score from the notes a listener hears, for a future **performance renderer**: a
view of two or three bars that follows the player, stops when they stop and finds them again when they replay a bar.
(The renderer in `src/engine/` is the **editor renderer**.) This is step 1: following alone, tested on library
recordings as fake microphone input. No renderer, microphone or browser. It is separate from
`experiments/performance-listening/` and does not run under that experiment's process.

The follower now lives in [src/follow/](../../src/follow/follower.ts) and drives the play-along page
([docs/play-along.md](../../docs/play-along.md)). What is left here measures it on recordings.

## The owner's design (2026-12-29)

> the follower knows the target bpm and waits for first note to be playes (or perhaps the user is cued to play by intro
> bleeps) - the follower assumes user is following until it builds up evidence to suggest otherwise - I was almost
> thinking the follower migh have "confidence bars" that might stretch/contract e.g if the user is spot on then the
> confidence zone might show bar 1 beat 2->2.5 but if it didn't hear beat 3 and 4 it might stretch to 2.5 -> 4.5. Later
> the user confidently plays bar 2 beats 1 and 2 and confidence zone shrinks. A longer pause (no notes) might indicate
> greater uncertainty (is the user about to restart last bar).

Agreed with it: a pause also **splits** the zone (still here, or restarting this bar or a recent one), the target bpm is
a starting point the follower adapts from, and "the right bar among the nearest seven" is not the measure.

## How it works

[follower.ts](../../src/follow/follower.ts) keeps a probability for every position in the performed score (repeats written out), for a
player who is playing at one of several tempos or is paused. Every 50 ms the playing part moves on, a little of it
stops, starts again or goes back, and what was heard reweights it: a due note heard sharpens it, a due note missed moves
belief towards having stopped, and a rest costs nothing. The **zone** is the smallest set of stretches holding 95%.
`belief(ahead)` moves the zone on by the listener's delay, so it shows now rather than when the note sounded.

## Results (2026-12-30)

Six recordings, a 0.4 s delay, and the listener JIT-MPE ([compared with MuScriptor](../../tools/recording-align/RUNS.md)).
Stops and replays are made by cutting the recording about every 20 s. "View" is a simulated three-bar view that moves
when 70% of the belief has left the current bar.

| Test | Player inside the zone | Zone width, beats | Confidently wrong | Player's bar in view |
|---|---|---|---|---|
| Straight through | 96.2% | 0.90 | 0.6% | 99.8% |
| Target bpm 20% slow / 20% fast | 96.7 / 95.0% | 0.85 / 0.92 | 0.5 / 1.0% | 99.5 / 99.8% |
| Stops of 4 s mid-bar / 4 s at a bar line / 10 s | 94.6 / 95.4 / 96.0% | 0.90 | 0.6 / 0.5 / 0.4% | 99.8 / 99.7 / 99.8% |
| Replay this bar / from the previous bar | 93.6 / 93.6% | 0.90 | 0.6 / 0.5% | 99.4 / 97.5% |
| Replay from three bars back | 93.6% | 0.90 | 0.7% | 92.7% |
| Replay the previous bar with no pause | 94.0% | 0.90 | 2.7% | 97.7% |
| 15% of notes missed, 10% wrong | 96.3% | 1.08 | 0.6% | 99.4% |

"Confidently wrong" is a zone of two beats or less with the player more than a beat outside it. Width is while playing,
away from interruptions.

- **Stops** (136): the follower believes in the stop after about 1.5 s, the zone is about 4 beats wide 2 s in, and the
  view never ran on past the next bar.
- **Replays** (172): found again after 0.5 s (this bar), 0.8 s (previous), 1.3 s (three back), medians, from the first
  replayed note and including the delay. One took more than 10 s.
- **Settings** were chosen on Jansch, Little Drummer Boy and With Or Without You. The three held out did no worse:
  96.0% inside the zone against 94.1%.
- **Changed on 2026-12-30** for the play-along page: a player may go on to the next bar as well as back, and
  is slower to be thought playing again after a stop (`resume` 0.7 to 0.4), which had let belief in a stop
  waver. Against the settings before, stops are noticed 0.1 to 0.3 s sooner and the zone 2 s into one is about a beat
  narrower. The costs are small: the simulated view scrolls wrongly 65 times rather than 56 over all tests,
  and the wrong piece looks right more often (below). Skips to the next bar are not among these tests;
  they were measured with the simulated player only.
- **The better transcriber does not follow better.** MuScriptor's notes give 95.1% inside the zone and 97.1% in view.
- **Cost**: 36 ms per second of audio on the laptop with six runs at once, 83 at worst. Not timed on the tablet.

## An absolute beginner (2026-12-31)

[beginner.ts](beginner.ts): a made-up player at 5 to 50 bpm in a song at 100, with the follower told 100 (the tempo control
forgotten) or 25. Five scores, three runs of each, two minutes at most; a tenth of notes unheard and a stray one every 15 s.
"On the note" is the page's cursor between the note last played and the next, within a third of a beat.

| Steady bpm | 5 | 10 | 15 | 20 | 25 | 30 | 40 | 50 | 60 | 70 | 80 | 100 |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| On the note, told 100 | 15% | 7% | 7% | 7% | 9% | 10% | 12% | 7% | 40% | 97% | 99% | 99% |
| On the note, told 25 | 20% | 9% | 85% | 100% | 100% | 100% | 100% | 76% | | | | |

| Swinging between 5 and 50 (four patterns) | On the note | More than a bar out | Says stopped |
|---|---|---|---|
| Told 100 | 10–19% | 30–63% | 58–84% |
| Told 100, with wrong notes and bars begun again | 13–23% | 33–45% | 60–81% |
| Told 25 | 29–77% | 0–18% | 2–10% |

- **The cause is the range of tempos** (`tempi`, `tempoStep`): 0.70 to 1.42 times the one told. Below it, playing looks like
  stopping. With 1/20 to 20 times (two scores), told 100: 91–100% on the note at a steady 10 to 100 bpm, 54% at 5; 54–87% swinging. What
  that costs on recordings and in stops and replays has not been measured.
- **It can still be sent to the end.** In There She Goes in C, told 100, the cursor sat in the last bar 64–80% of the time.
- Perfect hearing helps little (16% to 21%). On the synth through the real note detector (one score), 98% of notes were heard, and the
  following failed in the same way.

## Known limits

- **It cannot tell that the wrong piece is being played.** Its zone was still narrow 56% of the time (46% before the change above). The zone only
  ranks positions in this score; saying "none of them fit" needs its own measure.
- **Little Drummer Boy bars 31–44**: JIT-MPE hears few of the notes (9 of 72 in bars 31–34), so the follower decides the
  player has stopped and catches up about four bars later. MuScriptor hears more but jumps ahead to similar bars.
- **These are the easy conditions**: finished performances by good players, note times from the recording rather than a
  room microphone, and replays that are exact cuts at full speed. A learner will hesitate, slow down and fumble.
- The player's true position comes from the bar lines of each piece's sync, and is assumed even inside a bar.

## Running it

```bash
python3 experiments/performance-follower/report.py     # every test; about 4 minutes
node experiments/performance-follower/timelines.ts     # draws the zone against the player
npm test -- harness/conformance/performance-follower.test.ts   # behaviour on a made-up tune
```

The scores and heard notes are private: `~/.cache/mnx-lab-runs/follower/<piece>/` holds `score.json` from
`tools/recording-align` and `notes.<listener>.json`. JIT-MPE's were made with onset logit above 0.5, presence above 1
and up to five frames (100 ms) of look-ahead; the scripts are beside them in `jit-mpe-scripts/`.
