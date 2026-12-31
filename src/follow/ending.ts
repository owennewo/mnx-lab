/** Whether the piece is over: played to its end, and quiet since (docs/play-along.md). Pure. */
import type { Beat, Estimate } from './contract.ts';

/** Seconds of quiet after the last bar: enough to let it ring, or to go back to the top. */
const QUIET = 5;
/** How likely the end must be. Short of the last notes it is less than this. */
const LIKELY = 0.55;

export class Ending {
  /** Since when they have been at the end with nothing heard, in the estimates' own time; null when they are not. */
  private since: number | null = null;
  constructor(private readonly end: Beat) {}
  /** Told each estimate, and how many notes it was made from. True once it is over. */
  over({ audioTime, phase, places }: Estimate, heard: number): boolean {
    const best = places[0];
    if (heard || phase === 'waiting' || !best || best.beat < this.end - 0.05 || best.probability < LIKELY) { this.since = null; return false; }
    this.since ??= audioTime;
    return audioTime - this.since >= QUIET;
  }
}
