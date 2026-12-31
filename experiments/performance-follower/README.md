# Performance follower

Finds where a player is in a known score from the notes a listener hears, for a future **performance renderer**: a
view of two or three bars that follows the player, stops when they stop and finds them again when they replay a bar.
(The renderer in `src/engine/` is the **editor renderer**.) This is step 1: following alone, tested on library
recordings as fake microphone input. No renderer, microphone or browser. It is separate from
`experiments/performance-listening/` and does not run under that experiment's process.

The follower lives in [src/follow/](../../src/follow/follower.ts) and drove the play-along page until 2026-12-31, when
[a wider one took its place](#four-followers-compared-2026-12-31)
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

## Four followers compared (2026-12-31)

The owner found the follower above lost absolute beginners, and asked for three alternatives, compared "at a range of playing
abilities", and whether "independently tracking bpm might help the follower". [compare.ts](compare.ts) runs them over made-up
players ([players.ts](players.ts)) with the page's own cursor.

- **Timed** (`today`): the one above. It believes in 0.70 to 1.42 times the tempo it was told, and takes anything slower for stopping.
- **Any speed**: the same with 0.05 to 1.7 times.
- **Tracked**: any speed, steered by a tempo measured without knowing the place, from how far apart in the score each pair of pitches heard is ([tempoTracker.ts](tempoTracker.ts)).
- **Note by note** ([noteFollower.ts](noteFollower.ts)): believes in which note was played last, and moves only when one is heard. The cursor runs on at the speed measured and waits before the next note.

Share of the time the cursor is between the note last played and the next, give or take a third of a beat. Settings were chosen on
three other scores; these are four held out (one the owner's own), three takes each, at most two minutes.

| Player, in a song at 100 bpm | Timed | Any speed | Tracked | Note by note | Note by note, told 50 | Timed, told 50 |
|---|---|---|---|---|---|---|
| Absolute beginner, 5–50 | 9% | 68% | 64% | **76%** | 77% | 33% |
| Beginner, 25–60 | 12% | 78% | 75% | **82%** | 84% | 54% |
| Improver, 50–85 | 37% | 74% | 70% | 76% | 76% | 71% |
| Intermediate, 85–105 | 82% | 82% | 81% | 84% | 84% | 40% |
| Fluent, 97–103 | 99% | 99% | 99% | 99% | 99% | 17% |
| Showing off, 130–170 | 86% | 86% | 85% | 89% | 88% | 6% |

All but the fluent get notes wrong and go back over bars, and the middle ones stop or get stuck too.

- **On these, note by note comes out on top**, and hardly cares what tempo it was told. **On recordings it comes last** (below), so the page used it for a few hours only.
- **Note by note's weak spots**: 2 bad jumps a minute with somebody far over the tempo (0.2 for the others), and more than a bar out 10% of the time with an absolute beginner.
- **Going to another bar without stopping** ([jumps.ts](jumps.ts), 120 jumps each way over four passages): on a bar, note by note lost none and timed 8; back one or two, neither lost any, but note by note could take 3 to 8 s where timed took 1 to 3.
- **With a poor microphone** (a quarter of notes unheard, a stray every four seconds; two of the scores) the three new ones are level: 59, 61 and 63% (in the order above) for the absolute beginner, 98 to 99% for the fluent.
- **Playing tempo** ([playingTempo.ts](../../src/follow/playingTempo.ts)), from the notes note by note marks as heard: the mean is 1 to 6% out for all but the absolute beginner, whose is 23% out, partly because a long hunt for a note cannot be told from a stop. The slowest tenth is 2 to 18% out (36%), the fastest 2 to 15% (19%).

### On the six recordings

[recordings.ts](recordings.ts), with JIT-MPE's notes, by the page's cursor: share of the time within a beat of the player, and bad jumps a minute. The page's own column was run last, at the
commit that put it there; the others are from the run that chose it, and came out within about 2 points when repeated.

| | Timed | Any speed | Tracked, to 1.7 times | Tracked, on the page | Note by note |
|---|---|---|---|---|---|
| Straight through | **97.5%** · 0.0 | 96.0% · 0.4 | 96.8% · 0.3 | 96.8% · 0.3 | 77.1% · 6.7 |
| Told half the speed | 19.7% · 5.5 | 83.1% · 0.7 | 88.0% · 0.3 | **96.6%** · 0.1 | 76.9% · 6.4 |
| Told twice | 6.9% · 4.9 | 95.0% · 0.4 | **96.4%** · 0.5 | 95.8% · 0.6 | 76.3% · 7.2 |
| Told four times | 3.7% · 19.2 | 91.7% · 0.5 | **93.9%** · 0.6 | 93.6% · 0.8 | 75.5% · 8.0 |
| Stops of 4 s | **87.8%** · 0.2 | 83.0% · 0.8 | 85.5% · 0.4 | 85.5% · 0.5 | 72.2% · 5.7 |
| Replay this bar | **90.8%** · 0.4 | 89.7% · 0.7 | 90.5% · 0.6 | 90.5% · 0.6 | 73.0% · 6.3 |
| Replay from previous bar | **90.5%** · 0.3 | 88.5% · 0.8 | 89.8% · 0.6 | 89.8% · 0.6 | 73.3% · 7.0 |
| Replay from 3 bars back | **88.9%** · 0.4 | 86.3% · 0.7 | 87.6% · 0.5 | 87.6% · 0.6 | 65.3% · 6.5 |
| 15% missed, 10% wrong | **95.7%** · 0.1 | 92.5% · 0.6 | 94.3% · 0.4 | 94.4% · 0.4 | 67.7% · 9.9 |

- **Tracked is what the page uses.** It gives up 0.3 to 2.3 points to the timed one where the tempo told is right, and holds where it is wrong and the timed one is lost.
- **The independent tempo helps here** (0.8 to 4.9 points over any speed) though it did not on made-up players, whose notes are heard far more cleanly.
- **It then got three times the tempo told, from 1.7**: on two scores of the made-up players, told 50, showing off went from 17% to 89% and nothing else moved by more than a point. On the recordings it is what took half the speed from 88.0% to 96.6%.
- **And it sets off believing mostly in the tempo set** (`startSteady` 0.8). Without that, the cursor of somebody exactly on the tempo was up to 0.41 of a beat behind
  in the first bars; with it 0.12, as with the timed one. Whole takes of the made-up players moved by a point at most.
- **What this does not test**: a real beginner. The recordings are fluent; the beginners are made up.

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
