// How a take went (src/follow/assessment.ts; docs/play-along.md, Stars): over the footer once it stops, and under it in the
// Play or record panel (PerformancesSheet.ts).
import { LitElement, css, html, nothing, svg } from 'lit';
import { customElement, property } from 'lit/decorators.js';
import type { Assessment, Rating } from '../../../src/follow/assessment.ts';
import type { NamedBar, Scored } from './assessments.ts';

const percent = (share: number) => `${Math.round(share * 100)}%`;

@customElement('mnx-studio-take-result')
export class TakeResult extends LitElement {
  /** Null until it is known. */
  @property({ attribute: false }) scored: Scored | null = null;
  /** The score's bars as they are performed. */
  @property({ attribute: false }) bars: readonly NamedBar[] = [];
  /** What is being done meanwhile, and how much of it, from 0 to 1; nothing to say while it is empty. */
  @property() working = '';
  @property({ type: Number }) done = 0;

  static styles = css`
    :host { display: block; color: var(--ink); font-size: 13px; }
    p { margin: 0; color: var(--ink-dim); line-height: 1.5; }
    .working { display: grid; gap: 6px; }
    .working p { color: var(--ink); font-weight: 600; font-size: 15px; }
    progress { width: 100%; height: 6px; accent-color: var(--accent); }
    .stars { display: grid; grid-template-columns: auto auto 1fr; gap: 2px 10px; align-items: center; }
    .stars svg { display: block; }
    .stars small { font-size: 12px; color: var(--ink-dim); }
    .on { fill: light-dark(#b7791f, #f0b94a); } .off { fill: light-dark(#d9d6d0, #45464b); }
    summary { cursor: pointer; color: var(--ink-dim); }
    dl { display: grid; grid-template-columns: auto 1fr; gap: 4px 14px; margin: 8px 0 0; }
    dt { color: var(--ink-dim); } dd { margin: 0; }
  `;

  private rated(name: string, rating: Rating | null) {
    if (!rating) return nothing;
    return html`<span>${name}</span>
      <svg width="86" height="16" viewBox="0 0 86 16" role="img" aria-label=${`${name}: ${rating.approximate ? 'about ' : ''}${rating.stars} out of 5 stars`}>${[0, 1, 2, 3, 4].map(i => svg`<g transform=${`translate(${i * 17.5} 0)`}><path class=${i + 1 <= rating.stars ? 'on' : 'off'} d="M8 1l2.1 4.6 5 .6-3.7 3.4 1 4.9L8 12l-4.4 2.5 1-4.9L.9 6.2l5-.6z"></path>${i + 0.5 === rating.stars ? svg`<path class="on" d="M8 1V12l-4.4 2.5 1-4.9L.9 6.2l5-.6z"></path>` : nothing}</g>`)}</svg>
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
  render() {
    const { scored, working } = this;
    if (working) return html`<div class="working"><p role="status">${working}</p><progress aria-label="Assessed" max="1" .value=${this.done}></progress></div>`;
    return !scored ? nothing : scored.assessment ? this.assessment(scored.assessment, scored.original) : html`<p>It could not be assessed.</p>`;
  }
}
declare global { interface HTMLElementTagNameMap { 'mnx-studio-take-result': TakeResult } }
