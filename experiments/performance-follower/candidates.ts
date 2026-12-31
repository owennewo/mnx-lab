/** The followers compared. */
import type { HeardNote, Start } from '../../src/follow/contract.ts';
import type { FollowerOptions } from '../../src/follow/follower.ts';
import { NoteFollower } from '../../src/follow/noteFollower.ts';
import { ScoreFollower } from '../../src/follow/scoreFollower.ts';
import type { Following } from './players.ts';
import { TempoTracker } from './tempoTracker.ts';

/** From a twentieth of the tempo told to 1.7 times it. */
export const ANY: Partial<FollowerOptions> = { tempi: 25, tempoStep: 0.15, slower: 8.5, startSpread: 1, tempoDrift: 2, trust: 0.7 };
/** The same, told how likely each tempo is by something that listens for nothing else. */
class Tracked extends ScoreFollower {
  private readonly tracker: TempoTracker;
  constructor(start: Start) { super(start, ANY); this.tracker = new TempoTracker(start.score, start.bpm, this.follower.ratios); }
  override hear(until: number, notes: readonly HeardNote[]) {
    const estimate = super.hear(until, notes);
    if (this.tracker.hear(notes)) this.follower.weighTempi(this.tracker.likely, 0.1, 0.6);
    return estimate;
  }
}
export const CANDIDATES: Record<string, (start: Start) => Following> = {
  'today': s => new ScoreFollower(s),
  'any-speed': s => new ScoreFollower(s, ANY),
  'tracked': s => new Tracked(s),
  'note-by-note': s => new NoteFollower(s),
};
