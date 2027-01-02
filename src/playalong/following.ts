/**
 * Where whoever plays is, as every view of it draws it: the cursor, and the notes heard and missed so far.
 * It is handed estimates and a clock, and neither listens, plays nor draws, so a performance goes on
 * whichever view is showing (docs/play-along.md). DOM-free.
 */
import type { Beat, Estimate, HeardNote } from '../follow/contract.ts';
import { CursorMotion } from './motion.ts';
import type { TargetBeat } from './targetBeat.ts';
import type { Timeline } from './timeline.ts';

/** Seconds the cursor takes to settle when the beat hands it to the follower, or takes it back; further than this, in beats, it changes place. */
const HANDOVER = 0.15, FAR = 1.5;

export class Following {
  /** Where the follower has them. */
  readonly heard = new CursorMotion();
  /** The same, but by the target beat's measure while that leads. */
  private readonly led = new CursorMotion();
  /** A take's beat (./targetBeat.ts); null when nothing is aimed for, or whoever plays keeps time themselves. */
  target: TargetBeat | null = null;
  private slip = 0;
  private leads = false;
  /** Where they are. */
  get cursor(): CursorMotion { return this.target ? this.led : this.heard; }
  readonly marks = new Map<string, number | 'missed'>();
  /** What to say at a cursor that stands still, and where they truly are, when that is known and wanted. */
  prompt: string | null = null;
  truth: Beat | null = null;
  bpm = 120;
  now = 0;
  /** Counts the fresh starts, which a view cuts to rather than slides to. */
  starts = 0;

  /** Start afresh at a beat: no marks, no doubt. */
  place(beat: Beat, target: TargetBeat | null = null) {
    this.heard.reset(beat);
    this.led.reset(beat);
    this.target = target;
    this.slip = 0;
    this.leads = false;
    this.marks.clear();
    this.starts++;
  }
  receive(estimate: Estimate, heard: readonly HeardNote[] = [], plucks?: readonly number[]) {
    this.heard.receive(estimate);
    this.target?.hear(estimate, heard, plucks);
    for (const { id, result } of estimate.notes) this.marks.set(id, result === 'heard' ? this.now : 'missed');
  }
  /** Something is still easing into place, so another frame is worth drawing. */
  get moving() {
    const c = this.cursor;
    return this.slip !== 0 || c.alpha < 0.99 || c.leaving !== null || (c.stopped > 0.01 && c.stoppedFor < 1.6 && !c.waiting);
  }
  frame(timeline: Pick<Timeline, 'end' | 'notes'>, now: number, dt: number) {
    this.now = now;
    const { cursor, heard } = this, before = cursor.beat;
    heard.frame(now, dt);
    heard.beat = Math.min(timeline.end, Math.max(0, heard.beat));
    if (this.target) this.lead(this.target, now, dt);
    // Gone back: clear what lies ahead, so it can be played again.
    if (this.marks.size && (cursor.jumped || cursor.beat < before - 1e-4))
      for (const n of timeline.notes) {
        const mark = this.marks.get(n.id);
        if (n.beat > cursor.beat + 0.15 && mark !== undefined && !(typeof mark === 'number' && now - mark < 0.3)) this.marks.delete(n.id);
      }
  }
  /** The cursor as the beat has it while it leads, and as the follower has it while it does not; between the two it glides, or fades across if it is far. */
  private lead(target: TargetBeat, now: number, dt: number) {
    target.frame(now, dt);
    const { led, heard } = this, { you } = target.picture, leads = you !== null, want = you ?? heard.beat;
    led.jumped = !leads && !this.leads && heard.jumped;
    if (led.jumped) { led.leaving = heard.leaving && { ...heard.leaving }; led.alpha = 0; this.slip = 0; }
    else if (leads !== this.leads || Math.abs(want + this.slip - led.beat) > FAR) {
      this.slip = led.beat - want;
      if (Math.abs(this.slip) > FAR) { led.leaving = { beat: led.beat, alpha: led.alpha }; led.alpha = 0; led.jumped = true; this.slip = 0; }
    }
    this.leads = leads;
    this.slip *= Math.exp(-dt / HANDOVER);
    if (Math.abs(this.slip) < 1e-3) this.slip = 0;
    led.beat = want + this.slip;
    led.speed = heard.speed;
    led.alpha += (1 - led.alpha) * (1 - Math.exp(-dt / 0.09));
    if (led.leaving && (led.leaving.alpha *= Math.exp(-dt / 0.12)) < 0.02) led.leaving = null;
    led.waiting = heard.waiting;
    led.back = heard.back; led.ahead = heard.ahead;
    led.doubt = leads ? 0 : heard.doubt;
    led.stopped = leads ? 0 : heard.stopped;
    led.stoppedFor = leads ? 0 : heard.stoppedFor;
    led.ghosts = leads ? [] : heard.ghosts;
  }
}
