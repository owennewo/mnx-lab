/** The followers compared. */
import type { Start } from '../../src/follow/contract.ts';
import type { FollowerOptions } from '../../src/follow/follower.ts';
import { NoteFollower } from './noteFollower.ts';
import { ScoreFollower } from '../../src/follow/scoreFollower.ts';
import type { Following } from './players.ts';
import { ANY_TEMPO, TrackingFollower } from '../../src/follow/trackingFollower.ts';

/** As first compared: up to 1.7 times the tempo told. */
const NARROWER: Partial<FollowerOptions> = { ...ANY_TEMPO, tempi: 25, slower: 8.5 };
export const CANDIDATES: Record<string, (start: Start) => Following> = {
  'today': s => new ScoreFollower(s),
  'any-speed': s => new ScoreFollower(s, NARROWER),
  'tracked': s => new TrackingFollower(s, NARROWER),
  'tracked-3x': s => new TrackingFollower(s),
  'note-by-note': s => new NoteFollower(s),
};
