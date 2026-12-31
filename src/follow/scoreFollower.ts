/** The model behind the contract: told a `Start` once, and after that only what was heard. Pure. The page uses it steered (./trackingFollower.ts). */
import type { Estimate, HeardNote, Start } from './contract.ts';
import { Follower, type FollowerOptions } from './follower.ts';
import { NoteJudge } from './noteJudge.ts';

export class ScoreFollower {
  protected readonly follower: Follower;
  private readonly judge: NoteJudge;
  constructor({ score, from, bpm }: Start, options?: Partial<FollowerOptions>) {
    // A unison on two strings is one sound.
    const notes = [...new Map(score.notes.map(n => [`${n.beat.toFixed(3)}/${n.midi}`, n])).values()];
    this.follower = new Follower({ notes, bars: [...score.bars.map(b => b.from), score.end], tempo: score.tempo }, bpm, options, from);
    this.judge = new NoteJudge(score);
  }
  /** Everything heard since the last call, up to `until` (seconds on the caller's clock). */
  hear(until: number, notes: readonly HeardNote[]): Estimate {
    const { follower } = this;
    follower.advance(until, notes);
    const places = follower.places(), stopped = follower.stopped;
    return {
      audioTime: follower.time, phase: follower.started ? 'following' : 'waiting', stopped, places,
      notes: follower.started ? this.judge.judge(follower.time, places, stopped, notes) : [],
    };
  }
}
