/**
 * Where each beat sits in the play-along view. Knows nothing about drawing or motion. Pure.
 *
 * Two of them: `RowsLayout` keeps the bars still and lets the cursor move, `StripLayout` keeps
 * the cursor still and moves the music. Both place a beat from its own bar's pulses, so any time
 * signature, a pickup bar or a bar cut short by a repeat takes the room it needs.
 */
import { barAt, type Beat } from '../follow/contract.ts';
import type { Pulse, Timeline } from './timeline.ts';

export const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
export interface Row { readonly from: Beat; readonly to: Beat; readonly left: number; readonly right: number }
export interface Layout {
  readonly timeline: Timeline;
  readonly width: number;
  readonly height: number;
  /** Pixels between strings. */
  readonly gap: number;
  readonly rows: readonly Row[];
  row(beat: Beat): number;
  x(beat: Beat, row: number): number;
  /** The top string of a row. */
  y(row: number): number;
  /** What the view scrolls to when the cursor is at this beat: left, top. */
  camera(beat: Beat): readonly [number, number];
  /** The room one note of the pulse at this beat has, in pixels. */
  room(beat: Beat): number;
}

/** Room above a row's top string for its section, chords and bar numbers, and below its last for the count. */
export const HEAD = 62, FOOT = 42;
/** Past this a pulse is drawn no finer: a run of 64ths would push everything else off the screen. */
const FINEST = 6;
const MARGIN = 14;
/** Space kept clear inside the start of a bar, so its first note does not sit on the bar line. */
const BAR_PAD = 18;

/** The index of the last item starting at or before `beat`. */
export function lastFrom(items: readonly { readonly from: Beat }[], beat: Beat): number {
  let lo = 0, hi = items.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (items[mid]!.from <= beat + 1e-6) lo = mid;
    else hi = mid - 1;
  }
  return Math.max(0, lo);
}

abstract class PulseLayout implements Layout {
  abstract readonly rows: readonly Row[];
  abstract readonly gap: number;
  /** Where each pulse starts, and its width (the pad before a bar's first pulse is not part of it). */
  protected readonly left: number[] = [];
  protected readonly wide: number[] = [];
  constructor(readonly timeline: Timeline, readonly width: number, readonly height: number) {}
  abstract row(beat: Beat): number;
  abstract y(row: number): number;
  abstract camera(beat: Beat): readonly [number, number];
  x(beat: Beat, row: number): number {
    const { from, to, right } = this.rows[row]!, { pulses } = this.timeline;
    if (beat >= to - 1e-6) return right;
    const i = lastFrom(pulses, Math.max(from, beat)), p = pulses[i]!;
    // A bar's last pulse runs on over the pad that opens the next bar, so the cursor never skips a gap.
    const until = p.to >= to - 1e-6 ? right : this.left[i + 1]!;
    return this.left[i]! + ((Math.max(from, beat) - p.from) / Math.max(1e-6, p.to - p.from)) * (until - this.left[i]!);
  }
  room(beat: Beat): number {
    const i = lastFrom(this.timeline.pulses, beat);
    return this.wide[i]! / this.timeline.pulses[i]!.divisions;
  }
}

const parts = (p: Pulse) => Math.min(FINEST, p.divisions);
/** How much of the row a pulse asks for: finer notes need more, though less each. */
const need = (p: Pulse) => ({ 2: 68, 3: 84, 4: 112 } as Record<number, number>)[parts(p)] ?? 24 * parts(p);

export class RowsLayout extends PulseLayout {
  readonly rows: Row[] = [];
  readonly gap: number;
  readonly rowHeight: number;
  /** A short piece sits in the middle of the view rather than at its top. */
  private readonly above: number;
  constructor(timeline: Timeline, width: number, height: number) {
    super(timeline, width, height);
    const spaces = timeline.strings.length - 1;
    // Two rows on the screen: the one being played and the one coming up.
    this.gap = clamp((height / 2 - HEAD - FOOT) / Math.max(1, spaces), 15, 25);
    this.rowHeight = HEAD + this.gap * spaces + FOOT;
    const { bars, pulses } = timeline, room = width - 2 * MARGIN;
    const most = width < 640 ? 2 : width < 1150 ? 3 : 4;
    let p = 0;
    const inBar = bars.map(bar => {
      const first = p;
      while (p < pulses.length && pulses[p]!.from < bar.to - 1e-6) p++;
      return pulses.slice(first, p);
    });
    const asks = inBar.map(ps => BAR_PAD + ps.reduce((sum, p) => sum + need(p), 0));
    for (let first = 0; first < bars.length;) {
      let last = first, asked = asks[first]!;
      // A pickup does not count towards the bars in a row.
      const length = (i: number) => (bars[i] ? bars[i]!.to - bars[i]!.from : 0);
      let counted = first === 0 && length(0) < length(1) - 1e-6 ? 0 : 1;
      while (last + 1 < bars.length && counted < most && asked + asks[last + 1]! <= room) { last++; counted++; asked += asks[last]!; }
      // A last row with one bar in it does not stretch across the whole screen.
      const full = last < bars.length - 1 || this.rows.length === 0 ? Infinity : 1.5;
      const pads = (last - first + 1) * BAR_PAD, scale = Math.min(full, (room - pads) / (asked - pads));
      let x = MARGIN;
      for (let b = first; b <= last; b++) {
        x += BAR_PAD;
        for (const p of inBar[b]!) { this.left.push(x); this.wide.push(need(p) * scale); x += need(p) * scale; }
      }
      this.rows.push({ from: bars[first]!.from, to: bars[last]!.to, left: MARGIN, right: x });
      first = last + 1;
    }
    this.above = Math.max(0, (height - this.rows.length * this.rowHeight) / 2);
  }
  // The cursor is over a row's last note until the next row's first one is all but due.
  row(beat: Beat) { return lastFrom(this.rows, beat + 0.08); }
  y(row: number) { return this.above + row * this.rowHeight + HEAD; }
  camera(beat: Beat): readonly [number, number] {
    const shown = Math.max(1, Math.floor((this.height + 24) / this.rowHeight));
    return [0, clamp(this.row(beat), 0, Math.max(0, this.rows.length - shown)) * this.rowHeight];
  }
}

export class StripLayout extends PulseLayout {
  readonly rows: readonly Row[];
  readonly gap: number;
  private readonly perBeat: number;
  constructor(timeline: Timeline, width: number, height: number) {
    super(timeline, width, height);
    const spaces = timeline.strings.length - 1;
    this.gap = clamp((height - HEAD - FOOT - 20) / Math.max(1, spaces), 16, 30);
    // Every beat is the same width, so a steady tempo is a steady scroll.
    const densest = Math.max(...timeline.pulses.map(p => parts(p) / Math.max(1e-6, p.to - p.from)));
    this.perBeat = clamp(densest * 25, Math.max(88, width / 9), 170);
    for (const p of timeline.pulses) { this.left.push(30 + p.from * this.perBeat); this.wide.push((p.to - p.from) * this.perBeat); }
    this.rows = [{ from: 0, to: timeline.end, left: 0, right: 30 + timeline.end * this.perBeat }];
  }
  row() { return 0; }
  y() { return Math.max(HEAD, (this.height - this.gap * (this.timeline.strings.length - 1)) / 2); }
  camera(beat: Beat): readonly [number, number] { return [30 + beat * this.perBeat - this.width * 0.3, 0]; }
}

/** The bars a row holds: indexes, first and last. */
export function barsIn(layout: Layout, row: number): readonly [number, number] {
  const r = layout.rows[row]!, { bars } = layout.timeline;
  return [barAt(bars, r.from), barAt(bars, r.to - 1e-3)];
}
