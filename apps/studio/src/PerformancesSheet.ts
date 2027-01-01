// The Performances sheet: what was played on this piece with the microphone in
// Follow, latest first. Each is listened to here, pinned to keep it, or deleted;
// the rest go after 30 days (worker/library/performances.ts).
import { LitElement, css, html, nothing, svg, type PropertyValues } from 'lit';
import { customElement, property, state } from 'lit/decorators.js';
import type { Assessment, Rating } from '../../../src/follow/assessment.ts';
import type { MnxStructure } from '../../../src/model/mnx.ts';
import type { LibraryClient, LibraryPerformance } from '../../../src/storage/libraryClient.ts';
import type { Assessor, NamedBar, OriginalRecording, Scored } from './assessments.ts';

const otherwise = (a: unknown, b: unknown) => JSON.stringify(a) !== JSON.stringify(b);

const cross = html`<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M6 6l12 12M18 6L6 18"></path></svg>`;
const when = new Intl.DateTimeFormat(undefined, { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
const length = (seconds: number) => `${Math.floor(Math.round(seconds) / 60)}:${String(Math.round(seconds) % 60).padStart(2, '0')}`;
const percent = (share: number) => `${Math.round(share * 100)}%`;
const daysLeft = (until: string) => Math.max(1, Math.ceil((Date.parse(until) - Date.now()) / 86400000));

@customElement('mnx-studio-performances')
export class PerformancesSheet extends LitElement {
  @property({ attribute: false }) client!: LibraryClient;
  @property({ attribute: false }) pieceId = '';
  /** Changes when there is another to show. */
  @property({ attribute: false }) latest = 0;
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
    .stars { display: grid; grid-template-columns: auto auto 1fr; gap: 2px 10px; align-items: center; }
    .stars svg { display: block; }
    .stars small { font-size: 12px; color: var(--ink-dim); }
    .on { fill: light-dark(#b7791f, #f0b94a); } .off { fill: light-dark(#d9d6d0, #45464b); }
    summary { cursor: pointer; color: var(--ink-dim); }
    dl { display: grid; grid-template-columns: auto 1fr; gap: 4px 14px; margin: 8px 0 0; }
    dt { color: var(--ink-dim); } dd { margin: 0; }
    li p { padding: 0; }
  `;

  protected updated(changed: PropertyValues<this>) {
    if (changed.has('document')) void this.readBars();
    if (changed.has('pieceId')) this.scored = new Map();
    if (changed.has('pieceId') || changed.has('latest')) void this.load();
    else if (changed.has('recordings') || (changed as Map<PropertyKey, unknown>).has('bars')) void this.score();
  }
  disconnectedCallback() { super.disconnectedCallback(); this.assessor?.close(); this.assessor = null; }
  connectedCallback() { super.connectedCallback(); if (this.hasUpdated) void this.score(); }
  private async readBars() {
    const { document } = this, { barsOf } = await import('./assessments.ts'), bars = await barsOf(document);
    if (document === this.document) this.bars = bars;
  }
  /** Stars for each, latest first. Another call takes over from one still going. */
  private async score() {
    this.assessor?.close();
    this.assessor = null;
    this.working = '';
    if (!this.isConnected || !this.performances?.length || !this.bars.length) return;
    const turn = ++this.turn, { Assessor } = await import('./assessments.ts');
    if (turn !== this.turn || !this.isConnected) return;
    const assessor = this.assessor = new Assessor(this.client, this.pieceId), mine = () => this.assessor === assessor;
    try {
      await assessor.assess(this.performances.map(p => p.id), this.recordings, this.bars, {
        working: what => { if (mine()) this.working = what; },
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
  private said(error: unknown) { return `Performances could not be reached. ${error instanceof Error ? error.message : ''}`; }
  private async change(id: string, act: () => Promise<unknown>) {
    this.busy = id;
    try { await act(); this.removing = ''; await this.load(); }
    catch (error) { this.error = this.said(error); }
    finally { this.busy = ''; }
  }
  private rated(name: string, rating: Rating | null) {
    if (!rating) return nothing;
    return html`<span>${name}</span>
      <svg width="86" height="16" viewBox="0 0 86 16" role="img" aria-label=${`${name}: ${rating.approximate ? 'about ' : ''}${rating.stars} out of 5 stars`}>${[0, 1, 2, 3, 4].map(i => svg`<path class=${i < rating.stars ? 'on' : 'off'} transform=${`translate(${i * 17.5} 0)`} d="M8 1l2.1 4.6 5 .6-3.7 3.4 1 4.9L8 12l-4.4 2.5 1-4.9L.9 6.2l5-.6z"></path>`)}</svg>
      <small>${rating.approximate ? 'about' : ''}</small>`;
  }
  private named(beats: readonly number[]) {
    const names = [...new Set(beats.flatMap(b => this.bars.find(x => Math.abs(x.from - b) < 0.01)?.label ?? []))];
    return names.length > 12 ? `${names.slice(0, 12).join(', ')} and ${names.length - 12} more` : names.join(', ');
  }
  private assessment({ notes, steadiness, measures: m, problem }: Assessment, original: Scored['original']) {
    const row = (name: string, value: unknown) => html`<dt>${name}</dt><dd>${value}</dd>`, first = m && this.named([m.from]), last = m && this.named([m.to]);
    return html`
      ${problem === 'little' ? html`<p>Too little was heard to give it stars.</p>` : problem === 'another' ? html`<p>No stars: most of what was heard is not in this score.</p>` : html`<div class="stars">${this.rated('Notes', notes)}${this.rated('Steadiness', steadiness)}</div>`}
      ${m ? html`<details><summary>Details</summary><dl>
        ${first && last ? row('Played', first === last ? `Bar ${first}` : `Bars ${first} to ${last}`) : nothing}
        ${row('Notes heard', `${m.found} of ${m.due} (${percent(m.found / m.due)}). ${notes?.approximate !== false ? `About ${percent(m.expected)} is usual for good playing.` : `In the original, ${percent(m.expected)}.`}`)}
        ${row('Wrong notes', `About ${percent(m.wrong)} of what was heard`)}
        ${row('Precision', `${percent(m.precision)} of what was heard is written there.${m.precision < 0.95 ? ' The rest includes overtones and notes heard twice.' : ''}`)}
        ${m.timing === null ? nothing : row('Timing', `Usually ${Math.round(m.timing * 1000)} ms from your own beat`)}
        ${m.bpm === null ? nothing : row('Tempo', `${Math.round(m.bpm)} bpm, aiming for ${Math.round(m.target)}`)}
        ${m.steady === null ? nothing : row('Steady bars', `${percent(m.steady)} of ${m.timed}`)}
        ${m.slower.length ? row('Slower in', `Bars ${this.named(m.slower)}`) : nothing}
        ${m.faster.length ? row('Faster in', `Bars ${this.named(m.faster)}`) : nothing}
        ${row('Stops', `About ${m.stops}`)}
      </dl>${notes?.approximate ? html`<p>${original === 'unheard' ? 'The stars for notes are approximate: nobody has listened to this piece’s original recording yet.' : original === 'different' ? 'The stars for notes are approximate: the original recording does not match these bars closely enough to compare.' : 'The stars are approximate: this piece has no synced recording to compare with.'}</p>` : nothing}</details>` : nothing}`;
  }
  private item(p: LibraryPerformance) {
    const scored = this.scored.get(p.id);
    const name = when.format(new Date(p.played_at)), pinned = p.expires_at === null, busy = this.busy === p.id;
    return html`<li>
      <div class="row"><b>${name}</b>${length(p.duration_s)}</div>
      ${scored ? scored.assessment ? this.assessment(scored.assessment, scored.original) : html`<p>It could not be scored.</p>` : nothing}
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
      <p>What you play with Record on is saved here for 30 days, if it is longer than about ten seconds. Pin one to keep it.</p>
      ${this.working ? html`<p role="status">${this.working}</p>` : nothing}
      ${this.error ? html`<p class="error" role="alert">${this.error}</p>` : nothing}
      ${this.performances === null ? (this.error ? nothing : html`<p role="status">Loading…</p>`)
        : this.performances.length ? html`<ul>${this.performances.map(p => this.item(p))}</ul>` : html`<p>Nothing yet.</p>`}`;
  }
}
declare global { interface HTMLElementTagNameMap { 'mnx-studio-performances': PerformancesSheet } }
