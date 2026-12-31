/**
 * <mnx-play-along> — a score to play along with, a few bars at a time (docs/play-along.md).
 *
 * The other renderer: the engraved score (`<mnx-document-viewer>`) is for reading and editing,
 * this is for the instrument in your hands. Four ways to drive it:
 *
 *   - **Keep up**: the playback tray plays at your tempo and you follow it.
 *   - **Microphone**: you play, and the follower (src/follow/) finds you by ear
 *     (src/elements/microphoneFollower.ts). It is told the score, the bar and the tempo when it starts.
 *     Another bar or another tempo is a new start.
 *   - **Simulated player** (src/playalong/simulation.ts): someone else plays, badly, and the
 *     follower chases them — to judge it, and how doubt, stops and jumps feel.
 *   - **Loopback**: the tray plays through the speakers and the follower chases it through the
 *     microphone — to test the listening, since the page knows
 *     where the sound truly is. The follower is never told.
 *
 * The transport is the host's `<mnx-player>`, the one the engraved score has: there is one place, one
 * tempo, one loop and one mix whichever view is showing. This element tells it who is playing
 * (`Player.follow`) and reads where the music is back from it.
 *
 * The canvas is given estimates and nothing else. The arrow keys, the tray's bars and dragging the
 * music all move whoever plays, never the follower. With the microphone, where that is you, it is a
 * new start.
 */
import { LitElement, css, html, nothing, type PropertyValues, type TemplateResult } from 'lit';
import { customElement, property, query, state } from 'lit/decorators.js';
import { compilePerformance } from '../audio/performance.ts';
import { Plucker } from '../audio/native/pluck.ts';
import type { Performance } from '../audio/performanceTypes.ts';
import type { ScorePosition } from '../audio/scorePosition.ts';
import { add, rational } from '../audio/time.ts';
import type { MnxStructure } from '../model/mnx.ts';
import { barAt, barsOnly, tempoScaleAt, type Beat, type Estimate, type FollowScore, type Start } from '../follow/contract.ts';
import { FollowerLink } from '../follow/followerLink.ts';
import { PlayingTempo, type TempoSpread } from '../follow/playingTempo.ts';
import { playerEstimate } from '../playalong/keepUp.ts';
import { clamp, lastFrom } from '../playalong/layout.ts';
import type { Palette, Show } from '../playalong/painter.ts';
import { Rehearsal, type PlayerAction } from '../playalong/simulation.ts';
import { makeTimeline, type Timeline } from '../playalong/timeline.ts';
import { PlayAlongView } from '../playalong/view.ts';
import { Calibration, TapCalibration } from './calibration.ts';
import { keyIsOurs } from './keyScope.ts';
import type { FollowTray, Player } from './Player.ts';
import { MicrophoneFollower } from './microphoneFollower.ts';
import { screenWakeLock } from './screenWakeLock.ts';

export { LAG_RANGE } from '../follow/lag.ts';
export type PlayAlongMode = 'keep-up' | 'microphone' | 'simulated' | 'loopback';
export interface PlayAlongSettings extends Show {
  mode: PlayAlongMode;
  /** Show where the simulated player, or the synth in Loopback, truly is. */
  truth: boolean;
  /** Loopback: seconds the synth is heard late, as last calibrated; null until then. */
  lag: number | null;
  /** Microphone: seconds the microphone alone is late, as last calibrated; null until then. */
  micLag: number | null;
}
export const DEFAULT_PLAY_ALONG: Readonly<PlayAlongSettings> = Object.freeze({ mode: 'keep-up', truth: false, lag: null, micLag: null, colour: true, right: true, tracks: true, boxes: true });

const COLOURS = ['paper', 'ink', 'soft', 'line', 'beat', 'on', 'gold', 'cursor', 'truth', 'finger-0', 'finger-1', 'finger-2', 'finger-3', 'finger-4', 'finger-t'] as const;
const SHOWN = ['colour', 'right', 'tracks', 'boxes'] as const;
const ACTIONS: readonly (readonly [PlayerAction, string])[] = [['faster', 'Speed up'], ['slower', 'Slow down'], ['hesitate', 'Hesitate'], ['wrong', 'Wrong notes']];
/** A press that moves less than this (pixels) is not a drag. */
const SLOP = 4;
/** What can be a tap while the microphone is calibrated, and the end of one. */
const TAPPED = ['keydown', 'keyup', 'pointerdown'] as const;
const lower = (label: string) => label[0]!.toLowerCase() + label.slice(1);
/** Seconds the last frames of a fade are drawn for after everything has stopped. */
const LINGER = 2;
/** Quieter than this (dB) while the synth plays, the microphone is not hearing it. */
const UNHEARD = -65;
/** Seconds of playing before saying so, or that no notes are recognised. */
const HEARING_TAKES = 3;

@customElement('mnx-play-along')
export class PlayAlong extends LitElement {
  @property({ attribute: false }) document: MnxStructure | null = null;
  @property({ attribute: false }) settings: PlayAlongSettings = { ...DEFAULT_PLAY_ALONG };
  /** What plays the score, and where it is in it: the host's playback tray, which has the same document. */
  @property({ attribute: false }) player: Player | null = null;
  @state() private bpm = 0;
  /** How fast they have been playing, since listening began. */
  @state() private played: TempoSpread | null = null;
  @state() private problem = '';
  @state() private playing = false;
  @state() private loading = false;
  @state() private counting: { beat: number; of: number } | null = null;
  @state() private status = '';
  /** The status says more than which bar it is. */
  @state() private remark = false;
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
  @state() private dragging = false;
  /** A pointer down on the music: where, and, once it has moved, the beat that was under the cursor, the beat dragged to and whether the tray was playing. */
  private drag: { pointer: number; x: number; from: Beat; to: Beat | null; playing: boolean } | null = null;
  /** What `player.follow` was last set to say. */
  private offered = '';
  /** The loop as last heard of, so that only another one is news. */
  private looped = '';
  /** Microphone: where the next start is from. */
  private from = 0;
  @query('canvas') private canvas!: HTMLCanvasElement;
  @query('.probe') private probe!: HTMLElement;

  private view: PlayAlongView | null = null;
  private timeline: Timeline | null = null;
  private performance: Performance | null = null;
  private rehearsal: Rehearsal | null = null;
  private follower: FollowerLink | null = null;
  private microphone: MicrophoneFollower | null = null;
  /** Counts the times listening was started or stopped, so a late start knows it is not wanted. */
  private listening = 0;
  private measured = new PlayingTempo();
  /** Where each note of the score is, made when first wanted. */
  private beats: Map<string, Beat> | null = null;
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
    .notice { margin: 0; padding: 10px 16px; border-top: 1px solid var(--line); font-weight: 600; }
    .level { flex: 1 1 auto; display: inline-flex; align-items: center; gap: 8px; min-height: 44px; font-weight: 600; font-variant-numeric: tabular-nums; }
    .level meter { flex: 1 1 60px; max-width: 220px; height: 16px; }
    .level span { min-width: 3.6em; }
    .problem { margin: auto; max-width: 34rem; padding: 24px; }
    .notice, .bar, .tempo { flex: none; }
    .tempo { display: flex; flex-wrap: wrap; align-items: baseline; gap: 2px 18px; padding: 8px 16px 10px; border-top: 1px solid var(--line); font-variant-numeric: tabular-nums; color: var(--soft); }
    .tempo b { color: var(--ink); font-weight: 700; }
    .tempo span::before { content: ''; display: inline-block; width: 4px; height: 13px; margin-right: 6px; border-radius: 2px; background: var(--ink); vertical-align: -2px; }
    .tempo .target::before { background: #d99a10; }
    .tempo .you::before { width: 11px; height: 11px; border-radius: 50%; background: var(--you); vertical-align: -1px; }
    .scale { position: relative; flex: 1 1 100%; height: 16px; margin-top: 3px; }
    .scale::before { content: ''; position: absolute; inset: 7px 0; background: var(--line); }
    .scale i { position: absolute; top: 0; height: 16px; }
    .scale .spread { top: 4px; height: 8px; min-width: 4px; border-radius: 4px; background: var(--you); opacity: 0.4; }
    .scale .mean { top: 2px; width: 2px; height: 12px; margin-left: -1px; background: var(--you); }
    .scale .now { top: 2px; width: 12px; height: 12px; margin-left: -6px; border-radius: 50%; background: var(--you); box-shadow: 0 0 0 2px var(--paper); transition: left 0.25s; }
    .scale .mark { width: 4px; margin-left: -2px; border-radius: 2px; background: var(--ink); }
    .scale .mark.target { background: #d99a10; }
    .status { margin: 0; }
    .acts .status { flex: 1 1 320px; font-weight: 600; }
    .said { position: absolute; top: 8px; left: 50%; transform: translateX(-50%); width: max-content; max-width: calc(100% - 32px); box-sizing: border-box; padding: 6px 14px; border-radius: 16px; background: #f4b93a; color: #151515; font-weight: 600; text-align: center; pointer-events: none; }
    /* Which bar it is stands under the strings already: said only to who cannot see them. */
    .said.plain { width: 1px; height: 1px; padding: 0; overflow: hidden; clip-path: inset(50%); }
    .bar { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; padding: 8px 16px; }
    .top, .acts { background: #f4b93a; color: #151515; }
    button {
      font: 600 15px/1 Archivo, system-ui, sans-serif; min-height: 44px; padding: 0 13px; border: 2px solid currentColor; border-radius: 22px;
      background: transparent; color: inherit; cursor: pointer; touch-action: manipulation; display: inline-flex; align-items: center; justify-content: center;
    }
    button:focus-visible { outline: 3px solid #1a62c4; outline-offset: 2px; }
    button:disabled { opacity: 0.4; cursor: default; }
    .top button[aria-pressed='true'], .acts button[aria-pressed='true'] { background: #151515; color: #fff; border-color: #151515; }
    .seg { display: flex; flex: 1 1 250px; max-width: 420px; border: 2px solid #151515; border-radius: 10px; overflow: hidden; }
    .seg button { flex: 1; min-height: 40px; border: 0; border-radius: 0; white-space: nowrap; }
    .seg button:focus-visible { outline-offset: -4px; }
    .acts button { flex: 1 1 auto; padding: 0 10px; }
    .show { flex-wrap: wrap; }
    .group { display: inline-flex; align-items: center; gap: 6px; }
    @media (max-width: 480px) {
      .bar { padding: 6px 8px; gap: 6px; }
      .acts button { font-size: 14px; padding: 0 7px; }
      .seg button { font-size: 14px; padding: 0 4px; }
    }
    @media (max-height: 480px) {
      .stage { min-height: 120px; }
      .bar { padding-block: 4px; }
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
    if (this.hasUpdated) { this.sizes.observe(this.canvas); this.join(this.player); this.build(); }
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
    this.drop();
    // Keeping up, the music goes on into whatever the host shows next.
    if (this.settings.mode !== 'keep-up') this.player?.pause();
    this.leave(this.player);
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
    if (changed.has('player')) { this.leave(changed.get('player') as Player | null); this.join(this.player); }
    if (changed.has('document') || changed.has('player')) { this.read(); return; }
    if (this.view && this.bpm && this.view.bpm !== this.bpm) { this.view.bpm = this.bpm; this.view.draw(); }
    if (!changed.has('settings')) return;
    const before = changed.get('settings') as PlayAlongSettings | undefined;
    // The tray is ahead of the cursor by up to a frame, and it is the one the keys move.
    if (before?.mode !== this.settings.mode) { this.build(before?.mode === 'keep-up' ? this.player?.scorePosition?.ordinal : undefined); return; }
    if (SHOWN.some(key => before[key] !== this.settings[key])) this.display();
    this.wake();
  }

  // ── the tray ────────────────────────────────────────────────────────────
  private join(player: Player | null) {
    player?.addEventListener('playback-position', this.onPlayer);
    player?.addEventListener('performance-changed', this.onScore);
    player?.addEventListener('loop-changed', this.onLoop);
    this.looped = this.loopKey;
    this.offered = '';
  }
  private leave(player: Player | null | undefined) {
    player?.removeEventListener('playback-position', this.onPlayer);
    player?.removeEventListener('performance-changed', this.onScore);
    player?.removeEventListener('loop-changed', this.onLoop);
    if (player) player.follow = null;
  }
  /** The tray has the score, or an edit of it, a moment after this has. */
  private readonly onScore = () => { if (!this.playing) this.build(); };
  private get loopKey(): string { const loop = this.player?.loop; return loop ? `${loop.first}-${loop.last}` : ''; }
  private readonly onLoop = () => {
    if (this.loopKey === this.looped) return;
    this.looped = this.loopKey;
    // Other bars to listen for are a new start, from the first of them, as Listen is.
    if (this.settings.mode === 'microphone' && !this.calibration) this.startFrom(this.heardLoop?.first ?? this.bar);
  };
  private readonly onPlayer = () => {
    if (!this.timeline) return;
    const bpm = this.tempo;
    if (bpm !== this.bpm) {
      this.bpm = bpm;
      // The tempo is told to a follower at the start and never after, so a new one is a new start.
      if (this.settings.mode === 'microphone') this.startFrom(this.bar);
      else if (this.settings.mode === 'simulated') { this.pause(); this.build(this.bar); }
    }
    this.follow();
  };
  /** The tempo the tray's rate makes. */
  private get tempo() { return Math.round((this.timeline?.bpm ?? 0) * (this.player?.playback?.rate ?? 1)); }
  /** The tray plays the music, rather than somebody else. */
  private get tray() { return this.settings.mode === 'keep-up' || this.settings.mode === 'loopback'; }
  /** Say to the tray who is playing, when that has changed. */
  private offer() {
    const { player, timeline } = this;
    if (!player) return;
    const busy = this.calibration !== null, { mode } = this.settings, place = this.tray ? null : this.place;
    const said = JSON.stringify([!!timeline, mode, busy, timeline?.bpm, this.playing, place?.ordinal, String(place?.metricOffset.num), String(place?.metricOffset.den)]);
    if (said === this.offered) return;
    this.offered = said;
    const follow: FollowTray | null = timeline && {
      countIn: mode === 'keep-up' ? 'bar' : 'never', bpm: timeline.bpm, busy,
      ...(mode === 'loopback' ? { ready: async () => !!this.microphone || (!this.opening && await this.listen(this.playFrom, this.settings.lag)) } : {}),
      ...(this.tray ? {} : { lead: {
        playing: this.playing, place, synth: mode === 'simulated',
        play: mode === 'microphone' ? 'Listen' : 'Play', pause: mode === 'microphone' ? 'Stop listening' : 'Pause',
        loop: mode === 'microphone' ? 'Only these bars are listened for: play them again and the cursor goes back to the first.' : 'They start from the first of these bars.',
        toggle: () => { if (this.playing) this.pause(); else void this.play(); },
        stop: () => { this.pause(); this.build(0); },
        goTo: (bar: number) => { if (mode === 'microphone') this.startFrom(bar); else { this.rehearsal?.goTo(bar); this.follow(); } },
      } }),
    };
    player.follow = follow;
  }
  /** The beat of the bar the cursor is on, as the tray says places. */
  private get place(): ScorePosition | null {
    const { timeline, performance, view } = this;
    if (!timeline || !performance || !view) return null;
    const ordinal = this.bar, bar = timeline.bars[ordinal]!, measure = performance.measures[ordinal]!;
    const pulse = timeline.pulses[lastFrom(timeline.pulses, view.cursor.beat + 0.03)];
    const into = Math.max(0, (pulse?.from ?? bar.from) - bar.from);
    return { ordinal, metricOffset: add(measure.from, rational(BigInt(Math.round(into * 5760)), 23040n)) };
  }
  /** Where Play would start: the first bar of a loop, or the bar the tray is in. */
  private get playFrom(): Beat {
    const { player, timeline } = this;
    return timeline?.bars[player?.loop?.first ?? player?.scorePosition?.ordinal ?? 0]?.from ?? 0;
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
    this.timeline = this.performance = this.beats = null;
    if (this.document) {
      const compiled = compilePerformance(this.document);
      const made = compiled.ok ? makeTimeline(this.document, compiled.performance)
        : { ok: false as const, message: `This score's timing could not be worked out: ${compiled.diagnostics[0]?.message ?? 'unknown reason'}` };
      if (compiled.ok && made.ok) {
        this.performance = compiled.performance;
        this.timeline = made.timeline;
        this.bpm = this.tempo;
      } else if (!made.ok) this.problem = made.message;
    }
    this.build(this.player?.scorePosition?.ordinal ?? 0);
  }
  private drop() {
    this.letGo();
    this.stopListening();
    this.notice = '';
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
    this.display();
    const bars = this.timeline?.bars ?? [];
    bar = clamp(bar, 0, Math.max(0, bars.length - 1));
    this.view?.place(this.from = bars[bar]?.from ?? 0);
    if (this.view) { this.view.truth = null; this.view.prompt = 'Start again here'; }
    this.status = '';
    if (!this.timeline || !this.performance || !this.document) { this.offer(); return; }
    this.problem = '';
    if (this.settings.mode !== 'keep-up') this.player?.pause();
    // One place, whoever plays from it.
    if (!this.player?.playback?.wantsPlayback && this.player?.scorePosition && this.player.scorePosition.ordinal !== bar) this.player.seek(bar);
    if (this.settings.mode === 'simulated') this.rehearse(this.from);
    this.follow();
  }
  /** Open the microphone and start following from the bar about to be played. False: it could not, or is no longer wanted. */
  private async listen(from: Beat, lag: number | null): Promise<boolean> {
    const turn = ++this.listening, mine = () => this.listening === turn;
    this.notice = '';
    this.unmeasure();
    this.opening = this.loading = true;
    this.wake();
    try {
      const microphone = await MicrophoneFollower.open({ score: this.listened, from, bpm: this.bpm }, lag ?? 0, {
        estimate: estimate => { if (mine()) { this.receive(estimate); this.wake(); } },
        level: db => { if (mine()) { this.level = db; this.hearing.loudest = Math.max(db, this.hearing.loudest); } },
        stopped: reason => { if (mine()) { this.stopListening(); this.pause(); this.notice = reason; } },
      });
      if (!mine()) { microphone.close(); return false; }
      this.microphone = microphone;
      this.opening = false;
      if (microphone.cancelsEcho && this.settings.mode === 'loopback') this.notice = 'This browser is taking the speakers’ sound out of the microphone, so the follower may hear little.';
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
  private unmeasure() { this.measured = new PlayingTempo(); this.played = null; }
  /** What a follower says: to the picture, and the notes it heard to the measure of their tempo. */
  private receive(estimate: Estimate) {
    this.view?.receive(estimate);
    const heard = estimate.notes.filter(n => n.at !== undefined);
    if (!heard.length || !this.timeline) return;
    const beats = this.beats ??= new Map(this.timeline.notes.map(n => [n.id, n.beat]));
    for (const { id, at } of heard.sort((a, b) => a.at! - b.at!)) { const beat = beats.get(id); if (beat !== undefined) this.measured.add(beat, at!, tempoScaleAt(this.timeline, beat)); }
    this.played = this.measured.spread;
  }
  private rehearse(from: Beat) {
    this.clock = 0;
    this.unmeasure();
    this.follower?.dispose();
    const start: Start = { score: this.timeline!, from, bpm: this.bpm };
    this.follower = new FollowerLink(start, estimate => this.receive(estimate), message => { this.pause(); this.problem = `The follower stopped: ${message}`; });
    this.rehearsal = new Rehearsal(start, this.follower);
    this.auto = true;
    this.halted = false;
  }

  // ── playing ─────────────────────────────────────────────────────────────
  private async play() {
    if (this.playing || this.calibration || !this.timeline) return;
    if (this.tray) { await this.player?.play(); return; }
    if (this.settings.mode === 'microphone') {
      if (this.opening) return;
      if (this.player?.loop) this.startFrom(this.player.loop.first);
      if (await this.listen(this.from, this.settings.micLag)) this.playing = true;
      this.loading = false;
      this.follow();
      return;
    }
    if (this.rehearsal?.over) { this.rehearse(0); this.view?.place(0); }
    this.playing = true;
    this.wake();
    // A page that may not make a sound still shows the player.
    if (this.player?.layers?.synth ?? true) await this.plucker.unlock().catch(() => {});
  }
  private pause() {
    if (this.tray) this.player?.pause();
    else if (this.settings.mode === 'microphone') {
      // The place it had got to is where the next start is from.
      this.stopListening();
      this.playing = this.loading = false;
      this.startFrom(this.bar);
    } else { this.playing = false; this.plucker.hush(); }
    this.follow();
  }
  /** Whoever plays goes back or on a bar. */
  /** To the bar before or after (← →). */
  private step(bars: 1 | -1) {
    if (this.calibration || !this.timeline) return;
    if (this.rehearsal) { this.rehearsal.step(bars); this.follow(); return; }
    this.goTo((this.tray ? this.player?.scorePosition?.ordinal ?? 0 : this.bar) + bars);
  }
  /** Whoever plays goes to a bar, playing or not as before. A follower listening to them is not told; with the microphone it is a new start. */
  private goTo(bar: number) {
    if (this.calibration || !this.timeline) return;
    this.player?.goTo(clamp(bar, 0, this.timeline.bars.length - 1));
    this.follow();
  }

  // ── dragging the music ──────────────────────────────────────────────────
  private readonly onDown = (event: PointerEvent) => {
    if (!this.timeline || !this.view || this.calibration || this.drag || !event.isPrimary || event.button > 0) return;
    this.canvas.setPointerCapture(event.pointerId);
    this.drag = { pointer: event.pointerId, x: event.clientX, from: 0, to: null, playing: false };
  };
  private readonly onMove = (event: PointerEvent) => {
    const { drag, view, timeline } = this;
    if (!drag || !view || !timeline || event.pointerId !== drag.pointer) return;
    const pixels = event.clientX - drag.x;
    if (drag.to === null) {
      if (Math.abs(pixels) < SLOP) return;
      drag.from = view.cursor.beat;
      this.dragging = true;
      // The tray stops while its place is being chosen. Someone at the microphone plays on.
      drag.playing = this.tray && this.playing;
      if (drag.playing) this.player!.pause();
    }
    drag.to = view.dragged(drag.from, pixels);
    view.hold(drag.to, `Start from ${lower(this.barUnder(drag.to).label)}`);
    this.wake();
  };
  private barUnder(beat: Beat) { return this.timeline!.bars[barAt(this.timeline!.bars, beat + 0.03)]!; }
  /** To the start of the bar it was let go in; cancelled, back to where it was. */
  private readonly onUp = (event: PointerEvent) => {
    const { drag } = this;
    if (!drag || event.pointerId !== drag.pointer) return;
    if (drag.to !== null && event.type === 'pointerup' && this.timeline) this.goTo(this.barUnder(drag.to).ordinal);
    this.letGo();
    if (drag.playing && !document.hidden) void this.player?.play();
  };
  private letGo() {
    this.drag = null;
    this.dragging = false;
    this.view?.release();
    this.wake();
  }

  /** The bar the cursor is in, by its place in the performance. */
  get bar(): number {
    if (!this.timeline) return 0;
    // Keeping up, the cursor is the tray's place, a frame behind it at most.
    const tray = this.settings.mode === 'keep-up' ? this.player?.scorePosition?.ordinal : undefined;
    return tray === undefined ? barAt(this.timeline.bars, this.barStart) : Math.min(tray, this.timeline.bars.length - 1);
  }
  /** The start of the bar the cursor is in. */
  private get barStart(): Beat {
    const { timeline, view } = this;
    return timeline && view ? timeline.bars[barAt(timeline.bars, view.cursor.beat + 0.03)]!.from : 0;
  }
  /** The loop, when there is one to listen for. */
  private get heardLoop() {
    const loop = this.settings.mode === 'microphone' ? this.player?.loop : null;
    return loop && loop.last < this.timeline!.bars.length ? loop : null;
  }
  /** What there is to listen for: with the microphone, a loop's bars and no others. */
  private get listened(): FollowScore {
    const loop = this.heardLoop;
    return loop ? barsOnly(this.timeline!, loop.first, loop.last) : this.timeline!;
  }
  /** Microphone: a new start from a bar, or from a loop's first if it is outside it. Listening goes on if it was: the follower begins again there, and waits for the first note. */
  private startFrom(bar: number) {
    if (!this.timeline) return;
    const { bars } = this.timeline, loop = this.heardLoop;
    if (loop && (bar < loop.first || bar > loop.last)) bar = loop.first;
    this.from = bars[clamp(bar, 0, bars.length - 1)]!.from;
    this.view?.place(this.from);
    // The place is shared: the score, and the synth, are there too.
    if (this.player?.scorePosition?.ordinal !== barAt(bars, this.from + 0.03)) this.player?.seek(barAt(bars, this.from + 0.03));
    this.microphone?.restart({ score: this.listened, from: this.from, bpm: this.bpm });
    this.wake();
  }
  private act(action: PlayerAction) {
    this.rehearsal?.act(action);
    void this.play();
    this.follow();
  }
  private change(settings: Partial<PlayAlongSettings>) {
    this.settings = { ...this.settings, ...settings };
    this.dispatchEvent(new CustomEvent<PlayAlongSettings>('settings-change', { detail: this.settings, bubbles: true, composed: true }));
  }

  /** What the controls and the words under the music say. */
  private follow() {
    const playback = this.player?.playback;
    if (this.tray && playback) {
      const ended = this.playing && !playback.wantsPlayback && playback.state === 'stopped';
      this.playing = playback.wantsPlayback;
      this.loading = this.opening || playback.loading;
      if (ended && this.microphone) { this.stopListening(); this.view?.place(0); }
      const counting = playback.transport?.loop?.counting ?? null;
      if (counting?.beat !== this.counting?.beat || counting?.of !== this.counting?.of) this.counting = counting;
    }
    this.wakeLock?.want(this.playing || this.calibration !== null);
    this.offer();
    this.wake();
  }
  private readonly onVisibility = () => {
    if (!document.hidden) return;
    this.letGo();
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
    if (this.dragging) return;
    const onButton = event.composedPath()[0] instanceof HTMLButtonElement;
    if (event.key === ' ' && !onButton) { if (!event.repeat) this.player?.toggle(); }
    else if (event.key === 'ArrowLeft') this.step(-1);
    else if (event.key === 'ArrowRight') this.step(1);
    else if (event.key === 'Home') this.goTo(0);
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
    if (this.tray) {
      const { playback } = this.player ?? {}, own = playback && this.performance ? playerEstimate(timeline, this.performance, playback, now) : null;
      // While something listens, the cursor is the listener's: where the synth is goes only to the marker and the words.
      if (!this.microphone && own) view.receive(own);
      view.prompt = this.playing && !this.microphone ? null : 'Start again here';
      view.truth = this.microphone && this.settings.truth && own ? own.places[0]!.beat : null;
      if (this.microphone && this.playing && !this.loading && own) {
        this.hearing.played += dt;
        const off = (view.cursor.beat - own.places[0]!.beat) / own.places[0]!.beatsPerSecond;
        this.hearing.off += (off - this.hearing.off) * (Math.abs(off - this.hearing.off) > 1 ? 1 : Math.min(1, dt / 0.5));
      }
    } else if (this.rehearsal) {
      if (this.playing) this.clock += dt;
      time = this.clock;
      const { player } = this.rehearsal, loud = this.player?.masterVolume ?? 1;
      if (this.playing) this.rehearsal.tick(time, 0.06 + this.plucker.latency, pluck => {
        if (this.player?.layers?.synth ?? true) for (const n of pluck.notes) this.plucker.pluck(n.midi, pluck.time - time, n.seconds, n.loud * loud);
      });
      view.truth = this.settings.truth ? player.at(time) : null;
      view.prompt = 'Start again here';
      if (this.rehearsal.over) this.playing = false;
      if (this.halted !== player.halted) this.halted = player.halted;
      if (this.auto !== this.rehearsal.auto) this.auto = this.rehearsal.auto;
    }
    // A paused simulation stands still, cursor and all.
    if (this.tray || (this.playing && !this.opening)) view.frame(time, dt);
    else view.slide(dt);
    this.status = this.describe(view);
    this.remark = !/^(Bar|Counting) /.test(this.status);
    this.offer();
    if (this.playing || this.microphone || view.moving || now < this.drawUntil) this.request = requestAnimationFrame(this.onFrame);
  };
  private describe(view: PlayAlongView): string {
    const timeline = this.timeline!, { cursor } = view;
    if (this.drag && this.drag.to !== null) return `Let go to start from ${lower(this.barUnder(this.drag.to).label)}`;
    const bar = timeline.bars[barAt(timeline.bars, cursor.beat + 0.03)]!.label;
    if (this.settings.mode === 'loopback') return this.describeLoopback(view, bar);
    if (this.settings.mode === 'microphone') return this.describeMicrophone(view, bar);
    if (this.settings.mode === 'keep-up' && this.player?.sourceId !== 'synth' && !this.player?.scorePosition)
      return this.player?.playback?.mediaPhase === 'unmapped' ? 'This recording is not synced to the score, so the cursor cannot follow it. The synth in the mix can lead instead.' : 'The recording has music here that is not in the score';
    if (this.settings.mode === 'keep-up') return this.loading ? 'Getting the sound ready…' : this.counting ? `Counting in to ${lower(bar)}` : bar;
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
    if (!this.playing) return `Press Listen, then start from ${lower(bar)}.${this.settings.micLag === null ? ' Calibrate once for the best timing.' : ''}`;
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
  private display() {
    if (!this.view) return;
    this.view.source = this.source();
    this.view.show(this.timeline, this.settings);
  }
  /** What the drawn hand says: whose fingers these are. */
  private source(): string[] {
    const { colour, right, tracks, boxes } = this.settings;
    const source = (hand: 'left' | 'right') => {
      const known = this.timeline?.notes.filter(n => n[hand]) ?? [], guesses = known.filter(n => n.guessed[hand]).length;
      return !known.length ? '' : guesses === known.length ? 'guessed' : guesses ? 'partly guessed' : 'from the score';
    };
    const plucks = right ? source('right') : '', holds = colour || tracks || boxes ? source('left') : '';
    return plucks && plucks === holds ? [`Both hands ${holds}`] : [plucks && `Right hand ${plucks}`, holds && `Left hand ${holds}`].filter((line): line is string => !!line);
  }

  /** The song's tempo, the one aimed for, and theirs, on one scale. */
  private tempos(): TemplateResult {
    const song = this.timeline!.bpm, target = this.bpm, you = this.played, most = Math.max(song, target, you?.high ?? 0, you?.now ?? 0) * 1.08, at = (bpm: number) => `${(100 * bpm / most).toFixed(2)}%`, n = Math.round;
    return html`<div class="tempo" role="group" aria-label="Tempo, in beats a minute">
      <span class="song">Song <b>${n(song)}</b></span><span class="target">Target <b>${n(target)}</b></span>
      <span class="you">${this.settings.mode === 'microphone' ? 'You' : this.settings.mode === 'simulated' ? 'Player' : 'Heard'} ${you ? html`<b>${n(you.now)}</b> now. Average <b>${n(you.mean)}</b>, mostly <b>${n(you.low)}</b> to <b>${n(you.high)}</b>` : html`<b>–</b>`} bpm</span>
      <div class="scale" aria-hidden="true">
        ${you ? html`<i class="spread" style=${`left:${at(you.low)};width:${at(you.high - you.low)}`}></i><i class="mean" style=${`left:${at(you.mean)}`}></i><i class="now" style=${`left:${at(you.now)}`}></i>` : nothing}
        <i class="mark song" style=${`left:${at(song)}`}></i><i class="mark target" style=${`left:${at(target)}`}></i>
      </div>
    </div>`;
  }

  // ── the controls ────────────────────────────────────────────────────────
  private choice(value: PlayAlongMode, label: string) {
    return html`<button type="button" aria-pressed=${this.settings.mode === value} @click=${() => this.change({ mode: value })}>${label}</button>`;
  }
  private option(key: 'truth' | (typeof SHOWN)[number], label: string) {
    return html`<button type="button" aria-pressed=${this.settings[key]} @click=${() => this.change({ [key]: !this.settings[key] })}>${label}</button>`;
  }
  render() {
    const simulated = this.settings.mode === 'simulated', loopback = this.settings.mode === 'loopback', microphone = this.settings.mode === 'microphone', ready = this.timeline !== null && !this.calibration, lag = microphone ? this.settings.micLag : this.settings.lag;
    const title = this.timeline ? [`${this.timeline.title}: tab for ${this.timeline.bars.length} bars, with a cursor showing the place`, ...this.source(),
      ...(this.settings.colour ? ['Left hand colours: 1 index, red; 2 middle, blue; 3 ring, green; 4 little, orange; T thumb, purple; open strings, grey'] : [])].join('. ') : 'No score';
    const status = html`<p class="status">${this.status}</p>`;
    return html`
      <span class="probe" hidden></span>
      <div class="bar top">
        <div class="seg" role="group" aria-label="What to follow">${this.choice('keep-up', 'Keep up')}${this.choice('microphone', 'Microphone')}${this.choice('loopback', 'Loopback')}${this.choice('simulated', 'Simulated')}</div>
        <span class="group show" role="group" aria-label="What to show">${this.option('colour', 'Colour')}${this.option('right', 'Right fingers')}${this.option('tracks', 'Finger tracks')}${this.option('boxes', 'Chord boxes')}</span>
      </div>
      <div class=${`stage${ready ? ' ready' : ''}${this.dragging ? ' dragging' : ''}`}>
        <canvas role="img" aria-label=${title} @pointerdown=${this.onDown} @pointermove=${this.onMove} @pointerup=${this.onUp} @pointercancel=${this.onUp}></canvas>
        ${this.counting ? html`<div class="count"><b>${this.counting.beat}</b></div>` : nothing}
        ${loopback || microphone || simulated ? nothing : html`<p class=${`status said${this.dragging || this.remark ? '' : ' plain'}`}>${this.status}</p>`}
        ${this.problem ? html`<p class="problem" role="alert">${this.problem}</p>` : nothing}
      </div>
      ${this.notice ? html`<p class="notice" role="alert">${this.notice}</p>` : nothing}
      ${this.timeline && this.settings.mode !== 'keep-up' ? this.tempos() : nothing}
      ${loopback || microphone ? html`<div class="bar acts">${status}
        <label class="level">Microphone <meter min="-80" max="0" low="-65" high="-50" optimum="-20" .value=${this.level ?? -80}></meter> <span>${this.level === null ? 'off' : `${Math.round(this.level)} dB`}</span></label>
        ${microphone ? nothing : html`<button type="button" ?disabled=${this.level === null || this.calibration !== null} @click=${() => { this.pause(); this.stopListening(); this.wake(); }}>Stop listening</button>`}
        <button type="button" ?disabled=${!this.timeline} title=${microphone ? 'Measure how late the microphone hears you, and allow for it' : 'Measure how late the microphone hears the synth, and allow for it'}
          @click=${() => { if (this.calibration) { this.stopListening(); this.follow(); } else void this.calibrate(); }}>${this.calibration ? 'Cancel' : lag === null ? 'Calibrate' : `Calibrate (${lag.toFixed(2)} s)`}</button>
        ${microphone ? nothing : this.option('truth', 'Show true place')}
      </div>` : nothing}
      ${simulated ? html`<div class="bar acts" role="group" aria-label="Make the simulated player do something">${status}
        <button type="button" ?disabled=${!ready} aria-pressed=${this.auto} @click=${() => { if (this.auto) this.act('steady'); else { this.rehearsal?.demo(this.clock); void this.play(); } }}>Demo</button>
        ${ACTIONS.map(([action, label]) => html`<button type="button" ?disabled=${!ready} @click=${() => this.act(action)}>${label}</button>`)}
        <button type="button" ?disabled=${!ready} @click=${() => this.act(this.halted ? 'carry' : 'stop')}>${this.halted ? 'Carry on' : 'Stop playing'}</button>
        ${this.option('truth', 'Show true place')}
      </div>` : nothing}`;
  }
}
declare global { interface HTMLElementTagNameMap { 'mnx-play-along': PlayAlong } }
