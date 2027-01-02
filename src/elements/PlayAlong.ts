/**
 * <mnx-play-along> — a score to play along with, a few bars at a time (docs/play-along.md).
 *
 * The other renderer: the engraved score (`<mnx-document-viewer>`) is for reading and editing,
 * this is for the instrument in your hands. It draws where a `FollowSession` says they are, on a canvas, and
 * lets the music be dragged; who plays and who listens is the session's, and so is every control.
 */
import { LitElement, css, html, nothing, type PropertyValues } from 'lit';
import { customElement, property, query, state } from 'lit/decorators.js';
import type { Beat } from '../follow/contract.ts';
import type { Palette } from '../playalong/painter.ts';
import type { Timeline } from '../playalong/timeline.ts';
import { PlayAlongView } from '../playalong/view.ts';
import type { FollowSession, FollowView } from './followSession.ts';

const COLOURS = ['paper', 'ink', 'soft', 'line', 'beat', 'on', 'gold', 'cursor', 'good', 'warn', 'idle', 'truth', 'finger-0', 'finger-1', 'finger-2', 'finger-3', 'finger-4', 'finger-t'] as const;
const SHOWN = ['colour', 'right', 'tracks', 'boxes', 'lyrics'] as const;
/** A press that moves less than this (pixels) is not a drag. */
const SLOP = 4;

@customElement('mnx-play-along')
export class PlayAlong extends LitElement {
  /** Who plays, and where they are: the host's, which outlives this view of it. */
  @property({ attribute: false }) session: FollowSession | null = null;
  @state() private dragging = false;
  /** A pointer down on the music: where, and, once it has moved, the beat that was under the cursor and the beat dragged to. */
  private drag: { pointer: number; x: number; from: Beat; to: Beat | null } | null = null;
  @query('canvas') private canvas!: HTMLCanvasElement;
  @query('.probe') private probe!: HTMLElement;
  private view: PlayAlongView | null = null;
  /** What the canvas is laid out for. */
  private shown: { timeline: Timeline | null; show: string } | null = null;
  private leave: (() => void) | null = null;
  private readonly sizes = new ResizeObserver(() => this.view?.fit());
  private readonly themes = new MutationObserver(() => this.paint());
  private readonly dark = matchMedia('(prefers-color-scheme: dark)');
  private readonly still = matchMedia('(prefers-reduced-motion: reduce)');

  static styles = css`
    :host {
      --paper: light-dark(#fff, #17181b);
      --ink: light-dark(#151515, #f3f1ec);
      --soft: light-dark(#5a5a5a, #b4b1aa);
      --line: light-dark(#b9b9b9, #5b5d63);
      --beat: light-dark(#e8e8e8, #2f3137);
      --on: light-dark(#fff, #111);
      --gold: light-dark(#f4b93a, #c48d14);
      --cursor: light-dark(#151515, #ffd366);
      --good: light-dark(#3aa35b, #4fbf74);
      --warn: light-dark(#f4b93a, #c48d14);
      --idle: light-dark(#8b8d92, #9a9ca2);
      --truth: light-dark(#d6006c, #ff6fb0);
      --finger-0: light-dark(#4a4a4a, #d0cec8);
      --finger-1: light-dark(#cc1f36, #ff8590);
      --finger-2: light-dark(#1a62c4, #83b6ff);
      --finger-3: light-dark(#00756a, #57d3c4);
      --you: light-dark(#1a62c4, #79b0ff);
      --finger-4: light-dark(#a04e00, #ffb35c);
      --finger-t: light-dark(#7b2cbf, #d0a0ff);
      display: flex;
      flex-direction: column;
      min-height: 0;
      background: var(--paper);
      color: var(--ink);
      font: 500 15px/1.35 Archivo, system-ui, sans-serif;
    }
    [hidden] { display: none !important; }
    .stage { position: relative; flex: 1 1 auto; min-height: 190px; overflow: hidden; }
    canvas { position: absolute; inset: 0; width: 100%; height: 100%; display: block; touch-action: pan-y pinch-zoom; }
    .stage.ready canvas { cursor: grab; }
    .stage.dragging canvas { cursor: grabbing; }
    .count { position: absolute; inset: 0; display: flex; justify-content: center; align-items: flex-end; padding-bottom: 10px; pointer-events: none; }
    .count b {
      min-width: 1.9em; padding: 0.16em 0.3em; border-radius: 16px; background: #f4b93a; color: #151515;
      font-size: clamp(32px, 9vh, 72px); font-weight: 700; line-height: 1; text-align: center; font-variant-numeric: tabular-nums;
    }
    .problem { margin: auto; max-width: 34rem; padding: 24px; }
    .status { margin: 0; }
    .said { position: absolute; top: 8px; left: 50%; transform: translateX(-50%); width: max-content; max-width: calc(100% - 32px); box-sizing: border-box; padding: 6px 14px; border-radius: 16px; background: #f4b93a; color: #151515; font-weight: 600; text-align: center; pointer-events: none; }
    /* Which bar it is stands under the strings already: said only to who cannot see them. */
    .said.plain { width: 1px; height: 1px; padding: 0; overflow: hidden; clip-path: inset(50%); }
    @media (max-height: 480px) { .stage { min-height: 120px; } }
  `;

  connectedCallback() {
    super.connectedCallback();
    this.themes.observe(document.documentElement, { attributes: true, attributeFilter: ['style', 'class', 'data-theme'] });
    this.dark.addEventListener('change', this.paint);
    this.still.addEventListener('change', this.paint);
    // Moved about the page: what was let go of on the way out is taken up again.
    if (this.hasUpdated) { this.sizes.observe(this.canvas); this.join(); }
  }
  disconnectedCallback() {
    this.sizes.disconnect();
    this.themes.disconnect();
    this.dark.removeEventListener('change', this.paint);
    this.still.removeEventListener('change', this.paint);
    if (this.drag?.to != null) this.session?.letGo(null);
    this.drop();
    this.leave?.();
    super.disconnectedCallback();
  }
  protected updated(changed: PropertyValues<this>) {
    if (changed.has('session')) this.join();
  }
  private join() {
    this.leave?.();
    this.leave = null;
    const { session } = this;
    if (!session) return;
    const view = this.view = new PlayAlongView(this.canvas, session.following);
    this.shown = null;
    this.sizes.observe(this.canvas);
    this.paint();
    this.display();
    // Drawn text does not redraw itself when its font arrives.
    void Promise.all(['800 16px Archivo', '500 16px Archivo', '32px Bravura'].map(f => document.fonts.load(f, f.includes('Bravura') ? '\uE4E5' : '0')))
      .then(() => view.draw(), () => {});
    const drawn: FollowView = { frame: dt => view.slide(dt), get moving() { return view.moving; } }, hide = session.show(drawn);
    session.addEventListener('change', this.onChange);
    this.leave = () => { hide(); session.removeEventListener('change', this.onChange); };
    this.requestUpdate();
  }
  private readonly onChange = () => {
    // The score was changed under the hand.
    if (this.drag?.to != null && !this.session?.aiming) this.drop();
    this.display();
    this.requestUpdate();
  };

  private readonly paint = () => {
    if (!this.view) return;
    const colour = Object.fromEntries(COLOURS.map(name => {
      this.probe.style.color = `var(--${name})`;
      return [name, getComputedStyle(this.probe).color];
    })) as Record<(typeof COLOURS)[number], string>;
    const { paper, ink, soft, line, beat, on, gold, cursor, good, warn, idle, truth } = colour;
    const palette: Palette = { paper, ink, soft, line, beat, on, gold, cursor, good, warn, idle, truth,
      finger: { open: colour['finger-0'], 1: colour['finger-1'], 2: colour['finger-2'], 3: colour['finger-3'], 4: colour['finger-4'], T: colour['finger-t'] } };
    this.view.palette = palette;
    this.view.calm = this.still.matches;
    this.view.draw();
  };

  // ── dragging the music ──────────────────────────────────────────────────
  private readonly onDown = (event: PointerEvent) => {
    if (!this.session?.timeline || !this.view || this.session.calibration || this.drag || !event.isPrimary || event.button > 0) return;
    this.canvas.setPointerCapture(event.pointerId);
    this.drag = { pointer: event.pointerId, x: event.clientX, from: 0, to: null };
  };
  private readonly onMove = (event: PointerEvent) => {
    const { drag, view, session } = this;
    if (!drag || !view || !session?.timeline || event.pointerId !== drag.pointer) return;
    const pixels = event.clientX - drag.x;
    if (drag.to === null) {
      if (Math.abs(pixels) < SLOP) return;
      drag.from = session.following.cursor.beat;
      this.dragging = true;
      session.take();
    }
    drag.to = view.dragged(drag.from, pixels);
    view.hold(drag.to, `Start from ${session.aimAt(drag.to)}`);
  };
  /** To the start of the bar it was let go in; cancelled, back to where it was. */
  private readonly onUp = (event: PointerEvent) => {
    const { drag, session } = this;
    if (!drag || event.pointerId !== drag.pointer) return;
    if (drag.to !== null) session?.letGo(event.type === 'pointerup' && session.timeline ? session.barUnder(drag.to).ordinal : null);
    this.drop();
  };
  private drop() {
    this.drag = null;
    this.dragging = false;
    this.view?.release();
  }

  /** Which colour is which finger, on the hand it belongs to; and whether the fingers are the score's own or a guess. */
  private display() {
    const { view, session } = this;
    if (!view || !session) return;
    const { timeline, settings } = session, show = SHOWN.map(key => settings[key]).join();
    if (this.shown?.timeline === timeline && this.shown.show === show) return;
    this.shown = { timeline, show };
    view.source = this.source();
    view.show(timeline, settings);
  }
  /** What the drawn hand says: whose fingers these are. */
  private source(): string[] {
    if (!this.session) return [];
    const { timeline } = this.session, { colour, right, tracks, boxes } = this.session.settings;
    const source = (hand: 'left' | 'right') => {
      const known = timeline?.notes.filter(n => n[hand]) ?? [], guesses = known.filter(n => n.guessed[hand]).length;
      return !known.length ? '' : guesses === known.length ? 'guessed' : guesses ? 'partly guessed' : 'from the score';
    };
    const plucks = right ? source('right') : '', holds = colour || tracks || boxes ? source('left') : '';
    return plucks && plucks === holds ? [`Both hands ${holds}`] : [plucks && `Right hand ${plucks}`, holds && `Left hand ${holds}`].filter((line): line is string => !!line);
  }


  render() {
    const { session } = this, timeline = session?.timeline ?? null, ready = timeline !== null && !session!.calibration;
    const title = timeline ? [`${timeline.title}: tab for ${timeline.bars.length} bars, with a cursor showing the place`, ...timeline.setup.words, ...this.source(),
      ...(session!.settings.colour ? ['Left hand colours: 1 index, red; 2 middle, blue; 3 ring, green; 4 little, orange; T thumb, purple; open strings, grey'] : [])].join('. ') : 'No score';
    return html`
      <span class="probe" hidden></span>
      <div class=${`stage${ready ? ' ready' : ''}${this.dragging ? ' dragging' : ''}`}>
        <canvas role="img" aria-label=${title} @pointerdown=${this.onDown} @pointermove=${this.onMove} @pointerup=${this.onUp} @pointercancel=${this.onUp}></canvas>
        ${session?.counting ? html`<div class="count"><b>${session.counting.beat}</b></div>` : nothing}
        ${session?.settings.mode === 'keep-up' ? html`<p class=${`status said${this.dragging || session.remark ? '' : ' plain'}`}>${session.status}</p>` : nothing}
        ${session?.problem ? html`<p class="problem" role="alert">${session.problem}</p>` : nothing}
      </div>`;
  }
}
declare global { interface HTMLElementTagNameMap { 'mnx-play-along': PlayAlong } }
