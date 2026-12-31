/**
 * Decides which written notes were played, from what was heard and where the follower thinks the
 * player is (docs/play-along.md). Pure.
 *
 * A heard note is matched to a written one of its pitch near where the player was when it
 * sounded. A note is missed only once a later one has been heard: until then the player may
 * simply have stopped before it.
 */
import type { Beat, Estimate, FollowNote, FollowScore, HeardNote, Place } from './contract.ts';

type Result = Estimate['notes'][number];
/** Surer than this of the place before anything is said. */
const SURE = 0.6;
/** Seconds a heard note waits for its place to be found: a jump takes a moment to notice. */
const PATIENCE = 3;
/** Seconds after a later note before one is called missed: chords are rolled, and listeners are not exact. */
const GRACE = 0.15;
/** Beats either side of the player that a heard note is matched within, however slowly they play. */
const NEAREST = 0.2;

export class NoteJudge {
  private readonly notes: readonly FollowNote[];
  private readonly decided = new Set<string>();
  private waiting: HeardNote[] = [];
  private place: Beat | null = null;
  private time = 0;
  /** Where they came in, and the furthest note heard since: only between the two can a note be missed. */
  private entry: Beat = Infinity;
  private reached: Beat = -Infinity;
  private reachedAt = 0;
  constructor(score: Pick<FollowScore, 'notes'>) { this.notes = score.notes; }

  judge(time: number, places: readonly Place[], stopped: number, heard: readonly HeardNote[]): Result[] {
    const elapsed = time - this.time, results: Result[] = [], best = places[0];
    this.time = time;
    this.waiting = this.waiting.filter(n => n.time > time - PATIENCE).concat(heard);
    if (!best || best.probability < SURE || stopped > 0.5) return results;
    const moved = this.place === null ? 0 : best.beat - this.place - best.beatsPerSecond * elapsed;
    this.place = best.beat;
    if (Math.abs(moved) > 0.6) this.arrive(best, moved < 0);
    // Latest first: after a jump, back only as far as the notes go on fitting the new place.
    let misfits = 0;
    const left: HeardNote[] = [];
    for (const n of [...this.waiting].sort((a, b) => b.time - a.time)) {
      const match = misfits < 2 ? this.match(n, best, time) : [];
      if (!match.length) { misfits++; left.push(n); continue; }
      misfits = 0;
      const { beat } = match[0]!;
      this.entry = Math.min(this.entry, beat);
      if (beat > this.reached) { this.reached = beat; this.reachedAt = n.time; }
      for (const m of match) if (!this.decided.has(m.id)) { this.decided.add(m.id); results.push({ id: m.id, result: 'heard', at: n.time }); }
    }
    this.waiting = left;
    if (time - this.reachedAt > GRACE)
      for (const n of this.notes) {
        if (n.beat >= this.reached - 0.02) break;
        if (!n.faint && n.beat >= this.entry - 0.02 && !this.decided.has(n.id)) { this.decided.add(n.id); results.push({ id: n.id, result: 'missed' }); }
      }
    return results;
  }

  /** At another place: what lies ahead of it is still to be played, or to be played again. */
  private arrive(at: Place, back: boolean) {
    this.entry = Infinity;
    this.reached = -Infinity;
    // Played before the jump was noticed, so it is to be decided again too.
    if (back) for (const n of this.notes) if (n.beat > at.beat - PATIENCE * at.beatsPerSecond) this.decided.delete(n.id);
  }

  /** The written notes a heard one can be: the nearest of its pitch, and any unison struck with it. */
  private match(heard: HeardNote, at: Place, time: number): readonly FollowNote[] {
    const age = time - heard.time, beat = at.beat - age * at.beatsPerSecond;
    let near = Math.max(NEAREST, (0.2 + 0.1 * age) * at.beatsPerSecond), best: FollowNote | null = null;
    for (const n of this.notes) {
      if (n.beat > beat + near) break;
      if (n.midi !== heard.midi || Math.abs(n.beat - beat) > near || this.decided.has(n.id)) continue;
      near = Math.abs(n.beat - beat);
      best = n;
    }
    return best ? this.notes.filter(n => n.midi === best.midi && Math.abs(n.beat - best.beat) < 0.02) : [];
  }
}
