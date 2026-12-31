/**
 * <mnx-follow-panel> — what is said and done about whoever is playing along, over the footer whichever view is
 * showing (docs/play-along.md): where they are in words, the tempos, the microphone, calibration, and the simulated
 * player's orders. Nothing at all while the reader keeps up with the footer, which says it.
 */
import { LitElement, css, html, nothing, type PropertyValues, type TemplateResult } from 'lit';
import { customElement, property } from 'lit/decorators.js';
import type { PlayerAction } from '../playalong/simulation.ts';
import type { FollowSession } from './followSession.ts';

const ACTIONS: readonly (readonly [PlayerAction, string])[] = [['faster', 'Speed up'], ['slower', 'Slow down'], ['hesitate', 'Hesitate'], ['wrong', 'Wrong notes']];

@customElement('mnx-follow-panel')
export class FollowPanel extends LitElement {
  @property({ attribute: false }) session: FollowSession | null = null;
  private readonly onChange = () => this.requestUpdate();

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
    .notice { margin: 0; padding: 10px 16px; border-top: 1px solid var(--line); font-weight: 600; }
    .level { flex: 1 1 auto; display: inline-flex; align-items: center; gap: 8px; min-height: 44px; font-weight: 600; font-variant-numeric: tabular-nums; }
    .level meter { flex: 1 1 60px; max-width: 220px; height: 16px; }
    .level span { min-width: 3.6em; }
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
    .acts { background: #f4b93a; color: #151515; }
    button {
      font: 600 15px/1 Archivo, system-ui, sans-serif; min-height: 44px; padding: 0 13px; border: 2px solid currentColor; border-radius: 22px;
      background: transparent; color: inherit; cursor: pointer; touch-action: manipulation; display: inline-flex; align-items: center; justify-content: center;
    }
    button:focus-visible { outline: 3px solid #1a62c4; outline-offset: 2px; }
    button:disabled { opacity: 0.4; cursor: default; }
    .acts button[aria-pressed='true'] { background: #151515; color: #fff; border-color: #151515; }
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
  disconnectedCallback() { this.session?.removeEventListener('change', this.onChange); super.disconnectedCallback(); }
  protected willUpdate(changed: PropertyValues<this>) {
    if (changed.has('session')) {
      changed.get('session')?.removeEventListener('change', this.onChange);
      if (this.isConnected) this.session?.addEventListener('change', this.onChange);
    }
  }

  /** The song's tempo, the one aimed for, and theirs, on one scale. */
  private tempos(session: FollowSession): TemplateResult {
    const song = session.timeline!.bpm, target = session.bpm, you = session.played, most = Math.max(song, target, you?.high ?? 0, you?.now ?? 0) * 1.08, at = (bpm: number) => `${(100 * bpm / most).toFixed(2)}%`, n = Math.round;
    return html`<div class="tempo" role="group" aria-label="Tempo, in beats a minute">
      <span class="song">Song <b>${n(song)}</b></span><span class="target">Target <b>${n(target)}</b></span>
      <span class="you">${session.settings.mode === 'microphone' ? 'You' : session.settings.mode === 'simulated' ? 'Player' : 'Heard'} ${you ? html`<b>${n(you.now)}</b> now. Average <b>${n(you.mean)}</b>, mostly <b>${n(you.low)}</b> to <b>${n(you.high)}</b>` : html`<b>–</b>`} bpm</span>
      <div class="scale" aria-hidden="true">
        ${you ? html`<i class="spread" style=${`left:${at(you.low)};width:${at(you.high - you.low)}`}></i><i class="mean" style=${`left:${at(you.mean)}`}></i><i class="now" style=${`left:${at(you.now)}`}></i>` : nothing}
        <i class="mark song" style=${`left:${at(song)}`}></i><i class="mark target" style=${`left:${at(target)}`}></i>
      </div>
    </div>`;
  }

  private truth(session: FollowSession) {
    return html`<button type="button" aria-pressed=${session.settings.truth} @click=${() => session.change({ truth: !session.settings.truth })}>Show true place</button>`;
  }
  render() {
    const { session } = this;
    if (!session?.active) return nothing;
    const { settings, timeline } = session, simulated = settings.mode === 'simulated', microphone = settings.mode === 'microphone', ready = timeline !== null && !session.calibration, lag = microphone ? settings.micLag : settings.lag;
    const status = html`<p class="status">${session.status}</p>`;
    return html`
      ${session.notice ? html`<p class="notice" role="alert">${session.notice}</p>` : nothing}
      ${timeline && settings.mode !== 'keep-up' ? this.tempos(session) : nothing}
      ${microphone || settings.mode === 'loopback' ? html`<div class="bar acts">${status}
        <label class="level">Microphone <meter min="-80" max="0" low="-65" high="-50" optimum="-20" .value=${session.level ?? -80}></meter> <span>${session.level === null ? 'off' : `${Math.round(session.level)} dB`}</span></label>
        ${microphone ? nothing : html`<button type="button" ?disabled=${session.level === null || session.calibration !== null} @click=${() => session.hush()}>Stop listening</button>`}
        <button type="button" ?disabled=${!timeline} title=${microphone ? 'Measure how late the microphone hears you, and allow for it' : 'Measure how late the microphone hears the synth, and allow for it'}
          @click=${() => session.calibration ? session.hush() : void session.calibrate()}>${session.calibration ? 'Cancel' : lag === null ? 'Calibrate' : `Calibrate (${lag.toFixed(2)} s)`}</button>
        ${microphone ? nothing : this.truth(session)}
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
