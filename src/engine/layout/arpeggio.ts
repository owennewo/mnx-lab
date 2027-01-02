import type { DisplayOptions } from '../displayOptions.ts';
// Arpeggio and non-arpeggio marks (core-measure-attributes-gaps.md, item 8).
// Both are part-measure objects spanning note ids; the event that carries the
// span's first note draws them, beside its own accidental column. Bravura's
// wiggle glyphs are horizontal and the primitives have no rotation, so the
// wave is a run of cubic curves — one per half period — and the bracket is
// three lines.
import type { MnxArpeggio, MnxGlobalMeasure, MnxNonArpeggio } from '../../model/mnx.ts';
import type { Primitive } from '../primitives.ts';
import { meetsBarlineText, settleMeasureNumber } from './barlineText.ts';

export interface SpanMarks {
  arpeggio?: MnxArpeggio;
  nonArpeggio?: MnxNonArpeggio;
}

/** Every arpeggio and non-arpeggio in the document, keyed by the note id
 *  that STARTS its span — note ids are document-unique, so one map serves
 *  every staff. */
export function collectSpanMarks(parts: readonly { measures?: readonly { arpeggios?: MnxArpeggio[]; nonArpeggios?: MnxNonArpeggio[] }[] }[]): Map<string, SpanMarks> {
  const out = new Map<string, SpanMarks>();
  for (const part of parts) {
    for (const measure of part.measures ?? []) {
      for (const arpeggio of measure.arpeggios ?? []) {
        out.set(arpeggio.span.start, { ...(out.get(arpeggio.span.start) ?? {}), arpeggio });
      }
      for (const nonArpeggio of measure.nonArpeggios ?? []) {
        out.set(nonArpeggio.span.start, { ...(out.get(nonArpeggio.span.start) ?? {}), nonArpeggio });
      }
    }
  }
  return out;
}

const ARPEGGIO_GAP_SP = 0.6;        // from the chord's leftmost ink to the wave's centre line
const ARPEGGIO_AMPLITUDE_SP = 0.3;  // half the wave's width
const ARPEGGIO_HALF_PERIOD_SP = 0.75;
const ARPEGGIO_THICKNESS_SP = 0.16;
const ARPEGGIO_OVERSHOOT_SP = 0.5;  // past the outer noteheads' centres
const ARROW_HALF_WIDTH_SP = 0.45;
const ARROW_HEIGHT_SP = 0.6;
const BRACKET_HOOK_SP = 0.7;
const BRACKET_THICKNESS_SP = 0.13;
/** Extra clearance a TAB staff gives the wave: the digits' knock-out masks
 *  sit on the string lines, so it needs more air than a notehead would. */
export const TAB_ARPEGGIO_EXTRA_GAP_SP = 0.35;
/**
 * How far left of a chord's ink an arpeggio reaches (wave or arrowhead, plus
 * air before the previous column), for the plan to reserve as leading room.
 * Priced at the tab gap in every view: the `both` system shares its columns
 * between the two staves, and a bar must not move when a view is toggled.
 */
export const ARPEGGIO_ROOM_SP =
  ARPEGGIO_GAP_SP + Math.max(ARPEGGIO_AMPLITUDE_SP, ARROW_HALF_WIDTH_SP) + TAB_ARPEGGIO_EXTRA_GAP_SP + 0.3;

export interface EmitArpeggioArgs {
  /** Left edge of the chord's ink (its leftmost accidental, else its notehead). */
  leftInkX: number;
  /** Centres of the span's outermost noteheads. */
  yTop: number;
  yBottom: number;
  marks: SpanMarks;
  fill?: string;
  primitives: Primitive[];
}

/** The wave beside the chord (and its arrowhead), then the bracket. */
export function emitSpanMarks({ leftInkX, yTop, yBottom, marks, fill, primitives }: EmitArpeggioArgs): void {
  const stroke = fill;
  if (marks.arpeggio) {
    const { arpeggio } = marks;
    const x = leftInkX - ARPEGGIO_GAP_SP;
    const top = yTop - ARPEGGIO_OVERSHOOT_SP;
    const bottom = yBottom + ARPEGGIO_OVERSHOOT_SP;
    const down = arpeggio.direction === 'down';
    const arrow = arpeggio.arrow === true;
    // The arrowhead takes the end the roll points at; the wave stops short of it.
    const waveTop = top + (arrow && !down ? ARROW_HEIGHT_SP : 0);
    const waveBottom = bottom - (arrow && down ? ARROW_HEIGHT_SP : 0);
    const halves = Math.max(2, Math.round((waveBottom - waveTop) / ARPEGGIO_HALF_PERIOD_SP));
    const step = (waveBottom - waveTop) / halves;
    const color = arpeggio.color ?? stroke;
    // A strum is one quick stroke: a straight line where a roll has a wave.
    const strum = arpeggio._x?.mnxLab?.strum === true;
    if (strum) {
      primitives.push({
        kind: 'line', x1: x, y1: waveTop, x2: x, y2: waveBottom,
        thickness: ARPEGGIO_THICKNESS_SP,
        ...(color ? { stroke: color } : {}),
        className: `arpeggio${arrow ? ' arpeggio-arrow' : ''}`
      });
    }
    for (let h = 0; h < (strum ? 0 : halves); h++) {
      const y0 = waveTop + h * step;
      const y1 = y0 + step;
      const side = (h % 2 === 0 ? 1 : -1) * ARPEGGIO_AMPLITUDE_SP;
      primitives.push({
        kind: 'curve',
        points: [
          { x, y: y0 },
          { x: x + side, y: y0 + step / 3 },
          { x: x + side, y: y1 - step / 3 },
          { x, y: y1 }
        ],
        thickness: ARPEGGIO_THICKNESS_SP,
        ...(color ? { stroke: color } : {}),
        className: `arpeggio${arpeggio.arrow ? ' arpeggio-arrow' : ''}`
      });
    }
    if (arrow) {
      const tipY = down ? bottom : top;
      const baseY = down ? bottom - ARROW_HEIGHT_SP : top + ARROW_HEIGHT_SP;
      for (const dx of [-ARROW_HALF_WIDTH_SP, ARROW_HALF_WIDTH_SP]) {
        primitives.push({
          kind: 'line',
          x1: x + dx, y1: baseY, x2: x, y2: tipY,
          thickness: ARPEGGIO_THICKNESS_SP,
          ...(color ? { stroke: color } : {}),
          className: 'arpeggio arpeggio-arrowhead'
        });
      }
    }
  }
  if (marks.nonArpeggio) {
    const x = leftInkX - ARPEGGIO_GAP_SP;
    const top = yTop - ARPEGGIO_OVERSHOOT_SP;
    const bottom = yBottom + ARPEGGIO_OVERSHOOT_SP;
    const color = marks.nonArpeggio.color ?? stroke;
    const seg = (x1: number, y1: number, x2: number, y2: number) =>
      primitives.push({
        kind: 'line', x1, y1, x2, y2,
        thickness: BRACKET_THICKNESS_SP,
        ...(color ? { stroke: color } : {}),
        className: 'non-arpeggio'
      });
    seg(x, top, x, bottom);
    seg(x, top, x + BRACKET_HOOK_SP, top);
    seg(x, bottom, x + BRACKET_HOOK_SP, bottom);
  }
}

// ---------- Measure numbers ----------
//
// Drawn only when the document DECLARES a number: an engraver's "number every
// system" is a presentation choice the document does not carry, and drawing it
// unasked would move every golden in the corpus. A declared `number` is the
// author saying this bar reads N — so it reads N, small, at the bar's start,
// tucked under where the tempo and the labels stack.
//
// A chosen mode (every bar / every system) never numbers the opening bar: the
// first bar of the piece is obviously the first. A return to it later in an
// unrolled performance is not the opening, so that one keeps its number.
//
// It is centred on its barline (2026-10-17): at the left of the bar it reached
// over the first note, and a tuplet bracket there ran through it once Space
// drew the note in. Centred, half of it sits over the barline and the bar's
// content-left pad holds the first note's column clear of the rest. Where a
// system opens with its clef, the number stays over the clef, set in from
// the system's edge — half of it would otherwise hang into the margin.
// It is the size of a tuplet number, smaller than a fret digit: reference
// text, not something to play.
const MEASURE_NUMBER_SIZE_SP = 1.1;
const MEASURE_NUMBER_RISE_SP = 0.9; // baseline above the top line
const MEASURE_NUMBER_INSET_SP = 0.2;

export function emitMeasureNumber(
  gm: MnxGlobalMeasure,
  m: { x: number; firstInSystem?: boolean; showClef?: boolean; showTimeSig?: boolean },
  staffTop: number,
  primitives: Primitive[],
  mode?: DisplayOptions['barNumbers'],
  displayedNumber?: number,
  opening = false
): void {
  if (mode === 'hide' || (mode === 'every-system' && !m.firstInSystem)) return;
  if (mode && opening) return;
  const number = mode ? displayedNumber ?? gm.number : gm.number;
  if (number === undefined) return;
  // A pickup's 0 marks it (src/model/pickup.ts); books, like alphaTab, print
  // no number on it — the count starts at the first full bar.
  if (opening && number === 0) return;
  const overPrefix = m.firstInSystem && (m.showClef || m.showTimeSig);
  const text: Primitive = {
    kind: 'text',
    text: `${number}`,
    x: overPrefix ? m.x + MEASURE_NUMBER_INSET_SP : m.x,
    y: staffTop - MEASURE_NUMBER_RISE_SP,
    font: 'body',
    size: MEASURE_NUMBER_SIZE_SP,
    anchor: overPrefix ? 'start' : 'middle',
    className: 'measure-number'
  };
  // A "4x" or a jump ending on this barline owns its left side: the number
  // steps to its own bar's side of it (barlineText.ts).
  if (!overPrefix && meetsBarlineText(text, primitives)) {
    text.x = m.x + MEASURE_NUMBER_INSET_SP;
    text.anchor = 'start';
  }
  primitives.push(text);
  settleMeasureNumber(text, primitives);
}
