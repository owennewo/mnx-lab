// How a take went (src/follow/assessment.ts; docs/play-along.md, Stars): over the footer once it stops, and under it in the
// Play or record panel (PerformancesSheet.ts).
import { LitElement, css, html, nothing, svg } from 'lit';
import { customElement, property } from 'lit/decorators.js';
import type { Advice, Assessment, BarFlow, Measures, Rating } from '../../../src/follow/assessment.ts';
import type { NamedBar, Scored } from './assessments.ts';
import { Player } from '../../../src/elements/Player.ts';

/** Bars to go round, by their places in the performance (null: all of it), at a share of the marked tempo. */
export interface Practice { readonly bars: { readonly first: number; readonly last: number } | null; readonly rate: number }
const FLOW = { time: 'in time', fast: 'too fast', slow: 'too slow', stopped: 'stopped', unheard: 'not judged' } as const;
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
    .flow { display: grid; gap: 10px; }
    .headline { color: var(--ink); font-size: 15px; } .headline b { font-weight: 700; }
    .strip { --good: light-dark(#3aa35b, #4fbf74); --warn: light-dark(#e0a11f, #d19a1f); --halt: light-dark(#6f6c68, #a3a19d); display: grid; grid-template-columns: repeat(auto-fill, minmax(12px, 1fr)); gap: 6px 2px; }
    .strip > span { max-width: 26px; position: relative; padding-bottom: 14px; }
    .strip i { display: block; height: 24px; position: relative; background: light-dark(#ece9e4, #2b2c31); border-radius: 2px; overflow: hidden; }
    .strip i::before { content: ''; position: absolute; inset: 0; }
    .strip .time i::before { background: var(--good); }
    .strip .fast i::before { background: var(--warn); bottom: 50%; }
    .strip .slow i::before { background: var(--warn); top: 50%; }
    .strip .stopped i::before { background: var(--halt); left: 30%; right: 30%; }
    .strip small { position: absolute; left: 0; bottom: 0; font-size: 10px; line-height: 12px; color: var(--ink-dim); }
    .strip .next i { box-shadow: 0 3px 0 var(--ink); overflow: visible; }
    .key.strip { display: flex; flex-wrap: wrap; gap: 2px 14px; font-size: 12px; color: var(--ink-dim); }
    .key.strip > span { max-width: none; display: flex; gap: 5px; align-items: center; padding: 0; } .key i { width: 9px; height: 14px; }
    .foot { display: flex; flex-wrap: wrap-reverse; justify-content: flex-end; flex-direction: row-reverse; gap: 10px 40px; }
    .next-up { display: flex; flex-wrap: wrap; gap: 8px 14px; align-items: center; }
    .next-up p { color: var(--ink); flex: 0 1 auto; }
    button { font: inherit; font-weight: 600; color: light-dark(#fff, #17181b); background: var(--ink); border: 0; border-radius: 3px; padding: 7px 12px; min-height: 32px; cursor: pointer; }
    button:focus-visible, summary:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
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
  private index(beat: number) { return this.bars.findIndex(x => Math.abs(x.from - beat) < 0.01); }
  private named(beats: readonly number[]) {
    const names = [...new Set(beats.flatMap(b => this.bars[this.index(b)]?.label ?? []))];
    return names.length > 12 ? `${names.slice(0, 12).join(', ')} and ${names.length - 12} more` : names.join(', ');
  }
  private range(from: number, to: number) { const [a, b] = [this.named([from]), this.named([to])]; return a === b ? `bar ${a}` : `bars ${a} to ${b}`; }
  private way(flow: BarFlow, m: Measures): keyof typeof FLOW { return flow.flow === 'off' ? flow.bpm! > (m.pace ?? m.target) ? 'fast' : 'slow' : flow.flow; }
  /** The bars they played, in order, coloured by what became of them; too fast stands high and too slow low, so that colour is not all there is. */
  private strip(m: Measures, advice: Advice | null) {
    const by = new Map(m.bars.map(b => [this.index(b.beat), b])), first = advice?.bars ? this.index(advice.bars.from) : -1, last = advice?.bars ? this.index(advice.bars.to) : -2;
    const ways = new Set<keyof typeof FLOW>();
    const start = this.index(m.from), end = this.index(m.to);
    const cells = this.bars.map((bar, i) => {
      if (i < start || i > end) return nothing;
      const flow = by.get(i), way = flow ? this.way(flow, m) : 'unheard';
      ways.add(way);
      return html`<span class="${way} ${i >= first && i <= last ? 'next' : ''}" title=${`Bar ${bar.label}: ${FLOW[way]}${flow?.bpm ? `, ${Math.round(flow.bpm)} bpm` : ''}`}><i></i>${(i - start) % 4 ? nothing : html`<small>${parseInt(bar.label, 10) || ''}</small>`}</span>`;
    });
    const which = (way: keyof typeof FLOW) => m.bars.filter(b => this.way(b, m) === way).length;
    return html`<div class="strip" role="img" aria-label=${`${m.bars.length} bars: ${(['time', 'fast', 'slow', 'stopped'] as const).filter(which).map(w => `${which(w)} ${FLOW[w]}`).join(', ')}`}>${cells}</div>
      <div class="strip key" aria-hidden="true">${(Object.keys(FLOW) as (keyof typeof FLOW)[]).filter(w => ways.has(w)).map(w => html`<span class=${w}><i></i>${FLOW[w]}</span>`)}</div>`;
  }
  /** One thing to do next, and a button that sets it up. */
  private next(advice: Advice) {
    const marked = this.bars[0]?.marked;
    if (!marked) return nothing;
    // What the footer can be set to, so the two say the same.
    const rate = Player.snapRate(advice.bpm / marked), at = `${rate.toFixed(2)}× (${Math.round(rate * marked)} bpm)`, { bars, why, played } = advice;
    const was = played === null ? '' : ` at about ${Math.round(played)} bpm`;
    const because = why === 'well' ? 'All of it flowed.' : why === 'fast' ? `You played ${bars ? 'them' : 'it'}${was}, which is too fast.` : why === 'slow' ? `You fell behind there, playing${was}.` : 'You stopped there.';
    const practice: Practice = { bars: bars && { first: this.index(bars.from), last: this.index(bars.to) }, rate };
    return html`<div class="next-up"><p><b>Next:</b> ${bars ? `loop ${this.range(bars.from, bars.to)}` : 'all of it'} at ${at}. ${because}</p>
      <button type="button" @click=${() => this.dispatchEvent(new CustomEvent<Practice>('practise', { detail: practice, bubbles: true, composed: true }))}>${bars ? 'Set up this loop' : 'Set this tempo'}</button></div>`;
  }
  private assessment({ flow, notes, advice, measures: m, problem }: Assessment, original: Scored['original']) {
    if (problem === 'little') return html`<p>Too little was heard to say how it went.</p>`;
    if (problem === 'another' || !m) return html`<p>No stars: most of what was heard is not in this score.</p>${m ? this.details(m, notes, original) : nothing}`;
    const off = m.bpm !== null && Math.abs(Math.log(m.bpm / m.target)) > Math.log(1.12);
    return html`<div class="flow">
      ${flow && m.flowing !== null ? html`<p class="headline"><b>${percent(m.flowing)}</b> of the bars in time, without stopping.${m.longest ? html` Longest clean run: <b>${m.longest.bars} ${m.longest.bars === 1 ? 'bar' : 'bars'}</b> (${this.range(m.longest.from, m.longest.to)}).` : nothing}${off ? html` You played at <b>${Math.round(m.bpm!)}</b> bpm, not ${Math.round(m.target)}.` : nothing}</p>`
        : html`<p class="headline">Too few bars to say how it flowed.</p>`}
      ${m.bars.length ? this.strip(m, advice) : nothing}
      <div class="foot"><div class="stars">${this.rated('Flow', flow)}${this.rated('Notes', notes)}</div>${advice ? this.next(advice) : nothing}</div>
      ${this.details(m, notes, original)}
    </div>`;
  }
  private details(m: Measures, notes: Rating | null, original: Scored['original']) {
    const row = (name: string, value: unknown) => html`<dt>${name}</dt><dd>${value}</dd>`, beats = (way: keyof typeof FLOW) => m.bars.filter(b => this.way(b, m) === way).map(b => b.beat);
    const list = (name: string, way: keyof typeof FLOW) => { const at = beats(way); return at.length ? row(name, `Bars ${this.named(at)}`) : nothing; }, played = this.range(m.from, m.to);
    return html`<details><summary>Details</summary><dl>
        ${this.bars.length ? row('Played', played[0]!.toUpperCase() + played.slice(1)) : nothing}
        ${row('Notes heard', `${m.found} of ${m.due} (${percent(m.found / m.due)}). ${notes?.approximate !== false ? `About ${percent(m.expected)} is usual for good playing.` : `In the original, ${percent(m.expected)}.`}`)}
        ${row('Wrong notes', `About ${percent(m.wrong)} of what was heard`)}
        ${row('Precision', `${percent(m.precision)} of what was heard is written there.${m.precision < 0.95 ? ' The rest includes overtones and notes heard twice.' : ''}`)}
        ${m.timing === null ? nothing : row('Timing', `Usually ${Math.round(m.timing * 1000)} ms from your own beat`)}
        ${m.bpm === null ? nothing : row('Tempo', `${Math.round(m.bpm)} bpm, aiming for ${Math.round(m.target)}`)}
        ${list('Too fast in', 'fast')}${list('Too slow in', 'slow')}${list('Stopped in', 'stopped')}
        ${row('Stops', `About ${m.stops}`)}
        ${m.capped ? row('Notes stars', `No more than ${m.capped.stars}, because of the ${m.capped.why === 'stops' ? 'stops' : 'wrong notes'}`) : nothing}
      </dl>${notes?.approximate ? html`<p>${original === 'unheard' ? 'The stars for notes are approximate: nobody has listened to this piece’s original recording yet.' : original === 'different' ? 'The stars for notes are approximate: the original recording does not match these bars closely enough to compare.' : 'The stars for notes are approximate: this piece has no synced recording to compare with.'}</p>` : nothing}</details>`;
  }
  render() {
    const { scored, working } = this;
    if (working) return html`<div class="working"><p role="status">${working}</p><progress aria-label="Assessed" max="1" .value=${this.done}></progress></div>`;
    return !scored ? nothing : scored.assessment ? this.assessment(scored.assessment, scored.original) : html`<p>It could not be assessed.</p>`;
  }
}
declare global { interface HTMLElementTagNameMap { 'mnx-studio-take-result': TakeResult } }
