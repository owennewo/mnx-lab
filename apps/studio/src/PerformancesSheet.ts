// The Performances sheet: what was played on this piece with the microphone in
// Follow, latest first. Each is listened to here, pinned to keep it, or deleted;
// the rest go after 30 days (worker/library/performances.ts).
import { LitElement, css, html, nothing, type PropertyValues } from 'lit';
import { customElement, property, state } from 'lit/decorators.js';
import type { LibraryClient, LibraryPerformance } from '../../../src/storage/libraryClient.ts';

const cross = html`<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M6 6l12 12M18 6L6 18"></path></svg>`;
const when = new Intl.DateTimeFormat(undefined, { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
const length = (seconds: number) => `${Math.floor(Math.round(seconds) / 60)}:${String(Math.round(seconds) % 60).padStart(2, '0')}`;
const daysLeft = (until: string) => Math.max(1, Math.ceil((Date.parse(until) - Date.now()) / 86400000));

@customElement('mnx-studio-performances')
export class PerformancesSheet extends LitElement {
  @property({ attribute: false }) client!: LibraryClient;
  @property({ attribute: false }) pieceId = '';
  /** Changes when there is another to show. */
  @property({ attribute: false }) latest = 0;
  @state() private performances: LibraryPerformance[] | null = null;
  @state() private error = '';
  @state() private busy = '';
  @state() private removing = '';
  private generation = 0;

  static styles = css`
    :host { box-sizing: border-box; display: flex; flex-direction: column; width: 380px; max-width: 100%; height: 100%; border-left: 1px solid var(--line); background: light-dark(oklch(0.975 0.003 60), oklch(0.2 0.004 60)); color: var(--ink); overflow-y: auto; }
    header { display: flex; align-items: center; gap: 10px; padding: 14px 18px 10px; }
    header b { font-weight: 600; font-size: 15px; flex: 1; }
    button { font: inherit; font-size: 13px; color: inherit; background: transparent; border: 1px solid var(--line); border-radius: 3px; padding: 6px 10px; min-height: 32px; cursor: pointer; }
    button.plain { color: var(--ink-dim); border: 0; padding: 4px; min-height: 0; display: inline-flex; }
    button[aria-pressed='true'] { background: var(--ink); color: light-dark(#fff, #17181b); border-color: var(--ink); }
    button:disabled { opacity: 0.5; cursor: default; }
    button:focus-visible { outline: 2px solid var(--accent); outline-offset: 1px; }
    p { margin: 0; padding: 0 18px 14px; color: var(--ink-dim); font-size: 13px; line-height: 1.5; }
    .error { color: light-dark(#a12121, #ffb4ab); }
    ul { list-style: none; margin: 0; padding: 0; }
    li { display: grid; gap: 8px; padding: 12px 18px; border-top: 1px solid var(--line); font-size: 13px; }
    audio { width: 100%; height: 36px; }
    .row { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }
    .row span { flex: 1; color: var(--ink-dim); }
    .row b { flex: 1; font-weight: 600; }
  `;

  protected updated(changed: PropertyValues<this>) {
    if (changed.has('pieceId') || changed.has('latest')) void this.load();
  }
  private async load() {
    const generation = ++this.generation;
    try {
      const { performances } = await this.client.performances(this.pieceId);
      if (generation === this.generation) { this.performances = performances; this.error = ''; }
    } catch (error) { if (generation === this.generation) this.error = this.said(error); }
  }
  private said(error: unknown) { return `Performances could not be reached. ${error instanceof Error ? error.message : ''}`; }
  private async change(id: string, act: () => Promise<unknown>) {
    this.busy = id;
    try { await act(); this.removing = ''; await this.load(); }
    catch (error) { this.error = this.said(error); }
    finally { this.busy = ''; }
  }
  private item(p: LibraryPerformance) {
    const name = when.format(new Date(p.played_at)), pinned = p.expires_at === null, busy = this.busy === p.id;
    return html`<li>
      <div class="row"><b>${name}</b>${length(p.duration_s)}</div>
      <audio controls preload="none" src=${this.client.performanceUrl(p.id)} aria-label=${`Performance of ${name}`}></audio>
      ${this.removing === p.id
        ? html`<div class="row"><span>Delete it for good?</span><button type="button" ?disabled=${busy} @click=${() => void this.change(p.id, () => this.client.deletePerformance(p.id))}>Delete</button>
            <button type="button" ?disabled=${busy} @click=${() => (this.removing = '')}>Keep</button></div>`
        : html`<div class="row"><span>${pinned ? 'Kept until you delete it' : `Goes in ${daysLeft(p.expires_at!)} ${daysLeft(p.expires_at!) === 1 ? 'day' : 'days'}`}</span>
            <button type="button" aria-pressed=${pinned} ?disabled=${busy} @click=${() => void this.change(p.id, () => this.client.pinPerformance(p.id, !pinned))}>${pinned ? 'Pinned' : 'Pin'}</button>
            <button type="button" ?disabled=${busy} aria-label=${`Delete performance of ${name}`} @click=${() => (this.removing = p.id)}>Delete</button></div>`}
    </li>`;
  }
  render() {
    return html`
      <header><b>Performances</b><button class="plain" type="button" aria-label="Close performances" @click=${() => this.dispatchEvent(new CustomEvent('close'))}>${cross}</button></header>
      <p>What you play in Follow with the microphone is saved here for 30 days, if it is longer than about ten seconds. Pin one to keep it.</p>
      ${this.error ? html`<p class="error" role="alert">${this.error}</p>` : nothing}
      ${this.performances === null ? (this.error ? nothing : html`<p role="status">Loading…</p>`)
        : this.performances.length ? html`<ul>${this.performances.map(p => this.item(p))}</ul>` : html`<p>Nothing yet.</p>`}`;
  }
}
declare global { interface HTMLElementTagNameMap { 'mnx-studio-performances': PerformancesSheet } }
