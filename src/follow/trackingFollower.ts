/**
 * The follower the page uses (docs/play-along.md). Pure.
 *
 * `ScoreFollower` keeps a probability for every place and tempo; here it believes in nearly any tempo, whatever it
 * was told, and is steered by `TempoTracker`, which works out how fast they are playing without knowing where.
 */
import type { Estimate, HeardNote, Start } from './contract.ts';
import type { FollowerOptions } from './follower.ts';
import { ScoreFollower } from './scoreFollower.ts';
import { TempoTracker } from './tempoTracker.ts';

/** From a twentieth of the tempo told to three times it. */
export const ANY_TEMPO: Partial<FollowerOptions> = { tempi: 29, tempoStep: 0.15, slower: 6.5, startSpread: 1, tempoDrift: 2, trust: 0.7, startSteady: 0.8 };
/** How much each reading of the tempo counts against what the notes and their places say, and its share in the tempo somebody starts again at. */
const STEER = { weight: 0.1, restarts: 0.6 };

export class TrackingFollower extends ScoreFollower {
  private readonly tracker: TempoTracker;
  constructor(start: Start, options: Partial<FollowerOptions> = ANY_TEMPO) {
    super(start, options);
    this.tracker = new TempoTracker(start.score, start.bpm, this.follower.ratios);
  }
  override hear(until: number, notes: readonly HeardNote[]): Estimate {
    const estimate = super.hear(until, notes);
    if (this.tracker.hear(notes)) this.follower.weighTempi(this.tracker.likely, STEER.weight, STEER.restarts);
    return estimate;
  }
}
