/**
 * The play-along canvas: a timeline, a layout, the cursor and the painter, one frame at a time
 * (docs/play-along.md). It is handed estimates and a clock; it neither listens nor plays.
 */
import type { Beat, Estimate } from '../follow/contract.ts';
import { Layout } from './layout.ts';
import { CursorMotion } from './motion.ts';
import { Painter, type Palette, type Show } from './painter.ts';
import type { Timeline } from './timeline.ts';

/** A camera move bigger than this in one frame is slid to rather than jumped. */
const SLIDE = 30;

export class PlayAlongView {
  readonly cursor = new CursorMotion();
  palette: Palette | null = null;
  calm = false;
  prompt: string | null = null;
  truth: Beat | null = null;
  bpm = 120;
  /** Said under the hand before the first bar. */
  source: readonly string[] = [];
  private readonly painter: Painter;
  private readonly marks = new Map<string, number | 'missed'>();
  private layout: Layout | null = null;
  private timeline: Timeline | null = null;
  private options: Show = { colour: true, right: true, tracks: true, boxes: true };
  private now = 0;
  private goal: number | null = null;
  /** How far the camera still has to slide after a jump, and how fast it is going. */
  private offset = 0;
  private drift = 0;
  /** The place under a hand that is dragging the music, shown instead of the cursor's; null when nobody is. */
  private held: { cursor: CursorMotion; prompt: string } | null = null;

  constructor(private readonly canvas: HTMLCanvasElement) { this.painter = new Painter(canvas); }

  show(timeline: Timeline | null, options: Show) {
    if (timeline !== this.timeline) { this.timeline = timeline; this.place(0); }
    this.options = options;
    this.fit();
  }
  /** Lay out for the canvas's size on the page now. */
  fit() {
    const { clientWidth: width, clientHeight: height } = this.canvas;
    if (!this.timeline || !width || !height) { this.layout = null; return; }
    const density = Math.min(2, window.devicePixelRatio || 1);
    this.canvas.width = Math.round(width * density);
    this.canvas.height = Math.round(height * density);
    this.layout = new Layout(this.timeline, width, height, this.options.boxes);
    this.offset = this.drift = 0;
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
  /** Where the cursor would be with the music dragged this far across from a beat. */
  dragged(from: Beat, pixels: number): Beat {
    const { layout, timeline } = this;
    return layout && timeline ? Math.min(timeline.end, Math.max(0, from - layout.beats(pixels))) : from;
  }
  /** Show a place under a dragging hand. Nothing else learns of it: the cursor goes on from its estimates, unseen. */
  hold(beat: Beat, prompt: string) {
    this.held ??= { cursor: new CursorMotion(), prompt };
    this.held.cursor.beat = beat;
    this.held.cursor.stoppedFor = 2; // the prompt shows at once
    this.held.prompt = prompt;
    this.draw();
  }
  /** Let go: the camera slides from there to the cursor. */
  release() {
    const { held, layout } = this;
    if (!held) return;
    this.held = null;
    if (layout) {
      this.goal = layout.camera(this.cursor.beat);
      this.offset = this.calm ? 0 : layout.camera(held.cursor.beat) - this.goal;
      this.drift = 0;
    }
    this.draw();
  }
  receive(estimate: Estimate) {
    this.cursor.receive(estimate);
    for (const { id, result } of estimate.notes) this.marks.set(id, result === 'heard' ? this.now : 'missed');
  }
  /** Something is still easing into place, so another frame is worth drawing. */
  get moving() {
    const c = this.cursor;
    return c.alpha < 0.99 || c.leaving !== null || this.offset !== 0 || (c.stopped > 0.01 && c.stoppedFor < 1.6 && !c.waiting);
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
    this.slide(dt);
  }
  /** Bring the camera to the cursor, and draw: a frame in which the cursor itself stands still. */
  slide(dt: number) {
    if (!this.layout) return;
    const goal = this.layout.camera(this.cursor.beat), stiffness = 9;
    if (this.goal !== null && Math.abs(goal - this.goal) > SLIDE) this.offset += this.goal - goal;
    if (this.calm) this.offset = 0;
    this.drift += (-stiffness * stiffness * this.offset - 2 * stiffness * this.drift) * dt;
    this.offset += this.drift * dt;
    if (Math.abs(this.offset) < 0.05 && Math.abs(this.drift) < 1) this.offset = this.drift = 0;
    this.goal = goal;
    this.draw();
  }
  draw() {
    if (!this.layout || !this.palette) return;
    const { cursor, prompt } = this.held ?? this;
    this.painter.paint(this.layout, {
      cursor, marks: this.marks, now: this.now, palette: this.palette, calm: this.calm, prompt, truth: this.truth, bpm: this.bpm, source: this.source, show: this.options,
      camera: this.layout.camera(cursor.beat) + (this.held ? 0 : this.offset),
    });
  }
}
