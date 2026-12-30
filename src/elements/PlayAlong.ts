/**
 * <mnx-play-along> — a score to play along with, a few bars at a time (docs/play-along.md).
 *
 * The other renderer: the engraved score (`<mnx-document-viewer>`) is for reading and editing,
 * this is for the instrument in your hands. Four ways to drive it:
 *
 *   - **Keep up** (src/playalong/keepUp.ts): the synth plays at your tempo and you follow it.
 *   - **Microphone**: you play, and the follower (src/follow/) finds you by ear
 *     (src/elements/microphoneFollower.ts). It is told the score, the bar and the tempo when it starts.
 *     A bar button or another tempo is a new start.
 *   - **Simulated player** (src/playalong/simulation.ts): someone else plays, badly, and the
 *     follower chases them — to judge it, and how doubt, stops and jumps feel.
 *   - **Loopback**: the synth plays through the speakers and the follower chases it through the
 *     microphone — to test the listening, since the page knows
 *     where the synth truly is. The follower is never told.
 *
 * On studio's piece page the page's own player is under it (`player`). Keep up is then that player, so its
 * rail, speed, loop, recordings and mix are what you play along to; in the other ways its controls work this
 * element (`PlayerPerformer`). On a page without one it has a synth and a row of controls of its own.
 *
 * Either way the canvas is given estimates and nothing else. There is no scrubbing: with a
 * listener, a place dragged to would be something it was told rather than something it heard.
 */
import { LitElement, css, html, nothing, svg, type PropertyValues } from 'lit';
import { customElement, property, query, state } from 'lit/decorators.js';
import { compilePerformance } from '../audio/performance.ts';
import { NativeHostPort } from '../audio/native/hostPort.ts';
import { Plucker } from '../audio/native/pluck.ts';
import type { Performance } from '../audio/performanceTypes.ts';
import type { MnxStructure } from '../model/mnx.ts';
import { performancePositionAt, scorePositionAt } from '../audio/scorePosition.ts';
import { rational } from '../audio/time.ts';
import { barAt, barsOnly, tempoScaleAt, type Beat, type Estimate, type FollowScore, type Start } from '../follow/contract.ts';
import { FollowerLink } from '../follow/followerLink.ts';
import { KeepUp, tempoRange } from '../playalong/keepUp.ts';
import { clamp } from '../playalong/layout.ts';
import type { Palette, Show } from '../playalong/painter.ts';
import { Rehearsal, type PlayerAction } from '../playalong/simulation.ts';
import { makeTimeline, type Timeline } from '../playalong/timeline.ts';
import { PlayAlongView } from '../playalong/view.ts';
import { Calibration, TapCalibration } from './calibration.ts';
import { keyIsOurs } from './keyScope.ts';
import { MicrophoneFollower } from './microphoneFollower.ts';
import type { Player, PlayerPerformer } from './Player.ts';
import { screenWakeLock } from './screenWakeLock.ts';

export { LAG_RANGE } from '../follow/lag.ts';
export type PlayAlongMode = 'keep-up' | 'microphone' | 'simulated' | 'loopback';
export interface PlayAlongSettings extends Show {
  mode: PlayAlongMode;
  /** The synth's notes, or the simulated player's. */
  sound: boolean;
  /** A click on every beat (the count-in always clicks). */
  click: boolean;
  /** Show where the simulated player, or the synth in Loopback, truly is. */
  truth: boolean;
  /** Loopback: seconds the synth is heard late, as last calibrated; null until then. */
  lag: number | null;
  /** Microphone: seconds the microphone alone is late, as last calibrated; null until then. */
  micLag: number | null;
}
export const DEFAULT_PLAY_ALONG: Readonly<PlayAlongSettings> = Object.freeze({ mode: 'keep-up', sound: true, click: false, truth: false, lag: null, micLag: null, colour: true, right: true, tracks: true, boxes: true });

const COLOURS = ['paper', 'ink', 'soft', 'line', 'beat', 'on', 'gold', 'cursor', 'truth', 'finger-0', 'finger-1', 'finger-2', 'finger-3', 'finger-4', 'finger-t'] as const;
const SHOWN = ['colour', 'right', 'tracks', 'boxes'] as const;
const ACTIONS: readonly (readonly [PlayerAction, string])[] = [['faster', 'Speed up'], ['slower', 'Slow down'], ['hesitate', 'Hesitate'], ['wrong', 'Wrong notes']];
const TEMPO_STEP = 4;
/** What the page's player says that may move the cursor or change the controls. */
const PLAYER_NEWS = ['playback-state-changed', 'performance-changed', 'source-selected'] as const;
/** What can be a tap while the microphone is calibrated, and the end of one. */
const TAPPED = ['keydown', 'keyup', 'pointerdown'] as const;
const lower = (label: string) => label[0]!.toLowerCase() + label.slice(1);
/** Seconds the last frames of a fade are drawn for after everything has stopped. */
const LINGER = 2;
/** Quieter than this (dB) while the synth plays, the microphone is not hearing it. */
const UNHEARD = -65;
/** Seconds of playing before saying so, or that no notes are recognised. */
const HEARING_TAKES = 3;

const PREVIOUS = html`<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true" fill="currentColor"><path d="M5 5h2.6v14H5zM19 5.4v13.2L9.4 12z"></path></svg>`;
const NEXT = html`<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true" fill="currentColor"><path d="M16.4 5H19v14h-2.6zM5 5.4v13.2l9.6-6.6z"></path></svg>`;

/** The left hand as its owner sees it, each fingertip in the colour of its notes. */
const HAND = html`<svg class="hand" viewBox="0 0 76 62" width="76" height="62" role="img" aria-label="Left hand: 1 index, red; 2 middle, blue; 3 ring, green; 4 little, orange. Open strings are grey.">
  <g fill="none" stroke="var(--soft)" stroke-linecap="round">
    <path stroke-width="12" d="M13 38V20M27 34V11M41 34V9M55 35V13M61 50L68 42"></path>
    <path stroke-width="9.4" stroke="var(--paper)" d="M13 38V20M27 34V11M41 34V9M55 35V13M61 50L68 42"></path>
  </g>
  <path d="M7.5 36h53v12a13 13 0 0 1-13 13H20.5a13 13 0 0 1-13-13z" fill="var(--paper)" stroke="var(--soft)" stroke-width="1.3"></path>
  <path d="M9 34h50v5H9z" fill="var(--paper)"></path>
  <text x="69" y="45" text-anchor="middle" font-size="9" font-weight="700" fill="var(--soft)">T</text>
  ${([['4', 13, 20], ['3', 27, 11], ['2', 41, 9], ['1', 55, 13]] as const).map(([finger, x, y]) => svg`<circle cx=${x} cy=${y} r="7.5" fill=${`var(--finger-${finger})`}></circle><text x=${x} y=${y + 4} text-anchor="middle" font-size="11" font-weight="800" fill="var(--on)">${finger}</text>`)}
</svg>`;

@customElement('mnx-play-along')
export class PlayAlong extends LitElement {
  @property({ attribute: false }) document: MnxStructure | null = null;
  @property({ attribute: false }) settings: PlayAlongSettings = { ...DEFAULT_PLAY_ALONG };
  /** The bar a score opens at, by its place in the performance (a repeated bar is two). Read when `document` is set. */
  @property({ attribute: false }) startBar = 0;
  /** The page's player, for a page that has one: it leads Keep up, and its controls are the only ones. */
  @property({ attribute: false }) player: Player | null = null;
  @state() private bpm = 0;
  @state() private problem = '';
  @state() private playing = false;
  @state() private loading = false;
  @state() private counting: { beat: number; of: number } | null = null;
  @state() private status = '';
  @state() private halted = false;
  @state() private auto = true;
  /** Loopback: how loud the microphone is, in dB, while it is listening. */
  @state() private level: number | null = null;
  /** Loopback: why it is not listening, or a caution about it. */
  @state() private notice = '';
  /** Loopback: measuring how late the synth is heard. */
  @state() private calibration: Calibration | TapCalibration | null = null;
  /** Microphone: taps heard of the calibration's, or null before it is ready for them. */
  private taps: number | null = null;
  /** The page's player has been listened to, so it can be let go of. */
  private bound: Player | null = null;
  /** Nothing has sounded since the player was put at this place. */
  private fresh = true;
  /** The loop the follower was last told of. */
  private looped = '';
  /** What the player's readout last said of the performer. */
  private told = '';
  /** Microphone: where the next start is from. */
  private from = 0;
  @query('canvas') private canvas!: HTMLCanvasElement;
  @query('.probe') private probe!: HTMLElement;

  private view: PlayAlongView | null = null;
  private timeline: Timeline | null = null;
  private performance: Performance | null = null;
  private keepUp: KeepUp | null = null;
  private rehearsal: Rehearsal | null = null;
  private follower: FollowerLink | null = null;
  private microphone: MicrophoneFollower | null = null;
  /** Counts the times listening was started or stopped, so a late start knows it is not wanted. */
  private listening = 0;
  /** The microphone and the listener are being got ready. */
  private opening = false;
  /** Loopback: seconds the synth has played since listening began, the loudest it has been heard, and how far off the cursor is, in seconds, eased. */
  private hearing = { played: 0, loudest: -Infinity, off: 0 };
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
      --finger-0: light-dark(#4a4a4a, #d0cec8);
      --finger-1: light-dark(#cc1f36, #ff8590);
      --finger-2: light-dark(#1a62c4, #83b6ff);
      --finger-3: light-dark(#00756a, #57d3c4);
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
    canvas { position: absolute; inset: 0; width: 100%; height: 100%; display: block; }
    .count { position: absolute; inset: 0; display: flex; justify-content: center; align-items: flex-end; padding-bottom: 10px; pointer-events: none; }
    .count b {
      min-width: 1.9em; padding: 0.16em 0.3em; border-radius: 16px; background: #f4b93a; color: #151515;
      font-size: clamp(32px, 9vh, 72px); font-weight: 700; line-height: 1; text-align: center; font-variant-numeric: tabular-nums;
    }
    .notice { margin: 0; padding: 10px 16px; border-top: 1px solid var(--line); font-weight: 600; }
    .level { flex: 1 1 auto; display: inline-flex; align-items: center; gap: 8px; min-height: 44px; font-weight: 600; font-variant-numeric: tabular-nums; }
    .level meter { flex: 1 1 60px; max-width: 220px; height: 16px; }
    .level span { min-width: 3.6em; }
    .problem { margin: auto; max-width: 34rem; padding: 24px; }
    .words, .notice, .bar { flex: none; }
    .words { display: flex; align-items: center; justify-content: space-between; gap: 0 16px; min-height: 34px; padding: 4px 16px; border-top: 1px solid var(--line); }
    .words p { margin: 0; flex: 1 0 30%; }
    .steps { display: flex; gap: 4px; margin-left: -10px; }
    .steps button { min-height: 40px; min-width: 44px; padding: 0; border: 0; border-radius: 8px; }
    .words:has(.steps) { justify-content: flex-start; }
    .words:has(.steps) .key { margin-left: auto; }
    .key { display: flex; align-items: center; gap: 12px; color: var(--soft); }
    .key svg { flex: none; }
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
    .seg { display: flex; flex: 1 1 250px; max-width: 420px; border: 2px solid #151515; border-radius: 10px; overflow: hidden; }
    .seg button { flex: 1; min-height: 40px; border: 0; border-radius: 0; white-space: nowrap; }
    .seg button:focus-visible { outline-offset: -4px; }
    .acts button { flex: 1 1 auto; padding: 0 10px; }
    .show { flex-wrap: wrap; }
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
      .seg button { font-size: 14px; padding: 0 4px; }
    }
    @media (max-height: 480px) {
      .bar { padding-block: 4px; }
      .words { min-height: 0; padding-block: 0; }
      .words:not(:has(.steps)), .hand { display: none; }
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
    for (const type of TAPPED) window.addEventListener(type, this.onTap, { capture: true });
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
    for (const type of TAPPED) window.removeEventListener(type, this.onTap, { capture: true });
    this.release();
    this.plucker.dispose();
    this.wakeLock?.dispose();
    this.wakeLock = null;
    super.disconnectedCallback();
  }
  protected firstUpdated() {
    this.view = new PlayAlongView(this.canvas);
    this.sizes.observe(this.canvas);
    this.paint();
    // Drawn text does not redraw itself when its font arrives.
    void Promise.all(['800 16px Archivo', '500 16px Archivo', '32px Bravura'].map(f => document.fonts.load(f, f.includes('Bravura') ? '\uE4E5' : '0')))
      .then(() => this.view?.draw(), () => {});
  }
  protected updated(changed: PropertyValues<this>) {
    if ((changed as Map<PropertyKey, unknown>).has('playing')) this.player?.requestUpdate();
    if (changed.has('document')) { this.read(); return; }
    if (this.view && this.bpm && this.view.bpm !== this.bpm) { this.view.bpm = this.bpm; this.view.draw(); }
    if (!changed.has('settings')) return;
    const before = changed.get('settings') as PlayAlongSettings | undefined;
    if (before?.mode !== this.settings.mode) { this.build(); return; }
    this.setSound();
    if (!this.settings.sound) this.plucker.hush();
    if (SHOWN.some(key => before[key] !== this.settings[key])) this.view?.show(this.timeline, this.settings);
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
      finger: { open: colour['finger-0'], 1: colour['finger-1'], 2: colour['finger-2'], 3: colour['finger-3'], 4: colour['finger-4'], T: colour['finger-t'] } };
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
        this.bpm = Math.round(made.timeline.bpm * (this.player?.playbackRate ?? 1));
      } else if (!made.ok) this.problem = made.message;
    }
    // Already with the player, or it is playing: it knows better than whoever opened this.
    this.build(this.led && (this.bound || this.player!.playback?.wantsPlayback) ? this.playerBar ?? this.startBar : this.startBar);
  }
  private drop() {
    this.stopListening();
    this.notice = '';
    this.keepUp?.dispose();
    this.keepUp = null;
    this.rehearsal = null;
    this.follower?.dispose();
    this.follower = null;
    this.plucker.hush();
    this.playing = this.loading = false;
    this.counting = null;
    this.wakeLock?.want(false);
  }
  /** Make what drives the cursor in this mode, standing at a bar: the one it is in, unless told. */
  private build(bar = this.bar) {
    this.drop();
    this.view?.show(this.timeline, this.settings);
    const bars = this.timeline?.bars ?? [];
    bar = clamp(bar, 0, Math.max(0, bars.length - 1));
    this.view?.place(this.from = bars[bar]?.from ?? 0);
    if (this.view) { this.view.truth = null; this.view.prompt = 'Start again here'; }
    this.status = '';
    if (!this.timeline || !this.performance || !this.document) return;
    this.problem = '';
    this.attach(bar);
    if (this.led) { this.follow(); return; }
    if (this.settings.mode === 'keep-up' || this.settings.mode === 'loopback') {
      const loopback = this.settings.mode === 'loopback';
      const keepUp: KeepUp = new KeepUp(this.performance, this.document, this.timeline,
        new NativeHostPort({ onError: message => { this.status = message; } }), this.bpm, () => { if (this.keepUp === keepUp) this.follow(); },
        // Nothing but the music: a click or a count would be heard as notes.
        {}, !loopback);
      this.keepUp = keepUp;
      // It is made standing at the first bar.
      if (bar) void this.guard(keepUp.step(bar));
      keepUp.onEnd = () => { if (loopback) { this.stopListening(); this.view?.place(0); } };
      this.setSound();
    } else if (this.settings.mode === 'simulated') this.rehearse(this.from);
    this.follow();
  }
  // ── the page's player ───────────────────────────────────────────────────
  /** The page's player is what plays, and the cursor is where it is. */
  private get led(): boolean { return this.player !== null && this.settings.mode === 'keep-up'; }
  /** The bar the page's player is in. */
  private get playerBar(): number | null {
    const beat = this.playerBeat();
    return beat === null || !this.timeline ? null : barAt(this.timeline.bars, beat + 0.03);
  }
  /** Where the page's player is; null in the seconds of a recording before the music. */
  private playerBeat(): Beat | null {
    const status = this.player?.playback;
    if (!status || !this.performance) return null;
    let at = status.transport?.position;
    if (!at && status.scorePosition) {
      const found = performancePositionAt(this.performance, status.scorePosition, 'before');
      if (found.ok) at = found.value;
    }
    return at ? (Number(at.num) / Number(at.den)) * 4 : status.mediaPhase === 'post-roll' ? this.timeline?.end ?? null : null;
  }
  /** Take up the page's player: leading, from where it is, or silent with its controls working this. */
  private attach(bar: number) {
    const { player } = this;
    if (!player) return;
    if (this.bound !== player) {
      this.bound = player;
      for (const type of PLAYER_NEWS) player.addEventListener(type, this.onPlayer);
      player.addEventListener('seek', this.onPlayerSeek);
      player.addEventListener('rate-changed', this.onRate);
      player.addEventListener('loop-changed', this.onLoop);
    }
    this.looped = this.loopKey;
    player.countedIn = this.led;
    player.performer = this.led ? null : this.performer;
    player.tempo = this.openingTempo();
    if (!this.led) return;
    this.fresh = true;
    if (this.playerBar !== null && this.playerBar !== bar) player.seek(bar);
    this.view?.place(this.playerBeat() ?? this.from);
  }
  /** Let the page's player go. Answers with the bar reached. */
  release(): number {
    const bar = (this.led ? this.playerBar : null) ?? this.bar, player = this.bound;
    this.drop();
    cancelAnimationFrame(this.request);
    this.request = 0;
    if (!player) return bar;
    this.bound = null;
    for (const type of PLAYER_NEWS) player.removeEventListener(type, this.onPlayer);
    player.removeEventListener('seek', this.onPlayerSeek);
    player.removeEventListener('rate-changed', this.onRate);
    player.removeEventListener('loop-changed', this.onLoop);
    player.performer = null;
    player.countedIn = false;
    player.tempo = null;
    return bar;
  }
  private readonly onPlayer = () => { if (this.led) this.follow(); };
  private readonly onPlayerSeek = () => { this.fresh = true; this.onPlayer(); };
  private readonly onRate = () => {
    if (!this.timeline || !this.player) return;
    if (this.led) this.follow();
    else this.setTempo(this.timeline.bpm * this.player.playbackRate);
  };
  private get loopKey(): string { const loop = this.player?.loop; return loop ? `${loop.first}-${loop.last}` : ''; }
  private readonly onLoop = () => {
    if (this.loopKey === this.looped) return;
    this.looped = this.loopKey;
    // Other bars to listen for are a new start.
    if (this.settings.mode === 'microphone') this.startFrom(this.bar);
  };
  /** The tempo at the start at 1×: the score's, or what a recording takes it at, by the time it takes over the whole. */
  private openingTempo(): number {
    const timeline = this.timeline!, bounds = this.led ? this.player?.playback?.mediaBounds : undefined;
    if (!bounds || bounds.endSeconds <= bounds.startSeconds) return timeline.bpm;
    const tempi = [{ beat: 0, scale: 1 }, ...timeline.tempo];
    const beats = tempi.reduce((sum, { beat, scale }, i) => sum + ((tempi[i + 1]?.beat ?? timeline.end) - beat) / scale, 0);
    return (beats * 60) / (bounds.endSeconds - bounds.startSeconds);
  }
  private playerEstimate(now: number): Estimate {
    const status = this.player!.playback, loop = status?.transport?.loop, beat = this.playerBeat();
    const sounding = status?.state === 'playing' && !loop?.counting && !loop?.resting && beat !== null;
    if (sounding) this.fresh = false;
    const at = beat ?? (status?.mediaPhase === 'pre-roll' ? 0 : this.view!.cursor.beat);
    return {
      audioTime: now, phase: this.fresh ? 'waiting' : 'following', stopped: sounding ? 0 : 1, notes: [],
      places: [{ beat: at, from: at, to: at, probability: 1, beatsPerSecond: (this.bpm * tempoScaleAt(this.timeline!, at)) / 60 }],
    };
  }
  /** What the page's player is told of the one who plays instead of it. */
  private readonly performer: PlayerPerformer = ((self: PlayAlong) => ({
    get playing() { return self.playing; },
    get place() {
      if (!self.performance || !self.view) return null;
      const at = scorePositionAt(self.performance, rational(BigInt(Math.round((self.view.cursor.beat + 0.005) * 960)), 3840n));
      return at.ok && at.value.ordinal < self.performance.measures.length ? at.value : null;
    },
    get words() { return self.settings.mode === 'microphone' ? { play: 'Listen', pause: 'Stop listening' } : { play: 'Play', pause: 'Pause' }; },
    get quiet() { return self.settings.mode === 'microphone' ? 'Off while you play: the microphone would hear it' : 'Off: this test makes its own sound'; },
    get loops() { return self.settings.mode === 'microphone' ? 'Only these bars are listened for: play them again and the cursor goes back to the first. Count-in, repeats and the speed trainer are Keep up’s.' : null; },
    play() { void self.play(); },
    pause() { self.pause(); },
    seek(ordinal: number) { self.stand(ordinal); },
  }))(this);

  private setSound() {
    const loopback = this.settings.mode === 'loopback';
    this.keepUp?.setSound(loopback || this.settings.sound, !loopback && this.settings.click);
  }
  /** Open the microphone and start following from the bar about to be played. False: it could not, or is no longer wanted. */
  private async listen(from: Beat, lag: number | null): Promise<boolean> {
    const turn = ++this.listening, mine = () => this.listening === turn;
    this.notice = '';
    this.opening = this.loading = true;
    this.wake();
    try {
      const microphone = await MicrophoneFollower.open({ score: this.listened, from, bpm: this.bpm }, lag ?? 0, {
        estimate: estimate => { if (mine()) { this.view?.receive(estimate); this.wake(); } },
        level: db => { if (mine()) { this.level = db; this.hearing.loudest = Math.max(db, this.hearing.loudest); } },
        stopped: reason => { if (mine()) { this.stopListening(); this.pause(); this.notice = reason; } },
      });
      if (!mine()) { microphone.close(); return false; }
      this.microphone = microphone;
      this.opening = false;
      if (microphone.cancelsEcho && this.keepUp) this.notice = 'This browser is taking the speakers’ sound out of the microphone, so the follower may hear little.';
      this.hearing = { played: 0, loudest: -Infinity, off: 0 };
      this.view?.place(from);
      return true;
    } catch (error) {
      if (mine()) { this.opening = this.loading = false; this.notice = error instanceof Error ? error.message : String(error); this.wake(); }
      return false;
    }
  }
  private async calibrate() {
    this.pause();
    this.stopListening();
    this.notice = '';
    const level = (db: number) => { if (this.calibration === calibration) this.level = db; }, alone = this.settings.mode === 'microphone';
    this.taps = null;
    const calibration: Calibration | TapCalibration = this.calibration = alone ? new TapCalibration(level, taps => { this.taps = taps; this.wake(); }) : new Calibration(level);
    this.follow();
    try {
      const lag = await calibration.run();
      if (lag === null || this.calibration !== calibration) return;
      this.change({ [alone ? 'micLag' : 'lag']: Math.round(lag * 1000) / 1000 });
      this.notice = `Calibrated. ${alone ? 'The microphone' : 'The synth'} is heard ${Math.abs(lag).toFixed(2)} s ${lag < 0 ? 'early' : 'late'}, which is now allowed for. Do it again after changing ${alone ? 'microphone' : 'speakers or microphone'}.`;
    } catch (error) { if (this.calibration === calibration) this.notice = error instanceof Error ? error.message : String(error); }
    finally { if (this.calibration === calibration) { this.stopListening(); this.follow(); } }
  }
  private stopListening() {
    this.calibration?.cancel();
    this.calibration = null;
    this.listening++;
    this.opening = false;
    this.microphone?.close();
    this.microphone = null;
    this.level = null;
  }
  private rehearse(from: Beat) {
    this.clock = 0;
    this.follower?.dispose();
    const start: Start = { score: this.timeline!, from, bpm: this.bpm };
    this.follower = new FollowerLink(start, estimate => this.view?.receive(estimate), message => { this.pause(); this.problem = `The follower stopped: ${message}`; });
    this.rehearsal = new Rehearsal(start, this.follower);
    this.auto = true;
    this.halted = false;
  }

  // ── playing ─────────────────────────────────────────────────────────────
  private async play() {
    if (this.playing || this.calibration || !this.timeline) return;
    if (this.keepUp) {
      const { keepUp } = this;
      if (this.settings.mode === 'loopback' && !this.microphone && (this.opening || !await this.listen(keepUp.barStart, this.settings.lag))) return;
      if (this.keepUp === keepUp) await this.guard(keepUp.play());
      return;
    }
    if (this.settings.mode === 'microphone') {
      if (this.opening) return;
      if (await this.listen(this.from, this.settings.micLag)) this.playing = true;
      this.loading = false;
      this.follow();
      return;
    }
    if (this.rehearsal?.over) { this.rehearse(0); this.view?.place(0); }
    this.playing = true;
    this.wake();
    // A page that may not make a sound still shows the player.
    if (this.settings.sound) await this.plucker.unlock().catch(() => {});
  }
  private pause() {
    if (this.keepUp) this.keepUp.pause();
    else if (this.settings.mode === 'microphone') {
      // The place it had got to is where the next start is from.
      this.stopListening();
      this.playing = this.loading = false;
      this.view?.place(this.from = this.barStart);
    } else { this.playing = false; this.plucker.hush(); }
    this.follow();
  }
  private readonly toggle = () => { if (this.led) this.player!.toggle(); else if (this.playing) this.pause(); else void this.play(); };
  private step(bars: 1 | -1) {
    if (this.calibration) return;
    if (this.player && this.timeline) {
      // The same as a press on the player's rail, so a loop goes along.
      const to = clamp((this.led ? this.playerBar ?? this.bar : this.bar) + bars, 0, this.timeline.bars.length - 1);
      this.player.moveLoopTo(to);
      this.player.seek(to);
      return;
    }
    if (this.keepUp) { void this.guard(this.keepUp.step(bars)); return; }
    if (this.settings.mode === 'microphone') { this.startFrom(barAt(this.timeline?.bars ?? [], this.barStart) + bars); return; }
    this.rehearsal?.step(bars);
    this.follow();
  }
  /** The player's controls chose a bar for this to stand at. */
  private stand(bar: number) {
    if (this.calibration || !this.timeline) return;
    if (this.settings.mode === 'microphone') this.startFrom(bar);
    else if (this.keepUp) void this.guard(this.keepUp.step(bar - barAt(this.timeline.bars, this.keepUp.barStart)));
    else { this.rehearsal?.step(bar - this.bar); this.follow(); }
  }
  /** Microphone: what there is to listen for, which is the loop's bars when there is a loop. */
  private get listened(): FollowScore {
    const loop = this.player?.loop;
    return loop && this.settings.mode === 'microphone' ? barsOnly(this.timeline!, loop.first, loop.last) : this.timeline!;
  }
  /** The bar the cursor is in, by its place in the performance. */
  get bar(): number { return this.timeline ? barAt(this.timeline.bars, this.barStart) : 0; }
  /** The start of the bar the cursor is in. */
  private get barStart(): Beat {
    const { timeline, view } = this;
    return timeline && view ? timeline.bars[barAt(timeline.bars, view.cursor.beat + 0.03)]!.from : 0;
  }
  /** Microphone: a new start from a bar. Listening goes on if it was: the follower begins again there, and waits for the first note. */
  private startFrom(bar: number) {
    if (!this.timeline) return;
    const { bars } = this.timeline, loop = this.player?.loop;
    this.from = bars[clamp(loop && (bar < loop.first || bar > loop.last) ? loop.first : bar, 0, bars.length - 1)]!.from;
    this.view?.place(this.from);
    this.microphone?.restart({ score: this.listened, from: this.from, bpm: this.bpm });
    this.wake();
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
    else if (this.settings.mode === 'microphone') this.startFrom(barAt(this.timeline.bars, this.barStart));
    // The tempo is told at the start and never after, so a new one is a new start.
    else { this.pause(); this.build(); }
  }
  private change(settings: Partial<PlayAlongSettings>) {
    this.settings = { ...this.settings, ...settings };
    this.dispatchEvent(new CustomEvent<PlayAlongSettings>('settings-change', { detail: this.settings, bubbles: true, composed: true }));
  }

  /** What the controls and the words under the music say. */
  private follow() {
    this.sync();
    this.wake();
  }
  private sync() {
    if (this.led) {
      const status = this.player!.playback, counting = status?.transport?.loop?.counting ?? null;
      this.playing = status?.wantsPlayback ?? false;
      this.loading = this.playing && status?.state !== 'playing';
      if (counting?.beat !== this.counting?.beat || counting?.of !== this.counting?.of) this.counting = counting;
      const opening = this.openingTempo();
      this.player!.tempo = opening;
      this.bpm = Math.round(opening * this.player!.playbackRate);
    } else if (this.keepUp) {
      this.playing = this.keepUp.playing;
      this.loading = this.opening || this.keepUp.loading;
      const counting = this.keepUp.counting;
      if (counting?.beat !== this.counting?.beat || counting?.of !== this.counting?.of) this.counting = counting;
    }
    this.wakeLock?.want(this.playing || this.calibration !== null);
  }
  private readonly onVisibility = () => {
    if (!document.hidden) return;
    if (this.rehearsal && this.playing) this.pause();
    // Out of sight, it would go on listening with nothing to show for it.
    if (this.settings.mode === 'loopback' || this.settings.mode === 'microphone') { this.pause(); this.stopListening(); }
  };
  /** While it is calibrated by tapping, any key is a tap and does nothing else; so is a finger on the page. */
  private readonly onTap = (event: Event) => {
    if (!(this.calibration instanceof TapCalibration)) return;
    if (event instanceof KeyboardEvent) {
      if (event.key === 'Tab' || event.ctrlKey || event.metaKey || event.altKey) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      if (event.type === 'keyup' || event.repeat) return;
      if (event.key === 'Escape') { this.stopListening(); this.follow(); return; }
    } else if ((event as PointerEvent).pointerType === 'mouse') return;
    this.calibration.tap(event.timeStamp / 1000);
  };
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
    if (!view || !timeline || this.player !== this.bound) return;
    const now = stamp / 1000, dt = clamp((stamp - this.last) / 1000, 0, 0.05);
    this.last = stamp;
    let time = now;
    if (this.led) {
      this.sync();
      view.receive(this.playerEstimate(now));
      view.prompt = this.playing ? null : 'Start again here';
    } else if (this.keepUp) {
      const own = this.keepUp.estimate(now);
      // While something listens, the cursor is the listener's: where the synth is goes only to the marker and the words.
      if (!this.microphone) view.receive(own);
      view.prompt = this.playing && !this.microphone ? null : 'Start again here';
      view.truth = this.microphone && this.settings.truth ? own.places[0]!.beat : null;
      if (this.microphone && this.playing && !this.loading) {
        this.hearing.played += dt;
        const off = (view.cursor.beat - own.places[0]!.beat) / own.places[0]!.beatsPerSecond;
        this.hearing.off += (off - this.hearing.off) * (Math.abs(off - this.hearing.off) > 1 ? 1 : Math.min(1, dt / 0.5));
      }
    } else if (this.rehearsal) {
      if (this.playing) this.clock += dt;
      time = this.clock;
      const { player } = this.rehearsal;
      if (this.playing) this.rehearsal.tick(time, 0.06 + this.plucker.latency, pluck => {
        if (this.settings.sound) for (const n of pluck.notes) this.plucker.pluck(n.midi, pluck.time - time, n.seconds, n.loud);
      });
      view.truth = this.settings.truth ? player.at(time) : null;
      view.prompt = 'Start again here';
      if (this.rehearsal.over) this.playing = false;
      if (this.halted !== player.halted) this.halted = player.halted;
      if (this.auto !== this.rehearsal.auto) this.auto = this.rehearsal.auto;
    }
    // A paused simulation stands still, cursor and all.
    if (this.led || this.keepUp || (this.playing && !this.opening)) view.frame(time, dt);
    else view.draw();
    this.status = this.describe(view);
    if (this.player && !this.led) {
      // The readout and the rail follow whoever plays, a sixteenth at a time.
      const told = `${Math.floor(view.cursor.beat * 4)}`;
      if (told !== this.told) { this.told = told; this.player.requestUpdate(); }
    }
    if (this.playing || this.microphone || view.moving || now < this.drawUntil) this.request = requestAnimationFrame(this.onFrame);
  };
  private describe(view: PlayAlongView): string {
    const timeline = this.timeline!, { cursor } = view;
    const bar = timeline.bars[barAt(timeline.bars, cursor.beat + 0.03)]!.label;
    if (this.settings.mode === 'loopback') return this.describeLoopback(view, bar);
    if (this.settings.mode === 'microphone') return this.describeMicrophone(view, bar);
    if (this.led && !this.loading && !this.counting && this.player!.playback?.mediaPhase === 'pre-roll' && this.playing) return 'The recording has not reached the first bar yet';
    if (this.led || this.keepUp) return this.loading ? 'Getting the sound ready…' : this.counting ? `Counting in to ${lower(bar)}` : bar;
    const { player } = this.rehearsal!;
    if (!this.playing) return player.finished ? 'Finished' : player.heading !== null ? `The player will start from ${lower(timeline.bars[player.heading]!.label)}` : this.clock ? 'Paused' : 'Press Play to watch a simulated player';
    return `Player: ${player.doing}. Cursor: ${this.sureness(view)}.`;
  }
  private sureness({ cursor }: PlayAlongView): string {
    return cursor.waiting ? 'waiting for the first note' : cursor.stoppedFor > 0 ? 'waiting for you' : cursor.doubt > 0.5 ? 'not sure'
      : cursor.ghosts.some(g => g.alpha > 0.2) ? 'two possible places' : cursor.doubt > 0.22 ? 'less sure' : 'following';
  }

  private describeMicrophone(view: PlayAlongView, bar: string): string {
    if (this.calibration) return this.taps === null ? 'Getting the microphone ready…'
      : this.taps < TapCalibration.taps ? `Tap any key ${TapCalibration.taps} times, about once a second, so the microphone hears it. ${this.taps} so far.` : 'Working it out…';
    if (this.opening) return 'Getting the microphone ready…';
    if (!this.playing) return `Press ${this.player ? 'Play to listen' : 'Listen'}, then start from ${lower(bar)}.${this.settings.micLag === null ? ' Calibrate once for the best timing.' : ''}`;
    return view.cursor.waiting ? `Listening. Start from ${lower(bar)} when you are ready.` : `${bar}. The cursor is ${this.sureness(view)}.`;
  }

  private describeLoopback(view: PlayAlongView, bar: string): string {
    if (this.calibration) return this.level === null ? 'Getting ready to calibrate…' : 'Calibrating: a short passage plays for about ten seconds. Keep the room quiet.';
    if (this.loading) return this.microphone ? 'Getting the sound ready…' : 'Getting the microphone ready…';
    if (!this.microphone) return `${bar}. Press Play. Use speakers, not headphones.`;
    if (!this.playing) return `${bar}. Paused, and still listening.`;
    const { played, loudest, off } = this.hearing;
    if (played < HEARING_TAKES && view.cursor.waiting) return 'Listening for the first note…';
    if (loudest < UNHEARD) return 'The microphone hears nothing. Turn the speakers up, and do not use headphones.';
    if (view.cursor.waiting) return 'The microphone hears something, but no notes yet. Turn the speakers up, or move the microphone closer.';
    const away = Math.abs(off);
    return `${bar}. The follower is ${away < 0.05 ? 'with the synth' : `${away.toFixed(1)} s ${off < 0 ? 'behind' : 'ahead of'} the synth`}.`;
  }

  /** Which colour is which finger, on the hand it belongs to; and whether the fingers are the score's own or a guess. */
  private key() {
    const { colour, right, tracks, boxes } = this.settings;
    const source = (hand: 'left' | 'right') => {
      const known = this.timeline?.notes.filter(n => n[hand]) ?? [], guesses = known.filter(n => n.guessed[hand]).length;
      return !known.length ? '' : guesses === known.length ? 'guessed' : guesses ? 'partly guessed' : 'from the score';
    };
    const plucks = right ? source('right') : '', holds = colour || tracks || boxes ? source('left') : '';
    const words = plucks && plucks === holds ? `Both hands ${holds}` : [plucks && `Right hand ${plucks}`, holds && `Left hand ${holds}`].filter(Boolean).join('. ');
    return html`<span class="source">${words}</span>${colour ? HAND : nothing}`;
  }

  // ── the controls ────────────────────────────────────────────────────────
  private choice(value: PlayAlongMode, label: string) {
    return html`<button type="button" aria-pressed=${this.settings.mode === value} @click=${() => this.change({ mode: value })}>${label}</button>`;
  }
  private option(key: 'sound' | 'click' | 'truth' | (typeof SHOWN)[number], label: string) {
    return html`<button type="button" aria-pressed=${this.settings[key]} @click=${() => this.change({ [key]: !this.settings[key] })}>${label}</button>`;
  }
  render() {
    const simulated = this.settings.mode === 'simulated', loopback = this.settings.mode === 'loopback', microphone = this.settings.mode === 'microphone', ready = this.timeline !== null && !this.calibration, lag = microphone ? this.settings.micLag : this.settings.lag;
    const range = this.timeline ? tempoRange(this.timeline) : { min: 1, max: 999 };
    const title = this.timeline ? `${this.timeline.title}: tab for ${this.timeline.bars.length} bars, with a cursor showing the place` : 'No score';
    return html`
      <span class="probe" hidden></span>
      <div class="bar top">
        <div class="seg" role="group" aria-label="What to follow">${this.choice('keep-up', 'Keep up')}${this.choice('microphone', 'Microphone')}${this.choice('loopback', 'Loopback')}${this.choice('simulated', 'Simulated')}</div>
        <span class="group show" role="group" aria-label="What to show">${this.option('colour', 'Colour')}${this.option('right', 'Right fingers')}${this.option('tracks', 'Finger tracks')}${this.option('boxes', 'Chord boxes')}</span>
      </div>
      <div class="stage">
        <canvas role="img" aria-label=${title}></canvas>
        ${this.counting ? html`<div class="count"><b>${this.counting.beat}</b></div>` : nothing}
        ${this.problem ? html`<p class="problem" role="alert">${this.problem}</p>` : nothing}
      </div>
      <div class="words">${this.player ? html`<span class="steps">
          <button type="button" class="previous" ?disabled=${!ready} aria-label="Previous bar" title="Previous bar (←)" @click=${() => this.step(-1)}>${PREVIOUS}</button>
          <button type="button" class="next" ?disabled=${!ready} aria-label="Next bar" title="Next bar (→)" @click=${() => this.step(1)}>${NEXT}</button>
        </span>` : nothing}<p class="status">${this.status}</p><div class="key">${this.key()}</div></div>
      ${this.notice ? html`<p class="notice" role="alert">${this.notice}</p>` : nothing}
      ${loopback || microphone ? html`<div class="bar acts">
        <label class="level">Microphone <meter min="-80" max="0" low="-65" high="-50" optimum="-20" .value=${this.level ?? -80}></meter> <span>${this.level === null ? 'off' : `${Math.round(this.level)} dB`}</span></label>
        ${microphone ? nothing : html`<button type="button" ?disabled=${this.level === null || this.calibration !== null} @click=${() => { this.pause(); this.stopListening(); this.wake(); }}>Stop listening</button>`}
        <button type="button" ?disabled=${!this.timeline} title=${microphone ? 'Measure how late the microphone hears you, and allow for it' : 'Measure how late the microphone hears the synth, and allow for it'}
          @click=${() => { if (this.calibration) { this.stopListening(); this.follow(); } else void this.calibrate(); }}>${this.calibration ? 'Cancel' : lag === null ? 'Calibrate' : `Calibrate (${lag.toFixed(2)} s)`}</button>
        ${microphone ? nothing : this.option('truth', 'Show true place')}
      </div>` : nothing}
      ${simulated ? html`<div class="bar acts" role="group" aria-label="Make the simulated player do something">
        <button type="button" ?disabled=${!ready} aria-pressed=${this.auto} @click=${() => { if (this.auto) this.act('steady'); else { this.rehearsal?.demo(this.clock); void this.play(); } }}>Demo</button>
        ${ACTIONS.map(([action, label]) => html`<button type="button" ?disabled=${!ready} @click=${() => this.act(action)}>${label}</button>`)}
        <button type="button" ?disabled=${!ready} @click=${() => this.act(this.halted ? 'carry' : 'stop')}>${this.halted ? 'Carry on' : 'Stop playing'}</button>
        ${this.option('truth', 'Show true place')}
        ${this.player ? this.option('sound', 'Sound') : nothing}
      </div>` : nothing}
      ${this.player ? nothing : html`<div class="bar foot">
        <span class="group">
          <button type="button" class="previous" ?disabled=${!ready} aria-label="Previous bar" title="Previous bar" @click=${() => this.step(-1)}>${PREVIOUS}</button>
          <button type="button" class="play" ?disabled=${!ready} @click=${this.toggle}>${microphone ? (this.playing ? 'Stop' : 'Listen') : this.playing ? 'Pause' : 'Play'}</button>
          <button type="button" class="next" ?disabled=${!ready} aria-label="Next bar" title="Next bar" @click=${() => this.step(1)}>${NEXT}</button>
        </span>
        <span class="group tempo">
          <button type="button" ?disabled=${!ready} aria-label="Slower" @click=${() => this.setTempo(this.bpm - TEMPO_STEP)}>−</button>
          <input type="number" inputmode="numeric" aria-label="Tempo, quarter notes a minute" ?disabled=${!ready} min=${range.min} max=${range.max} .value=${String(this.bpm || '')}
            @change=${(e: Event) => { const input = e.target as HTMLInputElement; this.setTempo(input.valueAsNumber); input.value = String(this.bpm); }} />
          <span>bpm</span>
          <button type="button" ?disabled=${!ready} aria-label="Faster" @click=${() => this.setTempo(this.bpm + TEMPO_STEP)}>+</button>
        </span>
        ${loopback || microphone ? nothing : html`<span class="group">${this.option('sound', 'Sound')}${simulated ? nothing : this.option('click', 'Click')}</span>`}
      </div>`}`;
  }
}
declare global { interface HTMLElementTagNameMap { 'mnx-play-along': PlayAlong } }
