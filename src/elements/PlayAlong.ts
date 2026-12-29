/**
 * <mnx-play-along> — a score to play along with, a few bars at a time (docs/play-along.md).
 *
 * The other renderer: the engraved score (`<mnx-document-viewer>`) is for reading and editing,
 * this is for the instrument in your hands. Two ways to drive it so far:
 *
 *   - **Keep up** (src/playalong/keepUp.ts): the synth plays at your tempo and you follow it.
 *   - **Simulated player** (src/playalong/simulation.ts): someone else plays, badly, and a
 *     stand-in follower chases them — to judge how doubt, stops and jumps feel on screen.
 *
 * Either way the canvas is given estimates and nothing else. There is no scrubbing: with a
 * listener, a place dragged to would be something it was told rather than something it heard.
 */
import { LitElement, css, html, nothing, type PropertyValues } from 'lit';
import { customElement, property, query, state } from 'lit/decorators.js';
import { compilePerformance } from '../audio/performance.ts';
import { NativeHostPort } from '../audio/native/hostPort.ts';
import { Plucker } from '../audio/native/pluck.ts';
import type { Performance } from '../audio/performanceTypes.ts';
import type { MnxStructure } from '../model/mnx.ts';
import { barAt } from '../follow/contract.ts';
import { KeepUp, tempoRange } from '../playalong/keepUp.ts';
import { clamp } from '../playalong/layout.ts';
import type { Palette } from '../playalong/painter.ts';
import { Rehearsal, type PlayerAction } from '../playalong/simulation.ts';
import { makeTimeline, type Timeline } from '../playalong/timeline.ts';
import { PlayAlongView, type LayoutMode } from '../playalong/view.ts';
import { keyIsOurs } from './keyScope.ts';
import { screenWakeLock } from './screenWakeLock.ts';

export type PlayAlongMode = 'keep-up' | 'simulated';
export interface PlayAlongSettings {
  mode: PlayAlongMode;
  layout: LayoutMode;
  /** The synth's notes, or the simulated player's. */
  sound: boolean;
  /** A click on every beat (the count-in always clicks). */
  click: boolean;
  /** Show where the simulated player truly is. */
  truth: boolean;
  /** Show which finger holds each note, and which plucks it: the score's own, or a guess. */
  left: boolean;
  right: boolean;
}
export const DEFAULT_PLAY_ALONG: Readonly<PlayAlongSettings> = Object.freeze({ mode: 'keep-up', layout: 'rows', sound: true, click: false, truth: false, left: true, right: true });

const COLOURS = ['paper', 'ink', 'soft', 'line', 'beat', 'on', 'gold', 'cursor', 'truth', 'hand-p', 'hand-i', 'hand-m', 'hand-a', 'hand-c'] as const;
const ACTIONS: readonly (readonly [PlayerAction, string])[] = [['faster', 'Speed up'], ['slower', 'Slow down'], ['hesitate', 'Hesitate'], ['wrong', 'Wrong notes']];
const TEMPO_STEP = 4;
/** Seconds the last frames of a fade are drawn for after everything has stopped. */
const LINGER = 2;

const PREVIOUS = html`<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true" fill="currentColor"><path d="M5 5h2.6v14H5zM19 5.4v13.2L9.4 12z"></path></svg>`;
const NEXT = html`<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true" fill="currentColor"><path d="M16.4 5H19v14h-2.6zM5 5.4v13.2l9.6-6.6z"></path></svg>`;

@customElement('mnx-play-along')
export class PlayAlong extends LitElement {
  @property({ attribute: false }) document: MnxStructure | null = null;
  @property({ attribute: false }) settings: PlayAlongSettings = { ...DEFAULT_PLAY_ALONG };
  @state() private bpm = 0;
  @state() private problem = '';
  @state() private playing = false;
  @state() private loading = false;
  @state() private counting: { beat: number; of: number } | null = null;
  @state() private status = '';
  @state() private halted = false;
  @state() private auto = true;
  @query('canvas') private canvas!: HTMLCanvasElement;
  @query('.probe') private probe!: HTMLElement;

  private view: PlayAlongView | null = null;
  private timeline: Timeline | null = null;
  private performance: Performance | null = null;
  private keepUp: KeepUp | null = null;
  private rehearsal: Rehearsal | null = null;
  /** The simulated player's own time, which stands still while it is paused. */
  private clock = 0;
  private readonly plucker = new Plucker();
  private wakeLock: ReturnType<typeof screenWakeLock> | null = null;
  private request = 0;
  private last = 0;
  private drawUntil = 0;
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
      --truth: light-dark(#d6006c, #ff6fb0);
      --hand-p: light-dark(#7b2cbf, #d0a0ff);
      --hand-i: light-dark(#cc1f36, #ff8590);
      --hand-m: light-dark(#1a62c4, #83b6ff);
      --hand-a: light-dark(#00756a, #57d3c4);
      --hand-c: light-dark(#8a4b00, #f0b070);
      display: flex;
      flex-direction: column;
      min-height: 0;
      background: var(--paper);
      color: var(--ink);
      font: 500 15px/1.35 Archivo, system-ui, sans-serif;
    }
    [hidden] { display: none !important; }
    .stage { position: relative; flex: 1 1 auto; min-height: 190px; overflow: hidden; }
    canvas { position: absolute; inset: 0; width: 100%; height: 100%; display: block; }
    .count { position: absolute; inset: 0; display: flex; justify-content: center; align-items: flex-end; padding-bottom: 10px; pointer-events: none; }
    .count b {
      min-width: 1.9em; padding: 0.16em 0.3em; border-radius: 16px; background: #f4b93a; color: #151515;
      font-size: clamp(32px, 9vh, 72px); font-weight: 700; line-height: 1; text-align: center; font-variant-numeric: tabular-nums;
    }
    .problem { margin: auto; max-width: 34rem; padding: 24px; }
    .words { display: flex; flex-wrap: wrap; justify-content: space-between; gap: 0 24px; min-height: 34px; padding: 6px 16px; border-top: 1px solid var(--line); }
    .words p { margin: 0; }
    .fingers { color: var(--soft); }
    .bar { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; padding: 8px 16px; }
    .top, .acts { background: #f4b93a; color: #151515; }
    .foot { background: #151515; color: #fff; justify-content: center; }
    button {
      font: 600 15px/1 Archivo, system-ui, sans-serif; min-height: 44px; padding: 0 13px; border: 2px solid currentColor; border-radius: 22px;
      background: transparent; color: inherit; cursor: pointer; touch-action: manipulation; display: inline-flex; align-items: center; justify-content: center;
    }
    button:focus-visible, input:focus-visible { outline: 3px solid #1a62c4; outline-offset: 2px; }
    .foot button:focus-visible, .foot input:focus-visible { outline-color: #83b6ff; }
    button:disabled { opacity: 0.4; cursor: default; }
    .top button[aria-pressed='true'], .acts button[aria-pressed='true'] { background: #151515; color: #fff; border-color: #151515; }
    .foot button[aria-pressed='true'] { background: #fff; color: #151515; border-color: #fff; }
    .foot .play { min-width: 104px; background: #f4b93a; border-color: #f4b93a; color: #151515; }
    .seg { display: flex; flex: 1 1 250px; max-width: 330px; border: 2px solid #151515; border-radius: 10px; overflow: hidden; }
    .seg button { flex: 1; min-height: 40px; border: 0; border-radius: 0; white-space: nowrap; }
    .seg button:focus-visible { outline-offset: -4px; }
    .acts button { flex: 1 1 auto; padding: 0 10px; }
    .group { display: inline-flex; align-items: center; gap: 6px; }
    .tempo input {
      width: 3.4em; min-height: 40px; border: 2px solid #777; border-radius: 8px; background: transparent; color: inherit; text-align: center;
      font: 600 16px/1 Archivo, system-ui, sans-serif; font-variant-numeric: tabular-nums; appearance: textfield;
    }
    .tempo input::-webkit-inner-spin-button { appearance: none; }
    .tempo button { width: 44px; padding: 0; font-size: 20px; }
    @media (max-width: 480px) {
      .bar { padding: 6px 8px; gap: 6px; }
      .foot .play { min-width: 84px; }
      .acts button { font-size: 14px; padding: 0 7px; }
    }
    @media (max-height: 480px) {
      .bar { padding-block: 4px; }
      .words { display: none; }
    }
  `;

  connectedCallback() {
    super.connectedCallback();
    this.wakeLock = screenWakeLock();
    this.themes.observe(document.documentElement, { attributes: true, attributeFilter: ['style', 'class', 'data-theme'] });
    this.dark.addEventListener('change', this.paint);
    this.still.addEventListener('change', this.paint);
    document.addEventListener('visibilitychange', this.onVisibility);
    window.addEventListener('keydown', this.onKey);
    // Moved about the page: what was disposed of on the way out is made again.
    if (this.hasUpdated) { this.sizes.observe(this.canvas); this.build(); }
  }
  disconnectedCallback() {
    cancelAnimationFrame(this.request);
    this.request = 0;
    this.sizes.disconnect();
    this.themes.disconnect();
    this.dark.removeEventListener('change', this.paint);
    this.still.removeEventListener('change', this.paint);
    document.removeEventListener('visibilitychange', this.onVisibility);
    window.removeEventListener('keydown', this.onKey);
    this.drop();
    this.plucker.dispose();
    this.wakeLock?.dispose();
    this.wakeLock = null;
    super.disconnectedCallback();
  }
  protected firstUpdated() {
    this.view = new PlayAlongView(this.canvas);
    this.view.hands = this.settings;
    this.sizes.observe(this.canvas);
    this.paint();
    // Drawn text does not redraw itself when its font arrives.
    void Promise.all(['800 16px Archivo', '500 16px Archivo', '32px Bravura'].map(f => document.fonts.load(f, f.includes('Bravura') ? '\uE4E5' : '0')))
      .then(() => this.view?.draw(), () => {});
  }
  protected updated(changed: PropertyValues<this>) {
    if (changed.has('document')) { this.read(); return; }
    if (!changed.has('settings')) return;
    if (this.view) this.view.hands = this.settings;
    const before = changed.get('settings') as PlayAlongSettings | undefined;
    if (before?.mode !== this.settings.mode) { this.build(); return; }
    this.keepUp?.setSound(this.settings.sound, this.settings.click);
    if (!this.settings.sound) this.plucker.hush();
    if (before.layout !== this.settings.layout) this.view?.show(this.timeline, this.settings.layout);
    this.wake();
  }

  private readonly paint = () => {
    if (!this.view) return;
    const colour = Object.fromEntries(COLOURS.map(name => {
      this.probe.style.color = `var(--${name})`;
      return [name, getComputedStyle(this.probe).color];
    })) as Record<(typeof COLOURS)[number], string>;
    const { paper, ink, soft, line, beat, on, gold, cursor, truth } = colour;
    const palette: Palette = { paper, ink, soft, line, beat, on, gold, cursor, truth,
      hand: { p: colour['hand-p'], i: colour['hand-i'], m: colour['hand-m'], a: colour['hand-a'], c: colour['hand-c'] } };
    this.view.palette = palette;
    this.view.calm = this.still.matches;
    this.view.draw();
  };

  // ── the score ───────────────────────────────────────────────────────────
  private read() {
    this.problem = '';
    this.timeline = this.performance = null;
    if (this.document) {
      const compiled = compilePerformance(this.document);
      const made = compiled.ok ? makeTimeline(this.document, compiled.performance)
        : { ok: false as const, message: `This score's timing could not be worked out: ${compiled.diagnostics[0]?.message ?? 'unknown reason'}` };
      if (compiled.ok && made.ok) {
        this.performance = compiled.performance;
        this.timeline = made.timeline;
        this.bpm = Math.round(made.timeline.bpm);
      } else if (!made.ok) this.problem = made.message;
    }
    this.build();
  }
  private drop() {
    this.keepUp?.dispose();
    this.keepUp = null;
    this.rehearsal = null;
    this.plucker.hush();
    this.playing = this.loading = false;
    this.counting = null;
    this.wakeLock?.want(false);
  }
  /** Make what drives the cursor in this mode, standing at the start. */
  private build() {
    this.drop();
    this.view?.show(this.timeline, this.settings.layout);
    this.view?.place(0);
    if (this.view) this.view.truth = null;
    this.status = '';
    if (!this.timeline || !this.performance || !this.document) return;
    if (this.settings.mode === 'keep-up') {
      const keepUp: KeepUp = new KeepUp(this.performance, this.document, this.timeline,
        new NativeHostPort({ onError: message => { this.status = message; } }), this.bpm, () => { if (this.keepUp === keepUp) this.follow(); });
      this.keepUp = keepUp;
      keepUp.setSound(this.settings.sound, this.settings.click);
    } else this.rehearse();
    this.follow();
  }
  private rehearse() {
    this.clock = 0;
    this.rehearsal = new Rehearsal({ score: this.timeline!, from: 0, bpm: this.bpm });
    this.auto = true;
    this.halted = false;
  }

  // ── playing ─────────────────────────────────────────────────────────────
  private async play() {
    if (this.playing || !this.timeline) return;
    if (this.keepUp) { await this.guard(this.keepUp.play()); return; }
    if (this.rehearsal?.player.finished) { this.rehearse(); this.view?.place(0); }
    this.playing = true;
    this.wake();
    // A page that may not make a sound still shows the player.
    if (this.settings.sound) await this.plucker.unlock().catch(() => {});
  }
  private pause() {
    if (this.keepUp) this.keepUp.pause();
    else { this.playing = false; this.plucker.hush(); }
    this.follow();
  }
  private readonly toggle = () => { if (this.playing) this.pause(); else void this.play(); };
  private step(bars: 1 | -1) {
    if (this.keepUp) { void this.guard(this.keepUp.step(bars)); return; }
    this.act(bars < 0 ? 'back' : 'on');
  }
  private async guard(work: Promise<void>) {
    try { await work; }
    catch (error) { this.status = `The sound could not start: ${error instanceof Error ? error.message : String(error)}`; }
  }
  private act(action: PlayerAction) {
    this.rehearsal?.act(action);
    void this.play();
    this.follow();
  }
  private setTempo(bpm: number) {
    if (!this.timeline || !Number.isFinite(bpm)) return;
    const { min, max } = tempoRange(this.timeline), next = clamp(Math.round(bpm), min, max);
    if (next === this.bpm) { this.requestUpdate(); return; }
    this.bpm = next;
    if (this.keepUp) void this.guard(this.keepUp.setTempo(next));
    // The tempo is told at the start and never after, so a new one is a new start.
    else { this.pause(); this.build(); }
  }
  private change(settings: Partial<PlayAlongSettings>) {
    this.settings = { ...this.settings, ...settings };
    this.dispatchEvent(new CustomEvent<PlayAlongSettings>('settings-change', { detail: this.settings, bubbles: true, composed: true }));
  }

  /** What the controls and the words under the music say. */
  private follow() {
    if (this.keepUp) {
      this.playing = this.keepUp.playing;
      this.loading = this.keepUp.loading;
      const counting = this.keepUp.counting;
      if (counting?.beat !== this.counting?.beat || counting?.of !== this.counting?.of) this.counting = counting;
    }
    this.wakeLock?.want(this.playing);
    this.wake();
  }
  private readonly onVisibility = () => { if (document.hidden && this.rehearsal && this.playing) this.pause(); };
  private readonly onKey = (event: KeyboardEvent) => {
    if (!this.timeline || !keyIsOurs(event, null) || event.ctrlKey || event.metaKey || event.altKey) return;
    const onButton = event.composedPath()[0] instanceof HTMLButtonElement;
    if (event.key === ' ' && !onButton) { if (!event.repeat) this.toggle(); }
    else if (event.key === 'ArrowLeft') this.step(-1);
    else if (event.key === 'ArrowRight') this.step(1);
    else return;
    event.preventDefault();
  };

  /** Draw while something moves, and not otherwise. */
  private wake() {
    this.drawUntil = performance.now() / 1000 + LINGER;
    if (!this.request && this.isConnected) { this.last = performance.now(); this.request = requestAnimationFrame(this.onFrame); }
  }
  private readonly onFrame = (stamp: number) => {
    this.request = 0;
    const { view, timeline } = this;
    if (!view || !timeline) return;
    const now = stamp / 1000, dt = clamp((stamp - this.last) / 1000, 0, 0.05);
    this.last = stamp;
    let time = now;
    if (this.keepUp) {
      view.receive(this.keepUp.estimate(now));
      view.prompt = this.playing ? null : 'Start again here';
    } else if (this.rehearsal) {
      if (this.playing) this.clock += dt;
      time = this.clock;
      const { player } = this.rehearsal;
      if (this.playing) this.rehearsal.tick(time, 0.06 + this.plucker.latency, pluck => {
        if (this.settings.sound) for (const n of pluck.notes) this.plucker.pluck(n.midi, pluck.time - time, n.seconds, n.loud);
      }, estimate => view.receive(estimate));
      view.truth = this.settings.truth ? player.at(time) : null;
      view.prompt = 'Start again here';
      if (player.finished) this.playing = false;
      if (this.halted !== player.halted) this.halted = player.halted;
      if (this.auto !== this.rehearsal.auto) this.auto = this.rehearsal.auto;
    }
    // A paused simulation stands still, cursor and all.
    if (this.keepUp || this.playing) view.frame(time, dt);
    else view.draw();
    this.status = this.describe(view);
    if (this.playing || view.moving || now < this.drawUntil) this.request = requestAnimationFrame(this.onFrame);
  };
  private describe(view: PlayAlongView): string {
    const timeline = this.timeline!, { cursor } = view;
    const bar = timeline.bars[barAt(timeline.bars, cursor.beat + 0.03)]!.label;
    if (this.keepUp) return this.loading ? 'Getting the sound ready…' : this.counting ? `Counting in to ${bar[0]!.toLowerCase()}${bar.slice(1)}` : bar;
    const { player } = this.rehearsal!;
    if (!this.playing) return player.finished ? 'Finished' : this.clock ? 'Paused' : 'Press Play to watch a simulated player';
    const sure = cursor.waiting ? 'waiting for the first note' : cursor.stoppedFor > 0 ? 'waiting for you' : cursor.doubt > 0.5 ? 'not sure'
      : cursor.ghosts.some(g => g.alpha > 0.2) ? 'two possible places' : cursor.doubt > 0.22 ? 'less sure' : 'following';
    return `Player: ${player.doing}. Cursor: ${sure}.`;
  }

  /** Where the fingers on show come from: a guess is never passed off as the score's. */
  private fingers(): string {
    const notes = this.timeline?.notes ?? [];
    const words = (['left', 'right'] as const).flatMap(hand => {
      const known = this.settings[hand] ? notes.filter(n => n[hand]) : [];
      if (!known.length) return [];
      const guesses = known.filter(n => n.guessed[hand]).length;
      return [`${hand} hand ${guesses === known.length ? 'guessed' : guesses ? 'partly guessed' : 'from the score'}`];
    });
    return words.length ? `Fingers: ${words.join(', ')}` : '';
  }

  // ── the controls ────────────────────────────────────────────────────────
  private choice<K extends 'mode' | 'layout'>(key: K, value: PlayAlongSettings[K], label: string) {
    return html`<button type="button" aria-pressed=${this.settings[key] === value} @click=${() => this.change({ [key]: value })}>${label}</button>`;
  }
  private option(key: 'sound' | 'click' | 'truth' | 'left' | 'right', label: string) {
    return html`<button type="button" aria-pressed=${this.settings[key]} @click=${() => this.change({ [key]: !this.settings[key] })}>${label}</button>`;
  }
  render() {
    const simulated = this.settings.mode === 'simulated', ready = this.timeline !== null;
    const range = this.timeline ? tempoRange(this.timeline) : { min: 1, max: 999 };
    const title = this.timeline ? `${this.timeline.title}: tab for ${this.timeline.bars.length} bars, with a cursor showing the place` : 'No score';
    return html`
      <span class="probe" hidden></span>
      <div class="bar top">
        <div class="seg" role="group" aria-label="What to follow">${this.choice('mode', 'keep-up', 'Keep up')}${this.choice('mode', 'simulated', 'Simulated player')}</div>
        <div class="seg" role="group" aria-label="Movement">${this.choice('layout', 'rows', 'Still bars')}${this.choice('layout', 'strip', 'Scrolling')}</div>
        <span class="group" role="group" aria-label="Fingers to show">${this.option('left', 'Left hand')}${this.option('right', 'Right hand')}</span>
      </div>
      <div class="stage">
        <canvas role="img" aria-label=${title}></canvas>
        ${this.counting ? html`<div class="count"><b>${this.counting.beat}</b></div>` : nothing}
        ${this.problem ? html`<p class="problem" role="alert">${this.problem}</p>` : nothing}
      </div>
      <div class="words"><p class="status">${this.status}</p><p class="fingers">${this.fingers()}</p></div>
      ${simulated ? html`<div class="bar acts" role="group" aria-label="Make the simulated player do something">
        <button type="button" ?disabled=${!ready} aria-pressed=${this.auto} @click=${() => { if (this.auto) this.act('steady'); else { this.rehearsal?.demo(this.clock); void this.play(); } }}>Demo</button>
        ${ACTIONS.map(([action, label]) => html`<button type="button" ?disabled=${!ready} @click=${() => this.act(action)}>${label}</button>`)}
        <button type="button" ?disabled=${!ready} @click=${() => this.act(this.halted ? 'carry' : 'stop')}>${this.halted ? 'Carry on' : 'Stop playing'}</button>
        ${this.option('truth', 'Show true place')}
      </div>` : nothing}
      <div class="bar foot">
        <span class="group">
          <button type="button" class="previous" ?disabled=${!ready} aria-label="Previous bar" title="Previous bar" @click=${() => this.step(-1)}>${PREVIOUS}</button>
          <button type="button" class="play" ?disabled=${!ready} @click=${this.toggle}>${this.playing ? 'Pause' : 'Play'}</button>
          <button type="button" class="next" ?disabled=${!ready} aria-label="Next bar" title="Next bar" @click=${() => this.step(1)}>${NEXT}</button>
        </span>
        <span class="group tempo">
          <button type="button" ?disabled=${!ready} aria-label="Slower" @click=${() => this.setTempo(this.bpm - TEMPO_STEP)}>−</button>
          <input type="number" inputmode="numeric" aria-label="Tempo, quarter notes a minute" ?disabled=${!ready} min=${range.min} max=${range.max} .value=${String(this.bpm || '')}
            @change=${(e: Event) => { const input = e.target as HTMLInputElement; this.setTempo(input.valueAsNumber); input.value = String(this.bpm); }} />
          <span>bpm</span>
          <button type="button" ?disabled=${!ready} aria-label="Faster" @click=${() => this.setTempo(this.bpm + TEMPO_STEP)}>+</button>
        </span>
        <span class="group">${this.option('sound', 'Sound')}${simulated ? nothing : this.option('click', 'Click')}</span>
      </div>`;
  }
}
declare global { interface HTMLElementTagNameMap { 'mnx-play-along': PlayAlong } }
