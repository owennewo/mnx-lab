/**
 * <mnx-follow-panel> — what is said and done about whoever is playing along, over the footer whichever view is
 * showing (docs/play-along.md): the tempos; how to calibrate, while it is done; and, for the two ways that are tests,
 * where they are in words and the buttons. Nothing at all while the reader keeps up with the footer, which says it,
 * nor with the microphone until it listens: the score shows where they are. And when a take has stopped, what to do with it.
 */
import { LitElement, css, html, nothing, type PropertyValues, type TemplateResult } from 'lit';
import { customElement, property, query, state } from 'lit/decorators.js';
import { pace } from '../follow/playingTempo.ts';
import type { PlayerAction } from '../playalong/simulation.ts';
import type { FollowSession, TakeOver } from './followSession.ts';

const ACTIONS: readonly (readonly [PlayerAction, string])[] = [['faster', 'Speed up'], ['slower', 'Slow down'], ['hesitate', 'Hesitate'], ['wrong', 'Wrong notes']];

@customElement('mnx-follow-panel')
export class FollowPanel extends LitElement {
  @property({ attribute: false }) session: FollowSession | null = null;
  /** The host plays takes itself, by the footer's button, so the strip does not. */
  @property({ type: Boolean }) hostPlays = false;
  /** The last take's sound, for Play back, and what it was made from. */
  private sound: { of: Blob; url: string } | null = null;
  @state() private sounding = false;
  @query('audio') private audio!: HTMLAudioElement | null;
  private readonly onChange = () => this.requestUpdate();
  /** The music and the take are not to play over each other. */
  private readonly onPlayer = () => { if (this.sounding && this.session?.player?.playback?.wantsPlayback) this.audio?.pause(); };

  static styles = css`
    :host {
      --paper: light-dark(#fff, #17181b);
      --ink: light-dark(#151515, #f3f1ec);
      --soft: light-dark(#5a5a5a, #b4b1aa);
      --line: light-dark(#b9b9b9, #5b5d63);
      --you: light-dark(#1a62c4, #79b0ff);
      display: block;
      background: var(--paper);
      color: var(--ink);
      font: 500 15px/1.35 Archivo, system-ui, sans-serif;
    }
    :host([hidden]) { display: none; }
    .pace { flex: 1 1 100%; font-size: 22px; line-height: 1.2; }
    .tempo .pace::before { content: none; }
    .tempo .beat { flex: 1 1 100%; color: var(--ink); font-weight: 600; }
    .tempo .beat::before { width: 11px; height: 11px; border-radius: 50%; vertical-align: -1px; background: light-dark(#3aa35b, #4fbf74); }
    .tempo .beat.off::before { background: light-dark(#f4b93a, #c48d14); }
    .tempo .beat.quiet::before { background: light-dark(#8b8d92, #9a9ca2); }
    .take { border-top: 1px solid var(--line); }
    .take p { margin: 0; flex: 1 1 220px; }
    .take p b { font-weight: 700; }
    .take button { min-height: 40px; }
    .take button.plain { border-color: transparent; padding: 0 8px; }
    ::slotted([slot='result']) { padding: 0 16px 12px; max-height: 45vh; overflow: auto; }
    .notice { margin: 0; padding: 10px 16px; border-top: 1px solid var(--line); font-weight: 600; }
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
    .bar { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; padding: 8px 16px; }
    .acts { border-top: 1px solid var(--line); }
    button {
      font: 600 15px/1 Archivo, system-ui, sans-serif; min-height: 44px; padding: 0 13px; border: 2px solid currentColor; border-radius: 22px;
      background: transparent; color: inherit; cursor: pointer; touch-action: manipulation; display: inline-flex; align-items: center; justify-content: center;
    }
    button:focus-visible { outline: 3px solid #1a62c4; outline-offset: 2px; }
    button:disabled { opacity: 0.4; cursor: default; }
    .acts button[aria-pressed='true'] { background: var(--ink); color: var(--paper); border-color: var(--ink); }
    .acts button { flex: 1 1 auto; padding: 0 10px; }
    @media (max-width: 480px) {
      .bar { padding: 6px 8px; gap: 6px; }
      .acts button { font-size: 14px; padding: 0 7px; }
    }
    @media (max-height: 480px) {
      .bar { padding-block: 4px; }
    }
  `;

  connectedCallback() { super.connectedCallback(); this.session?.addEventListener('change', this.onChange); }
  disconnectedCallback() { this.session?.removeEventListener('change', this.onChange); this.listenTo(null); this.release(); super.disconnectedCallback(); }
  protected willUpdate(changed: PropertyValues<this>) {
    if (changed.has('session')) {
      changed.get('session')?.removeEventListener('change', this.onChange);
      if (this.isConnected) this.session?.addEventListener('change', this.onChange);
    }
  }

  protected updated() { this.listenTo(this.session?.player ?? null); }
  private heardPlayer: EventTarget | null = null;
  private listenTo(player: EventTarget | null) {
    if (player === this.heardPlayer) return;
    this.heardPlayer?.removeEventListener('playback-position', this.onPlayer);
    (this.heardPlayer = player)?.addEventListener('playback-position', this.onPlayer);
  }
  private release() { if (this.sound) URL.revokeObjectURL(this.sound.url); this.sound = null; this.sounding = false; }

  /** The song's tempo, the one aimed for, and theirs, on one scale. */
  private tempos(session: FollowSession): TemplateResult {
    const song = session.timeline!.bpm, target = session.bpm, you = session.played, most = Math.max(song, target, you?.high ?? 0, you?.now ?? 0) * 1.08, at = (bpm: number) => `${(100 * bpm / most).toFixed(2)}%`, n = Math.round, heard = this.heard(session);
    return html`<div class="tempo" role="group" aria-label="Tempo, in beats a minute">
      ${session.settings.mode === 'microphone' && you && !heard && !(session.beat?.mood === 'quiet' && session.beat.pace === null) ? html`<b class="pace">${pace(you.now, target)}</b>` : nothing}
      ${session.beat ? html`<span class="beat ${session.beat.mood}">${this.beat(session.beat)}</span>` : nothing}
      <span class="song">Song <b>${n(song)}</b></span><span class="target">Target <b>${n(target)}</b></span>
      <span class="you">${session.settings.mode === 'microphone' ? 'You' : session.settings.mode === 'simulated' ? 'Player' : 'Heard'}${heard ? `: ${heard}` : html` ${you ? html`<b>${n(you.now)}</b> now. Average <b>${n(you.mean)}</b>, mostly <b>${n(you.low)}</b> to <b>${n(you.high)}</b> bpm` : html`<b>–</b> bpm`}`}</span>
      <div class="scale" aria-hidden="true">
        ${you ? html`<i class="spread" style=${`left:${at(you.low)};width:${at(you.high - you.low)}`}></i><i class="mean" style=${`left:${at(you.mean)}`}></i><i class="now" style=${`left:${at(you.now)}`}></i>` : nothing}
        <i class="mark song" style=${`left:${at(song)}`}></i><i class="mark target" style=${`left:${at(target)}`}></i>
      </div>
    </div>`;
  }

  /** How they are keeping the beat, in words. */
  private beat({ mood, gap, pace }: NonNullable<FollowSession['beat']>) {
    return mood === 'on' ? 'On the beat' : mood === 'off' ? (gap > 0 ? 'Behind the beat' : 'Ahead of the beat: ease off')
      : pace === null ? 'The beat is waiting. Play steadily and it comes back.' : `Too ${pace > 1 ? 'fast: ease off' : 'slow: pick it up'} and the beat comes back.`;
  }
  /** Said in the place of their tempo when there is something about the microphone to know instead. */
  private heard(session: FollowSession): string | null {
    if (session.settings.mode !== 'microphone') return null;
    return session.opening ? 'getting the microphone ready…' : session.counting ? 'start after the count' : session.silent ? 'no sound from the microphone' : session.playing && !session.played ? 'listening' : null;
  }

  /** The take that has just stopped: how it went, and what to do with it. */
  private take(session: FollowSession, over: TakeOver) {
    const { performance, state } = over, seconds = performance && Math.round(performance.seconds);
    if (performance?.file !== this.sound?.of) { this.release(); if (performance) this.sound = { of: performance.file, url: URL.createObjectURL(performance.file) }; }
    const word = !performance ? (over.finishing ? 'Finishing your take…' : '') : state === 'saving' ? 'Saving…' : state === 'saved' ? 'Saved.' : state === 'waiting' ? 'Kept in this browser, to be saved when the library can be reached.' : 'It could not be saved.';
    return html`<div class="bar take" role="group" aria-label="Your last take">
      <p role="status">${over.why} ${seconds === null ? nothing : html`<b>${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}</b>`} ${!over.pace ? '' : over.pace === 'On tempo' ? 'On tempo.' : `${over.pace} on average.`} ${word}</p>
      ${performance && !this.hostPlays ? html`<audio src=${this.sound!.url} @play=${() => { session.player?.pause(); this.sounding = true; }} @pause=${() => (this.sounding = false)} @ended=${() => (this.sounding = false)}></audio>
        <button type="button" @click=${() => { if (this.sounding) this.audio?.pause(); else void this.audio?.play().catch(() => {}); }}>${this.sounding ? 'Pause' : 'Play back'}</button>` : nothing}
      ${performance ? html`<button type="button" @click=${() => session.deleteTake()}>Delete</button>` : nothing}
      ${this.undo(session)}
      <button type="button" @click=${() => { this.audio?.pause(); session.dispatchEvent(new CustomEvent<number>('record-again', { detail: over.from })); }}>Record again</button>
      <button type="button" class="plain" aria-label="Close" @click=${() => session.putAway()}>✕</button>
    </div>
    <slot name="result"></slot>`;
  }
  private undo(session: FollowSession) { return session.dropped ? html`<button type="button" @click=${() => session.undo()}>Undo</button>` : nothing; }

  private truth(session: FollowSession) {
    return html`<button type="button" aria-pressed=${session.settings.truth} @click=${() => session.change({ truth: !session.settings.truth })}>Show true place</button>`;
  }
  render() {
    const { session } = this;
    if (!session) return nothing;
    if (!session.over?.performance) this.release();
    const take = session.over ? this.take(session, session.over) : session.dropped ? html`<div class="bar take"><p role="status">Take thrown away.</p>${this.undo(session)}</div>` : nothing;
    if (!session.active) return take;
    const { settings, timeline, calibration } = session, { mode } = settings, simulated = mode === 'simulated', ready = timeline !== null && !calibration;
    const status = html`<p class="status">${session.status}</p>`;
    // Nothing until there is something to say: with the microphone, that is once it listens.
    const tempos = mode === 'microphone' ? !calibration && (session.playing || session.opening) : mode !== 'keep-up';
    return html`${take}
      ${session.notice ? html`<p class="notice" role="alert">${session.notice}</p>` : nothing}
      ${timeline && tempos ? this.tempos(session) : nothing}
      ${calibration ? html`<div class="bar acts">${status}<button type="button" @click=${() => session.hush()}>Cancel</button></div>`
        : mode === 'loopback' ? html`<div class="bar acts">${status}
        <button type="button" ?disabled=${session.level === null} @click=${() => session.hush()}>Stop listening</button>${this.truth(session)}
      </div>` : nothing}
      ${simulated ? html`<div class="bar acts" role="group" aria-label="Make the simulated player do something">${status}
        <button type="button" ?disabled=${!ready} aria-pressed=${session.auto} @click=${() => session.demo()}>Demo</button>
        ${ACTIONS.map(([action, label]) => html`<button type="button" ?disabled=${!ready} @click=${() => session.act(action)}>${label}</button>`)}
        <button type="button" ?disabled=${!ready} @click=${() => session.act(session.halted ? 'carry' : 'stop')}>${session.halted ? 'Carry on' : 'Stop playing'}</button>
        ${this.truth(session)}
      </div>` : nothing}`;
  }
}
declare global { interface HTMLElementTagNameMap { 'mnx-follow-panel': FollowPanel } }
