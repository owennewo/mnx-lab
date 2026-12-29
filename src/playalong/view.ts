/**
 * The play-along canvas: a timeline, a layout, the cursor and the painter, one frame at a time
 * (docs/play-along.md). It is handed estimates and a clock; it neither listens nor plays.
 */
import type { Beat, Estimate } from '../follow/contract.ts';
import { RowsLayout, StripLayout, type Layout } from './layout.ts';
import { CursorMotion } from './motion.ts';
import { Painter, type Hands, type Palette } from './painter.ts';
import type { Timeline } from './timeline.ts';

/** `rows`: still bars and a moving cursor. `strip`: a still cursor and moving bars. */
export type LayoutMode = 'rows' | 'strip';
/** A camera move bigger than this in one frame is slid to rather than jumped. */
const SLIDE = 30;

export class PlayAlongView {
  readonly cursor = new CursorMotion();
  palette: Palette | null = null;
  calm = false;
  prompt: string | null = null;
  truth: Beat | null = null;
  hands: Hands = { left: true, right: true };
  private readonly painter: Painter;
  private readonly marks = new Map<string, number | 'missed'>();
  private layout: Layout | null = null;
  private timeline: Timeline | null = null;
  private mode: LayoutMode = 'rows';
  private now = 0;
  private goal: readonly [number, number] | null = null;
  private readonly offset: [number, number] = [0, 0];
  private readonly drift: [number, number] = [0, 0];

  constructor(private readonly canvas: HTMLCanvasElement) { this.painter = new Painter(canvas); }

  show(timeline: Timeline | null, mode: LayoutMode) {
    if (timeline !== this.timeline) { this.timeline = timeline; this.place(0); }
    this.mode = mode;
    this.fit();
  }
  /** Lay out for the canvas's size on the page now. */
  fit() {
    const { clientWidth: width, clientHeight: height } = this.canvas;
    if (!this.timeline || !width || !height) { this.layout = null; return; }
    const density = Math.min(2, window.devicePixelRatio || 1);
    this.canvas.width = Math.round(width * density);
    this.canvas.height = Math.round(height * density);
    this.layout = new (this.mode === 'rows' ? RowsLayout : StripLayout)(this.timeline, width, height);
    this.offset.fill(0);
    this.drift.fill(0);
    this.goal = null;
    this.draw();
  }
  /** Start afresh at a beat: no marks, no doubt. */
  place(beat: Beat) {
    this.cursor.reset(beat);
    this.marks.clear();
    this.goal = null;
    this.draw();
  }
  receive(estimate: Estimate) {
    this.cursor.receive(estimate);
    for (const { id, result } of estimate.notes) this.marks.set(id, result === 'heard' ? this.now : 'missed');
  }
  /** Something is still easing into place, so another frame is worth drawing. */
  get moving() {
    const c = this.cursor;
    return c.alpha < 0.99 || c.leaving !== null || this.offset.some(o => o !== 0) || (c.stopped > 0.01 && c.stoppedFor < 1.6 && !c.waiting);
  }

  frame(now: number, dt: number) {
    this.now = now;
    const { cursor, layout, timeline } = this;
    const before = cursor.beat;
    cursor.frame(now, dt);
    if (!layout || !timeline) return;
    cursor.beat = Math.min(timeline.end, Math.max(0, cursor.beat));
    // Gone back: clear what lies ahead, so it can be played again.
    if (this.marks.size && (cursor.jumped || cursor.beat < before - 1e-4))
      for (const n of timeline.notes) {
        const mark = this.marks.get(n.id);
        if (n.beat > cursor.beat + 0.15 && mark !== undefined && !(typeof mark === 'number' && now - mark < 0.3)) this.marks.delete(n.id);
      }
    const goal = layout.camera(cursor.beat), stiffness = 9;
    for (const i of [0, 1] as const) {
      if (this.goal && Math.abs(goal[i] - this.goal[i]) > SLIDE) this.offset[i] += this.goal[i] - goal[i];
      if (this.calm) this.offset[i] = 0;
      this.drift[i] += (-stiffness * stiffness * this.offset[i] - 2 * stiffness * this.drift[i]) * dt;
      this.offset[i] += this.drift[i] * dt;
      if (Math.abs(this.offset[i]) < 0.05 && Math.abs(this.drift[i]) < 1) this.offset[i] = this.drift[i] = 0;
    }
    this.goal = goal;
    this.draw();
  }
  draw() {
    if (!this.layout || !this.palette) return;
    const camera = this.layout.camera(this.cursor.beat);
    this.painter.paint(this.layout, {
      cursor: this.cursor, marks: this.marks, now: this.now, palette: this.palette, calm: this.calm, prompt: this.prompt, truth: this.truth, hands: this.hands,
      camera: [camera[0] + this.offset[0], camera[1] + this.offset[1]],
    });
  }
}
