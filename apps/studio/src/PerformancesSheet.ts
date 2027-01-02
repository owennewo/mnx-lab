// The takes in the Play or record panel (PlayPanel.ts): what was recorded on this piece, latest first. A press loads one,
// and the footer's button plays it; the one loaded says how it went, and is pinned to keep it, or deleted.
// The rest go after 30 days (worker/library/performances.ts).
import { LitElement, css, html, nothing, type PropertyValues, type TemplateResult } from 'lit';
import { customElement, property, state } from 'lit/decorators.js';
import type { MnxStructure } from '../../../src/model/mnx.ts';
import { LibraryRequestError, type LibraryClient } from '../../../src/storage/libraryClient.ts';
import type { Assessor, NamedBar, OriginalRecording, Scored } from './assessments.ts';
import { rowStyles } from './loadRow.ts';
import './TakeResult.ts';
import type { Take } from './takes.ts';

const otherwise = (a: unknown, b: unknown) => JSON.stringify(a) !== JSON.stringify(b);

const when = new Intl.DateTimeFormat(undefined, { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
const length = (seconds: number) => `${Math.floor(Math.round(seconds) / 60)}:${String(Math.round(seconds) % 60).padStart(2, '0')}`;
/** How many takes show before the rest are asked for. */
const FEW = 5;
const daysLeft = (until: string) => Math.max(1, Math.ceil((Date.parse(until) - Date.now()) / 86400000));

@customElement('mnx-studio-performances')
export class PerformancesSheet extends LitElement {
  @property({ attribute: false }) client!: LibraryClient;
  @property({ attribute: false }) pieceId = '';
  /** Changes when there is another to show. */
  @property({ attribute: false }) latest = 0;
  /** Takes played on this page, which the library may not have, or not yet. */
  @property({ attribute: false }) fresh: readonly Take[] = [];
  /** What is loaded: one of these, or something else (PlayPanel.ts). */
  @property() loaded = '';
  /** The take the page can bring back once it is deleted, so nobody is asked first. */
  @property({ attribute: false }) undoable: string | null = null;
  /** The slider for how loud a recording is. */
  @property({ attribute: false }) level: (label: string) => TemplateResult = () => html``;
  /** Older ones are behind a button, until they are asked for. */
  @state() private all = false;
  /** The piece's recordings, the one its owner plays first, and its score: what a take is judged against. */
  @property({ attribute: false, hasChanged: otherwise }) recordings: readonly OriginalRecording[] = [];
  @property({ attribute: false }) document: MnxStructure | null = null;
  /** The score's bars as they are performed. */
  @state({ hasChanged: otherwise }) private bars: readonly NamedBar[] = [];
  @state() private scored: ReadonlyMap<string, Scored> = new Map();
  /** What is being worked out, for the person waiting. */
  @state() private working = '';
  private assessor: Assessor | null = null;
  private turn = 0;
  @state() private performances: Take[] | null = null;
  @state() private error = '';
  @state() private busy = '';
  @state() private removing = '';
  private generation = 0;

  static styles = [rowStyles, css`
    :host { display: block; color: var(--ink); }
    .row button, .more { font: inherit; font-size: 13px; color: inherit; background: transparent; border: 1px solid var(--line); border-radius: 3px; padding: 6px 10px; min-height: 32px; cursor: pointer; }
    .row button[aria-pressed='true'] { background: var(--ink); color: light-dark(#fff, #17181b); border-color: var(--ink); }
    .row button:disabled { opacity: 0.5; cursor: default; }
    button:focus-visible { outline: 2px solid var(--accent); outline-offset: 1px; }
    p { margin: 0; padding: 0 18px 14px; color: var(--ink-dim); font-size: 13px; line-height: 1.5; }
    p[role='status'], p.error { padding-top: 8px; }
    .more { margin: 4px 18px 8px; }
    .error { color: light-dark(#a12121, #ffb4ab); }
    ul { list-style: none; margin: 0; padding: 0; }
    .row { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }
    .row span { flex: 1; color: var(--ink-dim); }
    li p { padding: 0; }
  `];

  protected updated(changed: PropertyValues<this>) {
    if (changed.has('document')) void this.readBars();
    if (changed.has('pieceId')) { this.scored = new Map(); this.performances = null; this.all = false; }
    if (changed.has('pieceId') || changed.has('latest')) void this.load();
    else if (changed.has('fresh') || changed.has('recordings') || (changed as Map<PropertyKey, unknown>).has('bars')) void this.score();
  }
  disconnectedCallback() { super.disconnectedCallback(); this.assessor?.close(); this.assessor = null; }
  connectedCallback() { super.connectedCallback(); if (this.hasUpdated) void this.score(); }
  private async readBars() {
    const { document } = this, { barsOf } = await import('./assessments.ts'), bars = await barsOf(document);
    if (document === this.document) this.bars = bars;
  }
  /** What the library has, and before them what it has not. */
  private get takes(): readonly Take[] {
    const kept = this.performances ?? [], known = new Map(this.fresh.map(t => [t.id, t]));
    return [...this.fresh.filter(t => !kept.some(p => p.id === t.id)), ...kept.map(p => ({ ...p, ...(known.get(p.id)?.file ? { file: known.get(p.id)!.file } : {}) }))]
      .sort((a, b) => Date.parse(b.played_at) - Date.parse(a.played_at));
  }
  /** Stars for each, latest first. Another call takes over from one still going. */
  private async score() {
    this.assessor?.close();
    this.assessor = null;
    this.working = '';
    if (!this.isConnected || !this.takes.length || !this.bars.length) return;
    const turn = ++this.turn, { Assessor } = await import('./assessments.ts');
    if (turn !== this.turn || !this.isConnected) return;
    const assessor = this.assessor = new Assessor(this.client, this.pieceId), mine = () => this.assessor === assessor;
    try {
      await assessor.assess(this.takes, this.recordings, this.bars, {
        working: (what, done) => { if (mine()) this.working = done ? `${what} ${Math.round(100 * done)}%` : what; },
        scored: (id, scored) => { if (mine()) this.scored = new Map(this.scored).set(id, scored); },
      });
    } finally { if (mine()) { this.working = ''; assessor.close(); this.assessor = null; } }
  }
  private async load() {
    const generation = ++this.generation;
    try {
      const { performances } = await this.client.performances(this.pieceId);
      if (generation === this.generation) { this.performances = performances; this.error = ''; void this.score(); }
    } catch (error) { if (generation === this.generation) this.error = this.said(error); }
  }
  private said(error: unknown) {
    // The piece was read while they were signed in, so it has run out since.
    if (error instanceof LibraryRequestError && error.status === 401) return 'Your sign-in has run out, so your takes cannot be listed. Reload the page to sign in again.';
    return `Your takes could not be reached. ${error instanceof Error ? error.message : ''}`;
  }
  private async change(id: string, act: () => Promise<unknown>) {
    this.busy = id;
    try { await act(); this.removing = ''; await this.load(); }
    catch (error) { this.error = this.said(error); }
    finally { this.busy = ''; }
  }
  private deleteIt(id: string) { this.removing = ''; this.dispatchEvent(new CustomEvent('take-delete', { detail: { id }, bubbles: true, composed: true })); }
  private item(p: Take) {
    const scored = this.scored.get(p.id), on = p.id === this.loaded;
    const name = when.format(new Date(p.played_at)), pinned = p.expires_at === null, busy = this.busy === p.id, kept = !!this.performances?.some(k => k.id === p.id);
    return html`<li class="item">
      <button class="load" type="button" data-source=${p.id} aria-pressed=${on} aria-label=${`Take of ${name}, ${length(p.duration_s)}`}
        @click=${() => this.dispatchEvent(new CustomEvent('load', { detail: { id: p.id, take: p }, bubbles: true, composed: true }))}><span class="dot"></span><span class="called">${name}</span><small>You, ${length(p.duration_s)}</small></button>
      ${!on ? nothing : html`<div class="under">
        <div class="at"><span>Level</span>${this.level('Take level')}</div>
        <mnx-studio-take-result .scored=${scored ?? null} .bars=${this.bars}></mnx-studio-take-result>
        ${this.removing === p.id
        ? html`<div class="row"><span>Delete it for good?</span><button type="button" @click=${() => this.deleteIt(p.id)}>Delete</button>
            <button type="button" @click=${() => (this.removing = '')}>Keep</button></div>`
        : html`<div class="row"><span>${!kept ? 'Not in the library yet' : pinned ? 'Kept until you delete it' : `Goes in ${daysLeft(p.expires_at!)} ${daysLeft(p.expires_at!) === 1 ? 'day' : 'days'}`}</span>
            ${kept ? html`<button type="button" aria-pressed=${pinned} ?disabled=${busy} @click=${() => void this.change(p.id, () => this.client.pinPerformance(p.id, !pinned))}>${pinned ? 'Pinned' : 'Pin'}</button>` : nothing}
            <button type="button" ?disabled=${busy} aria-label=${`Delete take of ${name}`} @click=${() => { if (this.undoable === p.id) this.deleteIt(p.id); else this.removing = p.id; }}>Delete</button></div>`}
      </div>`}
    </li>`;
  }
  render() {
    const { takes } = this, few = this.all || takes.length <= FEW + 1 ? takes : takes.filter((t, i) => i < FEW || t.id === this.loaded);
    return html`
      ${few.length ? html`<ul aria-label="My takes">${few.map(p => this.item(p))}</ul>` : nothing}
      ${few.length < takes.length ? html`<button class="more" type="button" @click=${() => (this.all = true)}>All ${takes.length} takes</button>` : nothing}
      ${this.working ? html`<p role="status">${this.working}</p>` : nothing}
      ${this.error ? html`<p class="error" role="alert">${this.error}</p>` : nothing}
      ${this.performances && !takes.length ? html`<p>What you record is kept here for 30 days, if it is longer than about ten seconds. Pin a take to keep it.</p>` : nothing}`;
  }
}
declare global { interface HTMLElementTagNameMap { 'mnx-studio-performances': PerformancesSheet } }
