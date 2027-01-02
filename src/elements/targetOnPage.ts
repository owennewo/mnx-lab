/**
 * A take's beat on the page (docs/play-along.md, The target beat): what Scroll draws of it, over the engraved score. The
 * line is the beat, and the band is where the player is: green with it, amber off it, grey while the beat waits for them.
 * Drawn over the finished SVG, against the layout's own systems and bars, as the loop is (loopMarker.ts), and moved a frame
 * at a time without the score being rendered again.
 */
import type { Performance } from '../audio/performanceTypes.ts';
import type { PageBar, PageGeometry, PageRow } from '../engine/render/pageGeometry.ts';
import { barAt, type Beat } from '../follow/contract.ts';
import { occurrenceKey } from '../model/noteKeys.ts';
import { clamp, lastFrom } from '../playalong/layout.ts';
import type { CursorMotion } from '../playalong/motion.ts';
import { TARGET, targetWord, type TargetPicture } from '../playalong/targetBeat.ts';
import type { Timeline } from '../playalong/timeline.ts';
import { unitsPerSp } from './scoreGeometry.ts';

const SVG_NS = 'http://www.w3.org/2000/svg';

/** One bar as it is performed. */
interface Visit {
  readonly ordinal: number;
  /** The written bar it plays. */
  readonly measure: number;
  readonly from: Beat;
  readonly to: Beat;
  /** What is struck in it, in order. */
  readonly notes: readonly { readonly beat: Beat; readonly key: string }[];
}
export interface PageBeat {
  readonly visits: readonly Visit[];
  readonly picture: Readonly<TargetPicture>;
  /** Where they are, how much of it shows, and the band either side. */
  readonly you: Beat;
  readonly alpha: number;
  readonly back: Beat;
  readonly ahead: Beat;
  readonly stopped: boolean;
}

/** What the page needs to draw the beat of a performance. */
export function pageBeats(timeline: Timeline, performance: Performance): (picture: TargetPicture, cursor: CursorMotion) => PageBeat {
  const struck = new Map<number, { beat: Beat; key: string }[]>();
  for (const { ordinal, position, noteKey } of performance.written) {
    const beat = (4 * Number(position.num)) / Number(position.den), notes = struck.get(ordinal);
    if (notes) notes.push({ beat, key: noteKey }); else struck.set(ordinal, [{ beat, key: noteKey }]);
  }
  const visits = timeline.bars.map(({ from, to }, ordinal): Visit => ({ ordinal, from, to, measure: performance.measures[ordinal]?.measureIndex ?? ordinal, notes: (struck.get(ordinal) ?? []).sort((a, b) => a.beat - b.beat) }));
  return (picture, cursor) => {
    const pulse = timeline.pulses[lastFrom(timeline.pulses, cursor.beat)], near = TARGET.band * (pulse ? pulse.to - pulse.from : 1), quiet = picture.mood === 'quiet';
    return { visits, picture, you: cursor.beat, alpha: cursor.alpha, back: quiet ? Math.max(near, cursor.back) : near, ahead: quiet ? Math.max(near, cursor.ahead) : near, stopped: cursor.waiting || cursor.stoppedFor >= 0.12 };
  };
}

interface Drawn { readonly row: PageRow; readonly bar: PageBar; /** Beats and where they are, left to right. */ readonly at: readonly (readonly [Beat, number])[] }

export class TargetOnPage {
  /** What is known of a rendering, and the group drawn on it. */
  private on: { svg: SVGSVGElement; geometry: PageGeometry; visits: readonly Visit[]; drawn: Map<number, Drawn | null>; ink: Map<string, number> } | null = null;

  /** `unrolled`: every bar performed is drawn, rather than every bar written. */
  draw(svg: SVGSVGElement, beat: PageBeat | null, geometry: PageGeometry | null, unrolled: boolean) {
    for (const layer of svg.querySelectorAll(':scope > g.target-beat')) layer.remove();
    if (!beat || !geometry) { this.on = null; return; }
    if (this.on?.svg !== svg || this.on.geometry !== geometry || this.on.visits !== beat.visits) this.on = { svg, geometry, visits: beat.visits, drawn: new Map(), ink: inkOf(svg) };
    const { picture, you, visits } = beat, sp = unitsPerSp(svg);
    const under = group(`target-beat under ${picture.mood}`), over = group(`target-beat over ${picture.mood}`);
    const visitAt = (at: Beat) => barAt(visits, at + 1e-6), place = (at: Beat) => {
      const visit = visits[visitAt(at)], drawn = visit && this.barOf(visit, unrolled);
      return drawn ? { x: along(drawn.at, at), row: drawn.row } : null;
    };
    const first = visits[0]?.from ?? 0, last = visits.at(-1)?.to ?? 0;
    /** A stretch of the music, a piece for each system it lies on. */
    const stretch = (layer: SVGGElement, name: string, from: Beat, to: Beat, top: (row: PageRow) => number, height: (row: PageRow) => number, alpha: number) => {
      const pieces: { row: PageRow; x1: number; x2: number }[] = [];
      for (let i = visitAt(clamp(from, first, last)); i < visits.length && visits[i]!.from < to; i++) {
        const drawn = this.barOf(visits[i]!, unrolled);
        if (!drawn) continue;
        const x1 = along(drawn.at, Math.max(from, visits[i]!.from)), x2 = along(drawn.at, Math.min(to, visits[i]!.to)), before = pieces.at(-1);
        if (before?.row === drawn.row && Math.abs(before.x2 - x1) < sp) before.x2 = x2; else pieces.push({ row: drawn.row, x1, x2 });
      }
      for (const { row, x1, x2 } of pieces) if (x2 > x1) layer.append(element('rect', { class: name, x: x1, y: top(row), width: x2 - x1, height: height(row), rx: 0.4 * sp, 'fill-opacity': alpha }));
    };
    const top = (row: PageRow) => row.top - sp, height = (row: PageRow) => row.bottom - row.top + 2 * sp;
    if (picture.since !== null && picture.since < you - beat.back) stretch(under, 'since', picture.since - beat.back, you + beat.ahead, top, height, beat.alpha);
    stretch(under, 'near', you - beat.back, you + beat.ahead, top, height, beat.alpha);
    if (picture.mood === 'off' && picture.line !== null) stretch(over, 'gap', Math.min(you, picture.line), Math.max(you, picture.line), row => row.top - 1.7 * sp, () => 0.5 * sp, picture.alpha);
    const upright = (name: string, { x, row }: { x: number; row: PageRow }, width: number, alpha: number) => over.append(element('rect', { class: name, x: x - width / 2, y: top(row), width, height: height(row), 'fill-opacity': alpha }));
    const due = picture.due === null ? null : place(picture.due);
    if (due) {
      const faint = 0.35 + 0.65 * picture.ready, y = top(due.row);
      over.append(element('line', { class: 'due', x1: due.x, x2: due.x, y1: y, y2: y + height(due.row), 'stroke-width': 0.25 * sp, 'stroke-dasharray': `${0.35 * sp} ${0.5 * sp}`, 'stroke-opacity': faint }));
      const text = element('text', { x: due.x + 0.5 * sp, y: y - 0.3 * sp, 'font-size': 1.3 * sp, 'fill-opacity': faint });
      text.textContent = 'beat returns';
      over.append(text);
    }
    const word = targetWord(picture), here = word && place(you);
    if (here) {
      const text = element('text', { x: here.x, y: top(here.row) - 1.9 * sp, 'font-size': 1.5 * sp, 'text-anchor': 'middle', 'fill-opacity': beat.alpha });
      text.textContent = word;
      over.append(text);
    }
    const line = picture.line === null ? null : place(picture.line);
    if (line) {
      upright('line', line, 0.3 * sp, picture.alpha);
      over.append(element('circle', { class: 'line', cx: line.x, cy: top(line.row), r: 0.55 * sp, 'fill-opacity': picture.alpha }));
    }
    const waits = picture.mood === 'quiet' ? place(you) : null;
    if (waits) {
      const alpha = (1 - picture.alpha) * beat.alpha, y = top(waits.row);
      upright('waits', waits, 0.2 * sp, alpha);
      if (beat.stopped) for (const side of [-0.65, 0.2]) over.append(element('rect', { class: 'waits', x: waits.x + side * sp, y: y - 1.5 * sp, width: 0.45 * sp, height: 1.4 * sp, 'fill-opacity': alpha }));
      else over.append(element('circle', { class: 'waits', cx: waits.x, cy: y, r: 0.55 * sp, 'fill-opacity': alpha }));
    }
    if (under.childElementCount) svg.insertBefore(under, svg.firstChild);
    if (over.childElementCount) svg.append(over);
  }

  /** Where a bar is drawn, and the beats in it: at its notes, and at its end. Null when it is not on the page. */
  private barOf(visit: Visit, unrolled: boolean): Drawn | null {
    const { drawn, geometry, ink } = this.on!, known = drawn.get(visit.ordinal);
    if (known !== undefined) return known;
    let found: Drawn | null = null;
    for (const row of geometry.rows) {
      const bar = row.bars.find(b => (unrolled ? b.index === visit.ordinal : b.measure === visit.measure));
      if (!bar) continue;
      const at: [Beat, number][] = [];
      for (const { beat, key } of visit.notes) {
        const x = ink.get(occurrenceKey(key, unrolled ? visit.ordinal : undefined));
        if (x === undefined || x < bar.x1 || x > bar.x2) continue;
        const before = at.at(-1);
        // A grace note, or the other notes of a chord, never turn the line back.
        if (before && beat - before[0] < 1e-3) before[1] = Math.min(before[1], x); else if (!before || x > before[1]) at.push([beat, x]);
      }
      if (!at.length || at[0]![0] > visit.from + 1e-3) at.unshift([visit.from, Math.min(bar.x1 + 0.08 * (bar.x2 - bar.x1), at[0]?.[1] ?? Infinity)]);
      at.push([visit.to, bar.x2]);
      found = { row, bar, at };
      break;
    }
    drawn.set(visit.ordinal, found);
    return found;
  }
}

/** The middle of every note drawn, by its name: its head, or its number on a string. */
function inkOf(svg: SVGSVGElement): Map<string, number> {
  const found = new Map<string, number>();
  for (const node of svg.querySelectorAll<SVGGraphicsElement>('.notehead[data-source-id], .fret-number[data-source-id]')) {
    const key = node.getAttribute('data-source-id')!;
    if (found.has(key) || node.classList.contains('unperformed')) continue;
    const box = node.getBBox();
    if (box.width > 0) found.set(key, box.x + box.width / 2);
  }
  return found;
}
function along(at: readonly (readonly [Beat, number])[], beat: Beat): number {
  let i = 0;
  while (i < at.length - 2 && at[i + 1]![0] <= beat) i++;
  const [a, p] = at[i]!, [b, q] = at[Math.min(i + 1, at.length - 1)]!;
  return b > a ? p + (q - p) * clamp((beat - a) / (b - a), 0, 1) : p;
}
const element = <K extends keyof SVGElementTagNameMap>(name: K, attributes: Record<string, string | number>) => {
  const node = document.createElementNS(SVG_NS, name);
  for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, String(value));
  return node;
};
const group = (name: string) => element('g', { class: name, 'aria-hidden': 'true' });
