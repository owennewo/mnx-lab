/**
 * Where whoever plays is, as every view of it draws it: the cursor, and the notes heard and missed so far.
 * It is handed estimates and a clock, and neither listens, plays nor draws, so a performance goes on
 * whichever view is showing (docs/play-along.md). DOM-free.
 */
import type { Beat, Estimate } from '../follow/contract.ts';
import { CursorMotion } from './motion.ts';
import type { Timeline } from './timeline.ts';

export class Following {
  readonly cursor = new CursorMotion();
  readonly marks = new Map<string, number | 'missed'>();
  /** What to say at a cursor that stands still, and where they truly are, when that is known and wanted. */
  prompt: string | null = null;
  truth: Beat | null = null;
  bpm = 120;
  now = 0;
  /** Counts the fresh starts, which a view cuts to rather than slides to. */
  starts = 0;

  /** Start afresh at a beat: no marks, no doubt. */
  place(beat: Beat) {
    this.cursor.reset(beat);
    this.marks.clear();
    this.starts++;
  }
  receive(estimate: Estimate) {
    this.cursor.receive(estimate);
    for (const { id, result } of estimate.notes) this.marks.set(id, result === 'heard' ? this.now : 'missed');
  }
  /** Something is still easing into place, so another frame is worth drawing. */
  get moving() {
    const c = this.cursor;
    return c.alpha < 0.99 || c.leaving !== null || (c.stopped > 0.01 && c.stoppedFor < 1.6 && !c.waiting);
  }
  frame(timeline: Pick<Timeline, 'end' | 'notes'>, now: number, dt: number) {
    this.now = now;
    const { cursor } = this, before = cursor.beat;
    cursor.frame(now, dt);
    cursor.beat = Math.min(timeline.end, Math.max(0, cursor.beat));
    // Gone back: clear what lies ahead, so it can be played again.
    if (this.marks.size && (cursor.jumped || cursor.beat < before - 1e-4))
      for (const n of timeline.notes) {
        const mark = this.marks.get(n.id);
        if (n.beat > cursor.beat + 0.15 && mark !== undefined && !(typeof mark === 'number' && now - mark < 0.3)) this.marks.delete(n.id);
      }
  }
}
