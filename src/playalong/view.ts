/**
 * The play-along canvas: a timeline, a layout, the camera and the painter, one frame at a time
 * (docs/play-along.md). Where the cursor is, and what was heard, is a `Following` it is handed.
 */
import type { Beat } from '../follow/contract.ts';
import type { Following } from './following.ts';
import { Layout } from './layout.ts';
import { CursorMotion } from './motion.ts';
import { Painter, type Palette, type Show } from './painter.ts';
import type { Timeline } from './timeline.ts';

/** A camera move bigger than this in one frame is slid to rather than jumped. */
const SLIDE = 30;

export class PlayAlongView {
  palette: Palette | null = null;
  calm = false;
  /** Said under the hand before the first bar. */
  source: readonly string[] = [];
  private readonly painter: Painter;
  private layout: Layout | null = null;
  private timeline: Timeline | null = null;
  private options: Show = { colour: true, right: true, tracks: true, boxes: true, lyrics: true };
  /** Which of its fresh starts is drawn. */
  private started = 0;
  private goal: number | null = null;
  /** How far the camera still has to slide after a jump, and how fast it is going. */
  private offset = 0;
  private drift = 0;
  /** The place under a hand that is dragging the music, shown instead of the cursor's; null when nobody is. */
  private held: { cursor: CursorMotion; prompt: string } | null = null;

  constructor(private readonly canvas: HTMLCanvasElement, private readonly following: Following) { this.painter = new Painter(canvas); }

  show(timeline: Timeline | null, options: Show) {
    this.timeline = timeline;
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
    this.layout = new Layout(this.timeline, width, height, this.options.boxes, this.options.lyrics);
    this.offset = this.drift = 0;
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
      this.goal = layout.camera(this.following.cursor.beat);
      this.offset = this.calm ? 0 : layout.camera(held.cursor.beat) - this.goal;
      this.drift = 0;
    }
    this.draw();
  }
  /** The camera is still on its way. */
  get moving() { return this.offset !== 0; }

  /** Bring the camera to the cursor, and draw. */
  slide(dt: number) {
    if (!this.layout) return;
    this.cut();
    const goal = this.layout.camera(this.following.cursor.beat), stiffness = 9;
    if (this.goal !== null && Math.abs(goal - this.goal) > SLIDE) this.offset += this.goal - goal;
    if (this.calm) this.offset = 0;
    this.drift += (-stiffness * stiffness * this.offset - 2 * stiffness * this.drift) * dt;
    this.offset += this.drift * dt;
    if (Math.abs(this.offset) < 0.05 && Math.abs(this.drift) < 1) this.offset = this.drift = 0;
    this.goal = goal;
    this.draw();
  }
  /** A fresh start is shown where it is: nothing slides to it. */
  private cut() {
    if (this.started === this.following.starts) return;
    this.started = this.following.starts;
    this.goal = null;
  }
  draw() {
    if (!this.layout || !this.palette) return;
    this.cut();
    const { following } = this, { cursor, prompt } = this.held ?? following;
    this.painter.paint(this.layout, {
      cursor, target: this.held ? null : following.target?.picture ?? null, marks: following.marks, now: following.now, palette: this.palette, calm: this.calm, prompt, truth: following.truth, bpm: following.bpm, source: this.source, show: this.options,
      camera: this.layout.camera(cursor.beat) + (this.held ? 0 : this.offset),
    });
  }
}
