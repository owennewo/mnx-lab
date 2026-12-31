/** The followers compared. */
import type { Start } from '../../src/follow/contract.ts';
import type { FollowerOptions } from '../../src/follow/follower.ts';
import { NoteFollower } from '../../src/follow/noteFollower.ts';
import { ScoreFollower } from '../../src/follow/scoreFollower.ts';
import type { Following } from './players.ts';

/** From a twentieth of the tempo told to 1.7 times it. */
export const ANY: Partial<FollowerOptions> = { tempi: 25, tempoStep: 0.15, slower: 8.5, startSpread: 1, tempoDrift: 2, trust: 0.7 };
export const CANDIDATES: Record<string, (start: Start) => Following> = {
  'today': s => new ScoreFollower(s),
  'any-speed': s => new ScoreFollower(s, ANY),
  'tracked': s => new ScoreFollower(s, ANY, { weight: 0.1, restarts: 0.6 }),
  'note-by-note': s => new NoteFollower(s),
};
