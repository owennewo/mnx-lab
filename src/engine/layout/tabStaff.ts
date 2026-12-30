import { SELECTED_CLASS_MARK, readClassMark, selectionHooked, selectionMark } from './selectionHooks.ts';
import { occurrenceKey, syntheticEventKey } from '../../model/noteKeys.ts';
import type { ContainerIndex } from '../../model/noteKeys.ts';
import { MnxEvent, MnxGrace, MnxSequence, MnxTuplet, isGrace, isTimedEvent, isTuplet } from '../../model/mnx.ts';
import { emitSpanMarks, TAB_ARPEGGIO_EXTRA_GAP_SP, type SpanMarks } from './arpeggio.ts';
import {
  GUITAR_TUNING,
  midiOfMnxPitch,
  resolveEventPositions,
  TabPositionContext
} from '../tab/guitarPositions.ts';
import { inkEdgesSp } from '../render/bounds.ts';
import { Primitive, RectPrim, SpatialIndex, translatePrimitiveY } from '../primitives.ts';
import { noteKeyAt } from '../../model/noteWalk.ts';
import {
  type ColumnGeometry,
  DEFAULT_COLUMNS,
  EventSlot
} from './spacing.ts';
import { FRET_FONT_SIZE_SP } from './textSizes.ts';
import {
  harmonicFretText,
  isTouchedHarmonic,
  nextOrdinal,
  recordSite,
  tabTechniqueLaneY,
  techniqueOf,
  type TechniqueCollector
} from './technique.ts';

/**
 * The tab STAFF: everything needed to draw the string lines, the TAB clef,
 * the tab-style time signature and fret digits — shared verbatim between the
 * standalone tab layout (src/engine/layout/tab.ts) and the notation layout's
 * native tab staff kind in the combined `both` system
 * (roadmap/complete/core-both-view-single-system.md phase 2). One source, so the
 * standalone view and the combined system cannot drift; the tab goldens pin
 * this module through tab.ts byte-for-byte.
 */

// ---------- Tab staff geometry (staff spaces) ----------

/** The line count the staff's proportions are set by, and the one a staff with
 *  no known strings draws. A known instrument draws its own: `tabLineCount`. */
export const TAB_STAFF_LINES = 6;

/**
 * The notation staff's height (5 lines ⇒ 4 sp) — the reference the tab staff is
 * sized against. Deliberately duplicated from notation.ts's private
 * STAFF_HEIGHT_SP rather than imported: notation.ts imports THIS module, so the
 * dependency only runs one way.
 */
const NOTATION_STAFF_HEIGHT_SP = 4;

/**
 * Notation height ÷ tab height. Engravers commonly open the tab staff up a
 * little for legibility — fret digits are text sitting ON the string lines, not
 * noteheads sitting between staff lines, so they need more room than a plain
 * "one string line per staff space" (ratio 0.8) gives them. Published practice
 * sits between 0.70 and 0.80; 0.70 is the roomy end of that range.
 */
export const TAB_TO_NOTATION_HEIGHT_RATIO = 0.7;

/** Distance between adjacent string lines — the single knob for tab openness. */
export const TAB_STRING_SPACING_SP =
  NOTATION_STAFF_HEIGHT_SP / TAB_TO_NOTATION_HEIGHT_RATIO / (TAB_STAFF_LINES - 1);

/** Top string to bottom string, on the six-line staff. */
export const TAB_STAFF_HEIGHT_SP = (TAB_STAFF_LINES - 1) * TAB_STRING_SPACING_SP;

/** One line per string the instrument has: four for a ukulele. The string
 *  spacing never changes, so digits sit the same way on every instrument. */
export function tabLineCount(ctx: TabPositionContext | null): number {
  return ctx ? Math.max(ctx.strings.length, ...ctx.openMidi.keys()) : TAB_STAFF_LINES;
}

/** Top string to bottom string of a staff with this many lines. */
export function tabStaffHeight(lines: number): number {
  return (lines - 1) * TAB_STRING_SPACING_SP;
}

/** The notation staff's own weight (notation.ts STAFF_LINE_THICKNESS_SP,
 *  Bravura's `staffLineThickness`): a `both` system reads as one ruling, and
 *  the 0.1 hairline it replaced read faint under bold digits (2026-10-16). */
export const TAB_STAFF_LINE_THICKNESS_SP = 0.13;

/** Bravura's natural TAB clef is 6.048sp tall against our 5.714sp six-line
 * staff. Scale it to the staff rather than letting the letters dominate it. */
export const TAB_CLEF_SCALE = 0.94;

/** Bravura's `4stringTabClef` is 4.048sp tall; staves under six lines use it,
 *  fitted to their own height. Three lines' worth is the smallest it stays legible at. */
const SMALL_TAB_CLEF_HEIGHT_SP = 4.048;
const SMALL_TAB_CLEF_FIT = 0.995;
const SMALL_TAB_CLEF_MIN_LINES = 3;

/**
 * Fret digits are the tab staff's ONLY musical content — the reader's eye goes
 * to them and nothing else — so they carry the boldest weight in the engine.
 * They are set in the score's fret face (`--score-font-fret`, Montserrat), and
 * 700 is a real bundled weight of it (`@fontsource/montserrat/latin-700` in the
 * app entries), not a synthesized one.
 */
const FRET_FONT_WEIGHT = 700;

/**
 * The digit's mask over the string line. Tracks the font size so a larger digit
 * cannot spill past the hole it punches, but is CAPPED clear of the next
 * string: if two masks on adjacent strings met, a chord would erase the staff
 * lines between its digits and the tab would read as broken.
 */
/** Air the mask leaves either side of a fret's digits, as a fraction of one
 *  digit's width: the string line stops short of the ink instead of touching it. */
const FRET_MASK_AIR = 0.15;

/** A touched harmonic's diamond (roadmap/inprogress/core-artificial-harmonics.md):
 *  the touch fret drawn smaller inside it, as published tab does, so the
 *  diamond stands about one string space tall and does not swallow the staff. */
const DIAMOND_DIGIT_SCALE = 0.75;
const DIAMOND_HALF_HEIGHT_SP = 0.7;
const DIAMOND_THICKNESS_SP = 0.1;
/** Between the held fret and the diamond's left corner, when both print. */
const DIAMOND_HELD_GAP_SP = 0.12;

/**
 * The diamond around a touched harmonic's digits. Wide enough that the digit
 * box (half its cap height tall) clears the slanted edges: a box of half-width
 * a and half-height b fits a diamond of half-diagonals W, H when a/W + b/H ≤ 1.
 */
function diamondShape(text: string, fontSize: number, scale: number): { halfWidth: number; halfHeight: number; digitSize: number } {
  const digitSize = fontSize * DIAMOND_DIGIT_SCALE;
  const halfHeight = DIAMOND_HALF_HEIGHT_SP * scale;
  const a = (digitSize * 0.6 * Math.max(1, text.length)) / 2;
  const b = digitSize * 0.36;
  return { halfWidth: Math.max(halfHeight * 0.85, a / (1 - b / halfHeight) + 0.04 * scale), halfHeight, digitSize };
}

const FRET_BG_HEIGHT_SP = Math.min(
  FRET_FONT_SIZE_SP * 0.85,
  TAB_STRING_SPACING_SP - 0.12
);

/**
 * How far short of the next column a stretched playback mask stops, in ink
 * staff spaces: clear of a two-digit neighbour's own mask (half of 0.75sp·2)
 * plus air. The layout records the span; the paint overlay draws it
 * (`render/playbackInk.ts`), so the goldens never see it.
 */
const MASK_END_CLEAR_SP = 1.0;

/** How far ahead of its column the rest pill starts, in ink staff spaces —
 *  the same air `render/playbackInk.ts` gives a stretched fret mask on its
 *  left, so the two marks begin at the same distance from their beat. */
const REST_PILL_LEAD_SP = 0.4;
/** The width of a rest's invisible target: a one-digit fret's mask, where its digit would stand. */
const REST_TARGET_WIDTH_SP = 0.8;

const ACTIVE_COLOR = 'oklch(0.65 0.22 274)';
const SELECTED_COLOR = 'oklch(0.7 0.15 190)';
// The fret digit's backing rect masks the string line under it, so it must be
// the SCORE PAPER colour — which never inverts with the theme — not the app
// chrome (`--bg-app`, which is dark in dark mode and undefined in the standalone
// preview/embed, where it falls back to black and hides the digit). Carries the
// paper token's own fallback so it resolves even where `--paper` isn't defined.
const FRET_BG_FILL = 'var(--paper, oklch(0.985 0.006 85))';

// ---------- Grace notes and tuplets on the fingerboard ----------

/**
 * Grace digits, relative to full size. The notation staff uses 0.6 for the
 * same job (`GRACE_SCALE`), and matching it is what makes the two staves of a
 * `both` system read as one gesture rather than two decisions.
 */
const GRACE_FRET_SCALE = 0.6;

/**
 * How far above the top string line a tuplet bracket sits: its hooks just
 * clear the fret digits on the top string, so the bracket reads as belonging
 * to the notes rather than to the text above them.
 *
 * Where a technique mark in the lane (`tabTechniqueLaneY`, 0.4sp up) — a
 * hammer-on slur, say — lies under the bracket, `liftTabTuplets` raises that
 * one bracket over it: both belong to the same notes, and overlapping them
 * would make each unreadable. The row frame does not need widening for it:
 * `tightenRows` measures the ink that is actually there.
 */
const TAB_TUPLET_RISE_SP = 1.3;
/** Air between a lifted tuplet bracket and the technique mark under it. */
const TAB_TUPLET_TECHNIQUE_CLEAR_SP = 0.3;
const TAB_TUPLET_BRACKET_THICKNESS_SP = 0.1;
/** Bracket end hooks, pointing down at the staff. */
const TAB_TUPLET_HOOK_SP = 0.5;
const TAB_TUPLET_NUMBER_SIZE_SP = 1.1;
/** White either side of the number, where the bracket breaks for it — about
 *  a third of the number's height, the proportion the notation staff's bracket
 *  keeps around its larger number. */
const TAB_TUPLET_NUMBER_AIR_SP = 0.35;
/** The whole break: the number's estimated advance plus its air either side. */
const TAB_TUPLET_NUMBER_GAP_SP = TAB_TUPLET_NUMBER_SIZE_SP * 0.6 + 2 * TAB_TUPLET_NUMBER_AIR_SP;

// ---------- System header: capo + tuning instructions ----------

const CAPO_FONT_SIZE_SP = 1.1;
const CAPO_RISE_SP = 1.5; // above the top string line
const SETUP_LABEL_GAP_SP = 0.7;
/**
 * How far the setup label keeps above the marks it is lifted over. Tighter than
 * the cohesion clearance text keeps above a staff's own ink: the label is part
 * of one stack over the first bar, and a full staff space at each step read as
 * three separate things.
 *
 * Measured clearances, and the two marks are measured differently. A technique
 * slur is a path, measured exactly, so it gets the air itself. The label is
 * text, measured as if it had descenders, which capitals do not — its box
 * hangs ~0.2sp below the ink — and a tuplet number's box rises ~0.1sp above
 * its digit, so a small clearance there already leaves about half a staff
 * space of white; the 0.1 keeps a number-less bracket, whose line IS measured
 * exactly, off the label.
 */
export const SETUP_LABEL_CLEAR_SP = 0.5;
export const SETUP_LABEL_TUPLET_CLEAR_SP = 0.1;

/** "D" / "C#" / "Eb" — the letter a tuning peg is set to (octave omitted,
 *  like every printed tuning legend). */
function tuningLetter(pitch: { step: string; alter?: number }): string {
  const alter = pitch.alter ?? 0;
  return pitch.step + (alter > 0 ? '#'.repeat(alter) : 'b'.repeat(-alter));
}

/**
 * The player-facing setup instructions, drawn once above the FIRST bar
 * (standard publishing practice — never repeated per system), from the
 * EFFECTIVE context — so a viewer-supplied instrument override renders
 * honestly, exactly like a document declaration:
 *
 *   - A conventional low-to-high tuning label above the top string line when
 *     the effective tuning differs from standard guitar.
 *   - "Capo N" after the tuning label, when a capo is in effect.
 *
 * Letters show the PHYSICAL tuning (no capo shift): they are peg-setting
 * instructions, and the capo label beside them already carries the rest.
 */
export function emitTabSystemHeader(
  ctx: TabPositionContext,
  staffTop: number,
  primitives: Primitive[],
  headingX: number
): void {
  const strings = ctx.strings;
  const standard =
    strings.length === GUITAR_TUNING.length &&
    strings.every(s => GUITAR_TUNING[s.string - 1] === midiOfMnxPitch(s.pitch));
  let capoDx: number | undefined;
  if (!standard) {
    const tuning: Primitive = {
      kind: 'text',
      text: [...strings]
        .sort((a, b) => b.string - a.string)
        .map(entry => tuningLetter(entry.pitch))
        .join('') + (ctx.capo > 0 ? '\u00a0' : ''),
      x: headingX,
      y: staffTop - CAPO_RISE_SP,
      font: 'body',
      size: CAPO_FONT_SIZE_SP,
      anchor: 'start',
      baseline: 'central',
      weight: 600,
      className: 'tab-tuning-letter'
    };
    primitives.push(tuning);
    const bounds = inkEdgesSp(tuning);
    // Both labels share the musical heading anchor. Their handoff is ink, so
    // keep it in dx; the trailing NBSP contributes a preserved space advance
    // to the measured handoff instead of relying on leading SVG whitespace.
    capoDx = bounds.right - tuning.x + SETUP_LABEL_GAP_SP;
  }

  const capo = ctx.capo;
  if (capo > 0) {
    primitives.push({
      kind: 'text',
      text: `Capo ${capo}`,
      x: headingX,
      dx: capoDx,
      y: staffTop - CAPO_RISE_SP,
      font: 'body',
      size: CAPO_FONT_SIZE_SP,
      anchor: 'start',
      baseline: 'central',
      weight: 600,
      className: 'tab-capo'
    });
  }
}

/** Clear setup text against techniques emitted after the note walk. Returns
 * the lift so the standalone tab host can keep its existing score-text stack
 * above the capo; the combined host places score text after this pass. */
export function clearTabCapoTechniques(
  primitives: readonly Primitive[], marks: readonly Primitive[], ink: number, clear = SETUP_LABEL_CLEAR_SP
): number {
  let lift = 0;
  const rows = new Map<number, Array<Extract<Primitive, { kind: 'text' }>>>();
  for (const primitive of primitives) {
    if (primitive.kind !== 'text' || (primitive.className !== 'tab-capo' && primitive.className !== 'tab-tuning-letter')) continue;
    const row = rows.get(primitive.y) ?? [];
    row.push(primitive);
    rows.set(primitive.y, row);
  }
  for (const setup of rows.values()) {
    const boxes = setup.map(primitive => ({ primitive, box: inkEdgesSp(primitive) }));
    const left = Math.min(...boxes.map(({ primitive, box }) => primitive.x + (box.left - primitive.x) * ink));
    const right = Math.max(...boxes.map(({ primitive, box }) => primitive.x + (box.right - primitive.x) * ink));
    const top = Math.min(...boxes.map(({ box }) => box.top));
    const initialBottom = Math.max(...boxes.map(({ box }) => box.bottom));
    let bottom = initialBottom;
    // Keep the old position when the technique is elsewhere (another string,
    // system, or staff). Only marks touching this label's clearance move it.
    for (let pass = 0; pass <= marks.length; pass++) {
      const previous = bottom;
      for (const mark of marks) {
        const edge = inkEdgesSp(mark);
        if (edge.right < left || edge.left > right) continue;
        const shiftedTop = top + bottom - initialBottom;
        if (edge.bottom < shiftedTop - clear || edge.top > bottom + clear) continue;
        bottom = Math.min(bottom, edge.top - clear);
      }
      if (bottom === previous) break;
    }
    const dy = bottom - initialBottom;
    for (const primitive of setup) primitive.y += dy;
    lift = Math.min(lift, dy);
  }
  return lift;
}

/** By the class's first token: a lit bracket also carries `selected`, and under
 *  the viewer's selection paint `SELECTED_CLASS_MARK` — neither stops it being
 *  a bracket, and an exact match left a viewer's brackets on the slurs under them. */
const tupletInkClass = (p: Primitive) => readClassMark(p.className).className?.split(' ')[0];
const isTabTupletInk = (p: Primitive) =>
  (p.kind === 'text' && tupletInkClass(p) === 'tuplet-number') || (p.kind === 'line' && tupletInkClass(p) === 'tuplet-bracket');

/**
 * Each tuplet's number and bracket, as `emitTabTupletBracket` emitted them: one
 * contiguous run per tuplet (its digits are drawn before it, so runs never
 * touch), the number opening a new one.
 */
export function tabTupletGroups(primitives: readonly Primitive[]): Primitive[][] {
  const groups: Primitive[][] = [];
  let open = false;
  for (const p of primitives) {
    if (!isTabTupletInk(p)) { open = false; continue; }
    if (!open || p.kind === 'text') groups.push([]);
    groups.at(-1)!.push(p);
    open = true;
  }
  return groups;
}

/**
 * Raise each tuplet bracket over the technique marks beneath it, and only
 * those: a bracket with nothing under it stays down by its digits. Returns the
 * brackets' ink, which the setup text then clears like any other mark.
 */
export function liftTabTuplets(primitives: readonly Primitive[], marks: readonly Primitive[]): Primitive[] {
  const groups = tabTupletGroups(primitives);
  for (const group of groups) {
    const boxes = group.map(inkEdgesSp);
    const left = Math.min(...boxes.map(b => b.left)), right = Math.max(...boxes.map(b => b.right));
    const top = Math.min(...boxes.map(b => b.top)), initialBottom = Math.max(...boxes.map(b => b.bottom));
    let bottom = initialBottom;
    for (let pass = 0; pass <= marks.length; pass++) {
      const previous = bottom;
      for (const mark of marks) {
        const edge = inkEdgesSp(mark);
        if (edge.right < left || edge.left > right) continue;
        const shiftedTop = top + bottom - initialBottom;
        if (edge.bottom < shiftedTop - TAB_TUPLET_TECHNIQUE_CLEAR_SP || edge.top > bottom + TAB_TUPLET_TECHNIQUE_CLEAR_SP) continue;
        bottom = Math.min(bottom, edge.top - TAB_TUPLET_TECHNIQUE_CLEAR_SP);
      }
      if (bottom === previous) break;
    }
    if (bottom !== initialBottom) for (const p of group) translatePrimitiveY(p, bottom - initialBottom);
  }
  return groups.flat();
}

// ---------- Prefix emission ----------

/** The string lines of one measure's tab staff. */
export function emitTabStaffLines(
  x: number,
  width: number,
  staffTop: number,
  lines: number,
  primitives: Primitive[]
): void {
  // Staff lines (drawn as primitives — per SMuFL guidance, don't use staff6Lines glyph)
  for (let s = 0; s < lines; s++) {
    const lineY = staffTop + s * TAB_STRING_SPACING_SP;
    primitives.push({
      kind: 'line',
      x1: x, y1: lineY, x2: x + width, y2: lineY,
      thickness: TAB_STAFF_LINE_THICKNESS_SP,
      className: 'staff-line', role: 'frame'
    });
  }
}

/** The TAB clef, centred on the staff. */
export function emitTabClef(clefX: number, staffTop: number, lines: number, primitives: Primitive[]): void {
  const small = lines < TAB_STAFF_LINES;
  primitives.push({
    kind: 'glyph',
    glyph: small ? '4stringTabClef' : '6stringTabClef',
    x: clefX,
    y: staffTop + tabStaffHeight(lines) / 2,
    scale: small
      ? (tabStaffHeight(Math.max(lines, SMALL_TAB_CLEF_MIN_LINES)) * SMALL_TAB_CLEF_FIT) / SMALL_TAB_CLEF_HEIGHT_SP
      : TAB_CLEF_SCALE,
    className: 'tab-clef'
  });
}

/** Time signature, tab style: digits centred in the staff's upper/lower halves. */
/** A SMuFL time-signature digit's advance, so a multi-digit figure (12/8)
 *  lays its digits side by side instead of on top of each other — the
 *  overprint core-measure-attributes-gaps.md found on both staves. A single
 *  digit gets no offset, so every existing golden holds. */
const TIME_SIG_DIGIT_ADVANCE_SP = 1.8;

export function timeSigDigitDx(k: number, digits: number): number | undefined {
  if (digits <= 1) return undefined;
  return (k - (digits - 1) / 2) * TIME_SIG_DIGIT_ADVANCE_SP;
}

export function emitTabTimeSig(
  timeSig: { count: number; unit: number; display?: 'common' | 'cut' },
  centreX: number,
  staffTop: number,
  lines: number,
  primitives: Primitive[]
): void {
  // `display: common/cut` → the symbol on the staff's middle, as the
  // notation staff draws it (item 5: the tab staff always drew digits).
  if (timeSig.display === 'common' || timeSig.display === 'cut') {
    primitives.push({
      kind: 'glyph',
      glyph: timeSig.display === 'cut' ? 'timeSigCutCommon' : 'timeSigCommon',
      x: centreX,
      y: staffTop + tabStaffHeight(lines) / 2,
      anchor: 'middle',
      className: 'time-sig'
    });
    return;
  }
  const height = tabStaffHeight(lines);
  // The digits are 2sp tall: on a staff under 4sp they would overlap at
  // the quarter points, so they keep 1sp either side of the middle instead.
  const numCenterY = staffTop + (height >= 4 ? height / 4 : height / 2 - 1);
  const denCenterY = staffTop + (height >= 4 ? (3 * height) / 4 : height / 2 + 1);

  // SMuFL time-sig digits have their alphabetic baseline at the visual
  // centre of the digit, so y = centre directly.
  const count = String(timeSig.count);
  const unit = String(timeSig.unit);
  for (const [k, digit] of [...count].entries()) {
    primitives.push({
      kind: 'glyph',
      glyph: 'timeSig' + digit,
      x: centreX,
      ...(timeSigDigitDx(k, count.length) !== undefined ? { dx: timeSigDigitDx(k, count.length) } : {}),
      y: numCenterY,
      anchor: 'middle',
      className: 'time-sig-num'
    });
  }
  for (const [k, digit] of [...unit].entries()) {
    primitives.push({
      kind: 'glyph',
      glyph: 'timeSig' + digit,
      x: centreX,
      ...(timeSigDigitDx(k, unit.length) !== undefined ? { dx: timeSigDigitDx(k, unit.length) } : {}),
      y: denCenterY,
      anchor: 'middle',
      className: 'time-sig-den'
    });
  }
}

// ---------- Event emission ----------

export interface EmitTabVoicesArgs {
  /** The staff's voices for this measure (already staff-filtered/resolved). */
  voices: readonly Pick<MnxSequence, 'content'>[];
  /** Per voice, per event: the plan's column slot (same table both layouts read). */
  slots: readonly (readonly EventSlot[])[];
  staffTop: number;
  /**
   * The plan's ink ratio (core-ink-priced-columns.md). Every offset FROM the
   * column centre is ink and scales by it — here, the half-width that places
   * the knock-out rect's left edge. The rect's *width* is emitted on the
   * vertical scale already (`emitRect` uses `ky` for a non-`spanW` rect), so
   * leaving the left edge unscaled slid the rect right of the digit it masks
   * and the fret number read as left-aligned against the string line.
   */
  ink: number;
  /** The plan's column geometry (`plan.columns`) — the inner-column walk
   *  reads the same widths the plan priced. */
  columns: ColumnGeometry;
  measureIndex: number;
  entryIndex?: number;
  occurrenceOrdinal?: number;
  performedNoteKeys?: Set<string>;
  activeNoteIds: readonly string[];
  selectedNoteIds: readonly string[];
  /** Record each fret mask's duration end (`RectPrim.spanEndX`) for the
   *  playback paint. Off for the goldens, on for the live viewer. */
  durationSpans?: boolean;
  /**
   * Synthesize positional keys for id-less notes. Only a staff showing exactly
   * the staff-1-of-first-part traversal that jsonView mirrors may do this;
   * elsewhere id-less notes simply aren't clickable.
   */
  synthesizeKeys: boolean;
  keyPartIndex?: number;
  keyStaffIndex?: number;
  primitives: Primitive[];
  index: SpatialIndex;
  /** Forgiving render: a throwing event reports here, never kills the bar. */
  onIssue: (message: string) => void;
  /**
   * The effective string set (document declaration or viewer override, capo
   * applied) — the derivation context for every fret drawn. Callers must
   * resolve it first; a staff with no context draws no frets at all.
   */
  positionContext: TabPositionContext;
  /** This measure's system row, and where its end barline sits: a technique
   *  mark lasts the note's duration and may travel to a note on another row,
   *  so both are geometry the post-pass cannot recover from a primitive. */
  row: number;
  measureEndX: number;
  /** Where the technique post-pass's sites are gathered
   *  (roadmap/complete/core-guitar-technique.md). One collector per tab staff. */
  technique: TechniqueCollector;
  /**
   * Whether this staff draws its own tuplet brackets.
   *
   * True for the STANDALONE tab view, where the bracket is the only thing
   * saying a group is a triplet. False in the `both` system: the notation staff
   * directly above draws the same bracket over the same columns, and printing
   * it twice is how one gesture starts reading as two.
   */
  showTupletBrackets: boolean;
  /** Tie continuations, shared by every measure the layout walks. */
  ties: TabTies;
  /** Arpeggio / non-arpeggio by the note id that starts the span — the same
   *  map the notation staff draws from (`collectSpanMarks`). */
  spanMarks?: ReadonlyMap<string, SpanMarks>;
}

/**
 * A tied note is still ringing, so tab leaves its digit out: the string has
 * already been struck. Only a continuation whose origin sits on an EARLIER
 * system draws, in parentheses — a line must not open on a silent string.
 */
export interface TabTies {
  /** Continuation id → the id of the note it continues (`spacing.ts` `tieOrigins`). */
  originOf: ReadonlyMap<string, string>;
  /** The system row each note id was drawn on, filled in as the layout walks. */
  rowOf: Map<string, number>;
}

/**
 * Fret digits (with their string-line knock-out rects) for one measure of one
 * tab staff, plus index entries for click/highlight.
 */
/**
 * Where a container's inner events sit, in absolute x.
 *
 * A tuplet's inner events are columns of their own in the plan, which lists
 * where each landed on the item's slot (`EventSlot.inner`) — the notation
 * layout reads the very same list, so the two staves cannot drift apart. A
 * grace run is one rigid column; its notes are a walk of `columns.grace`.
 *
 * `endX` is the next inner column, or the container's own end: a bend curve
 * drawn across a tuplet member must stop at the next member, not at the bar.
 */
export function innerColumns(
  container: MnxGrace | MnxTuplet,
  slot: EventSlot,
  ink: number,
  columns: ColumnGeometry = DEFAULT_COLUMNS
): { event: MnxEvent; x: number; endX: number }[] {
  const events = container.content;
  // Nested tuplet geometry is not supported; do not invent child coordinates.
  if (events.some(event => !isTimedEvent(event))) return [];
  const xs = isTuplet(container)
    ? slot.inner ?? []
    : events.map((_, j) => slot.x + j * columns.grace * ink);

  return events.map((event, j) => ({
    event: event as MnxEvent,
    x: xs[j],
    // The last inner event ends where its own column does; there is no next
    // slot to ask, and the bar's end would be a lie for a grace note.
    endX: xs[j + 1] ?? xs[j] + columns.core * ink
  }));
}

/**
 * A tuplet's bracket and number over a tab staff.
 *
 * Always bracketed, unlike the notation staff — there, a fully beamed group
 * puts its number on the beam and needs no bracket, but a tab staff draws no
 * beams at all, so the bracket is the only thing that says where the group
 * begins and ends. `bracket: 'no'` is still honoured: it is an explicit
 * instruction, not an inference.
 */
function emitTabTupletBracket(
  tuplet: MnxTuplet,
  firstX: number,
  lastX: number,
  staffTop: number,
  staffHeight: number,
  primitives: Primitive[],
  side: 'above' | 'below' = 'above',
  lit?: { selects?: string; selected: boolean }
): void {
  // Below the staff, the bracket mirrors: the same distance under the bottom
  // string, its hooks pointing UP at the notes it covers.
  const y = side === 'above' ? staffTop - TAB_TUPLET_RISE_SP : staffTop + staffHeight + TAB_TUPLET_RISE_SP;
  const hook = side === 'above' ? TAB_TUPLET_HOOK_SP : -TAB_TUPLET_HOOK_SP;
  const number = tuplet.showNumber === 'noNumber' ? null : String(tuplet.inner.multiple);
  // Lit while the cursor is inside it (the selection paint, selectionHooks.ts):
  // the class is the whole of it, and the viewer colours a `.selected` bracket
  // as it colours the enclosure — so the bracket says whose triplet it is.
  const litClass = lit?.selected ? ' selected' : lit?.selects ? SELECTED_CLASS_MARK : '';
  const hooked = lit?.selects ? { selects: lit.selects } : {};

  if (number !== null) {
    primitives.push({
      kind: 'text',
      text: number,
      x: (firstX + lastX) / 2,
      y,
      font: 'body',
      size: TAB_TUPLET_NUMBER_SIZE_SP,
      anchor: 'middle',
      baseline: 'central',
      className: 'tuplet-number' + litClass,
      ...hooked
    });
  }

  if (tuplet.bracket === 'no') return;

  const centre = (firstX + lastX) / 2;
  const gap = number === null ? 0 : TAB_TUPLET_NUMBER_GAP_SP / 2;
  // Two arms with the number in the break between them, and a hook at each
  // outer end pointing down at the notes the group covers.
  for (const [x1, x2] of [
    [firstX, centre - gap],
    [centre + gap, lastX]
  ]) {
    if (x2 <= x1) continue;
    primitives.push({
      kind: 'line',
      x1, y1: y, x2, y2: y,
      thickness: TAB_TUPLET_BRACKET_THICKNESS_SP,
      className: 'tuplet-bracket' + litClass,
      ...hooked
    });
  }
  for (const x of [firstX, lastX]) {
    primitives.push({
      kind: 'line',
      x1: x, y1: y, x2: x, y2: y + hook,
      thickness: TAB_TUPLET_BRACKET_THICKNESS_SP,
      className: 'tuplet-bracket' + litClass,
      ...hooked
    });
  }
}

/**
 * Which voice's tuplet brackets hang BELOW the tab staff: in a bar with more
 * than one sounding voice, the one lowest in register — the engraver's rule
 * for two voices on one staff, the same that sends a lower voice's stems down
 * (the owner, 2026-11-08: a bass-voice triplet bracketed above the staff read
 * as belonging to the melody). By sound, not by number: in a fingerstyle
 * arrangement voice 1 is as often the bass as the tune. Null in a one-voice
 * bar, where every bracket stays above.
 */
function lowestTabVoice(voices: readonly MnxSequence[]): number | null {
  const means: { voiceIndex: number; mean: number }[] = [];
  voices.forEach((sequence, voiceIndex) => {
    const pitches: number[] = [];
    const visit = (items: readonly unknown[]) => {
      for (const item of items) {
        if (isTuplet(item as never) || isGrace(item as never)) visit((item as { content: unknown[] }).content);
        else for (const note of (item as MnxEvent).notes ?? []) pitches.push(midiOfMnxPitch(note.pitch));
      }
    };
    visit(sequence.content);
    if (pitches.length) means.push({ voiceIndex, mean: pitches.reduce((a, b) => a + b, 0) / pitches.length });
  });
  if (means.length < 2) return null;
  return means.reduce((low, v) => (v.mean < low.mean ? v : low)).voiceIndex;
}

export function emitTabVoices(args: EmitTabVoicesArgs): void {
  const {
    voices, slots, staffTop, ink, columns, measureIndex, positionContext,
    activeNoteIds, selectedNoteIds, durationSpans, synthesizeKeys, primitives, index, onIssue,
    row, measureEndX, technique: techniqueSites, showTupletBrackets, ties
  } = args;
  const laneY = tabTechniqueLaneY(staffTop);
  const staffHeight = tabStaffHeight(tabLineCount(positionContext));

  // A note written in two voices at one fingerboard position is ONE note.
  // Both copies land on the same digit, so drawing the second is redundant
  // (and doubles the glyph's anti-aliasing). Keyed by column + string + fret,
  // so a genuine conflict — different frets, one string — still draws both
  // and stays visible next to its red badge.
  const drawnFrets = new Set<string>();

  // Where each string is struck in this bar, in any voice, and the playback
  // masks that stretch along it. A string struck again stops what was ringing
  // on it, so a mask ends at the next strike on its string even when that
  // strike is another voice's — a held bass note must not cover the melody's
  // later digit on the same string (Teen Spirit bar 14).
  const strikes: { str: number; x: number }[] = [];
  const spans: { rect: RectPrim; str: number; x: number }[] = [];

  /**
   * One event's fret digits, wherever it sits: directly in the sequence, or
   * inside a grace or tuplet container.
   *
   * `containerIndex` and `scale` are the whole of the difference. The key a
   * digit carries has to be the one `model/noteWalk.ts` produces for that note
   * — nested for container content — or the editor cannot address what the
   * renderer drew, and `harness/conformance/note-keys.test.ts` says so over the
   * whole corpus.
   */
  const drawEvent = (input: {
    event: MnxEvent;
    eventIndex: number;
    containerIndex?: ContainerIndex;
    eventX: number;
    eventEndX: number;
    /** Digit size relative to full — < 1 for grace notes. */
    scale: number;
    voiceKey: string;
    ordinal: number;
    voiceIndex: number;
  }): void => {
    const {
      event, eventIndex, containerIndex, eventX, eventEndX, scale, voiceKey, ordinal, voiceIndex
    } = input;
    if (event.rest) {
      // Tab convention: rests in tab-only view consume time but aren't
      // drawn. (When tab pairs with a notation staff, rests live there.)
      //
      // The PLAYHEAD still has to be able to stand here. A tab reader
      // following a performance otherwise loses it at every rest: the staff
      // goes blank, and blank is also what a bar of held notes looks like.
      // So the rest gets an invisible pill on the centre band — the same
      // shape as a sounding digit's mask, at the same height, spanning the
      // rest's own duration, drawn hollow by the viewer's stylesheet only
      // while the playhead is inside it (`render/playbackInk.ts`).
      //
      // It is emitted under `durationSpans`, the flag the viewer passes and
      // the goldens never do, so the committed engraving is untouched. The
      // pill carries `playbackId` only: it spans the whole rest, and a
      // selection or a click wants the rest's ONSET.
      //
      // That is the second mark: an invisible target where the rest's digit
      // would stand, carrying the rest's `sourceId` (core-tab-rest-targets).
      // Without one the tab had nothing to name a rest by, so the cursor
      // guessed its column from a fraction of the bar, a press on it found
      // no column, and the selection had nothing to enclose — four fixes in
      // core-rung-insert went round that gap before it was closed here.
      if (durationSpans) {
        // The key notation spells for the same rest (`layout/notation.ts`),
        // so one playhead lookup lights both staves of the combined view — and,
        // in a tuplet, its container index, so each rest of a triplet is its own.
        const restKey = event.id ?? (synthesizeKeys
          ? syntheticEventKey({
              partIndex: args.keyPartIndex ?? 0,
              measureIndex,
              staffIndex: args.keyStaffIndex ?? 1,
              voiceIndex,
              eventIndex,
              ...(containerIndex === undefined ? {} : { containerIndex })
            })
          : undefined);
        if (restKey !== undefined) {
          primitives.push({
            kind: 'rect',
            x: eventX - (REST_TARGET_WIDTH_SP / 2) * ink,
            y: staffTop + staffHeight / 2 - FRET_BG_HEIGHT_SP / 2,
            w: REST_TARGET_WIDTH_SP,
            h: FRET_BG_HEIGHT_SP,
            fill: 'transparent',
            className: 'rest tab-rest', role: 'event',
            sourceId: restKey
          });
          primitives.push({
            kind: 'rect',
            x: eventX - REST_PILL_LEAD_SP * ink,
            y: staffTop + staffHeight / 2 - FRET_BG_HEIGHT_SP / 2,
            w: eventEndX - MASK_END_CLEAR_SP - (eventX - REST_PILL_LEAD_SP * ink),
            h: FRET_BG_HEIGHT_SP,
            spanW: true,
            radius: FRET_BG_HEIGHT_SP / 2,
            className: 'tab-rest-pill',
            playbackId: restKey
          });
        }
      }
      return;
    }
    if (!event.notes || event.notes.length === 0) return;

    const fontSize = FRET_FONT_SIZE_SP * scale;
    const bgHeight = FRET_BG_HEIGHT_SP * scale;
    const positions = resolveEventPositions(event.notes, positionContext);
    // Per-note selection keys: real ids, or synthesized positional keys
    // for id-less documents (see src/model/noteKeys.ts).
    const noteIds = event.notes.map((n, idx) =>
      synthesizeKeys
        ? noteKeyAt(n, measureIndex, voiceIndex, eventIndex, idx, containerIndex, args.keyPartIndex, args.keyStaffIndex)
        : n.id
    );
    const primaryNoteId = noteIds[0];

    for (let k = 0; k < positions.length; k++) {
      const pos = positions[k];
      // Unplayable (no position derivable): draw nothing — the red badge
      // comes from validate.ts, never a silently clamped digit.
      if (pos === null) continue;
      const noteId = noteIds[k] ?? primaryNoteId;

      // Per NOTE, not per event: the editor's cursor is one note of a
      // chord, and highlighting the whole event would erase it.
      const isActive = noteId !== undefined && activeNoteIds.includes(noteId);
      const isSelected = noteId !== undefined && selectedNoteIds.includes(noteId);
      const fretFill = isActive ? ACTIVE_COLOR : isSelected ? SELECTED_COLOR
        : selectionHooked(selectedNoteIds) ? selectionMark('n', [noteId]) : undefined;

      // A tie continuation keeps ringing: no digit, unless its origin was
      // drawn on an earlier system (`TabTies`). It never claims the slot, so
      // a real attack at the same fingerboard position still draws.
      const note = event.notes[k];
      const origin = note?.id !== undefined ? ties.originOf.get(note.id) : undefined;
      if (note?.id !== undefined) ties.rowOf.set(note.id, row);
      const continued = origin !== undefined && ties.rowOf.get(origin) === row;
      const carried = origin !== undefined && !continued;

      const fretSlot = `${Math.round(eventX * 1e4)}:${pos.str}:${pos.fret}`;
      if (!continued) {
        if (drawnFrets.has(fretSlot)) continue;
        drawnFrets.add(fretSlot);
      }
      if (origin === undefined) strikes.push({ str: pos.str, x: eventX });

      const stringY = staffTop + (pos.str - 1) * TAB_STRING_SPACING_SP;
      // A harmonic is the one technique that changes the DIGIT rather than
      // adding a mark beside it: `<12>` is how a tab reader is told the
      // fret is a node to touch, not a note to stop. Drawn here, with the
      // digit, so one mask still covers exactly one text.
      const technique = note ? techniqueOf(note) : undefined;
      // A harmonic touched at a node above the fret held (artificial, tapped)
      // prints the TOUCH fret in a diamond, as published tab does; the fret
      // held is implied an octave below, and printed before the diamond when
      // the node is anything else (`7◇17`).
      const diamond = !technique?.dead && pos.touch !== undefined && technique?.harmonic !== undefined &&
        isTouchedHarmonic(technique.harmonic.type);
      // A dead note replaces the digit outright: `x` says "struck, not
      // stopped", and the fret it would have been is not the point.
      const digits = technique?.dead
        ? 'x'
        : diamond
          ? String(pos.touch)
          : technique?.harmonic
            ? harmonicFretText(String(pos.fret))
            : String(pos.fret);
      const fretStr = carried ? `(${digits})` : digits;
      const charWidthSp = fontSize * 0.6 * Math.max(1, fretStr.length);
      const held = diamond && pos.touch! - pos.fret !== 12 ? String(pos.fret) : undefined;
      const shape = diamond ? diamondShape(fretStr, fontSize, scale) : undefined;

      // The geometry the technique post-pass draws against — recorded even
      // when this note carries none, because another note's hammer-on may
      // name it as its destination. A grace records a site too (ordinal -1):
      // the slide or hammer-on INTO the beat it decorates is the commonest
      // thing a guitar grace does, and the site is what lets the line start
      // at the small digit.
      {
        if (!args.performedNoteKeys || (noteId && args.performedNoteKeys.has(noteId))) recordSite(techniqueSites, {
          ...(args.entryIndex === undefined ? {} : {entryIndex: args.entryIndex}),
          x: eventX,
          endX: eventEndX,
          y: stringY,
          laneY,
          row,
          halfWidthSp: charWidthSp / 2,
          voiceKey,
          ordinal,
          fret: pos.fret,
          ...(note?.id !== undefined ? { noteId: occurrenceKey(note.id, args.occurrenceOrdinal) } : {}),
          ...(technique ? { technique } : {})
        });
      }
      if (continued) continue;

      // Background rect obscures the staff line under the digit. Its width
      // is drawn on the ink scale, so its left edge is placed on it too —
      // otherwise the mask and the digit come apart as the staff grows.
      const air = FRET_MASK_AIR * fontSize * 0.6;
      const heldWidthSp = held ? fontSize * 0.6 * held.length : 0;
      // Either side of the event's x, in ink: the digits, or the diamond,
      // plus a little air. The mask stays centred on what it masks; a held
      // fret before the diamond gets a mask of its own, below.
      const halfSp = shape ? shape.halfWidth + air : charWidthSp / 2 + air;
      if (held) primitives.push({
        kind: 'rect',
        x: eventX - (shape!.halfWidth + DIAMOND_HELD_GAP_SP + heldWidthSp + air) * ink,
        y: stringY - bgHeight / 2,
        w: DIAMOND_HELD_GAP_SP + heldWidthSp + air,
        h: bgHeight,
        fill: FRET_BG_FILL,
        className: 'harmonic-held-bg',
        sourceId: noteId
      });
      const mask: RectPrim = {
        kind: 'rect',
        x: eventX - halfSp * ink,
        y: stringY - bgHeight / 2,
        w: 2 * halfSp,
        h: bgHeight,
        fill: FRET_BG_FILL,
        className: 'fret-bg',
        sourceId: noteId,
        // The note's own duration — the next column in this voice, or the
        // bar's end — is what the playback mask stretches to; the end of the
        // walk cuts it short at a later strike on the same string.
        ...(durationSpans ? { spanEndX: eventEndX, spanEndDx: -MASK_END_CLEAR_SP } : {})
      };
      primitives.push(mask);
      if (durationSpans) spans.push({ rect: mask, str: pos.str, x: eventX });
      const fretClass = (isActive ? ' active' : '') +
        (isSelected ? ' selected' : fretFill !== undefined && !isActive ? SELECTED_CLASS_MARK : '');
      if (shape) {
        const { halfWidth: w, halfHeight: h } = shape;
        const corners: [number, number][] = [[-w, 0], [0, -h], [w, 0], [0, h]];
        corners.forEach(([dx1, dy1], c) => {
          const [dx2, dy2] = corners[(c + 1) % 4];
          primitives.push({
            kind: 'line',
            x1: eventX, dx1, y1: stringY + dy1,
            x2: eventX, dx2, y2: stringY + dy2,
            thickness: DIAMOND_THICKNESS_SP * scale,
            ...(fretFill !== undefined ? { stroke: fretFill } : {}),
            className: 'harmonic-diamond' + fretClass,
            sourceId: noteId
          });
        });
        if (held) primitives.push({
          kind: 'text',
          text: held,
          x: eventX,
          dx: -(w + DIAMOND_HELD_GAP_SP + heldWidthSp / 2),
          y: stringY,
          font: 'fret',
          size: fontSize,
          anchor: 'middle',
          baseline: 'central',
          weight: FRET_FONT_WEIGHT,
          fill: fretFill,
          className: 'harmonic-held' + fretClass,
          sourceId: noteId
        });
      }
      primitives.push({
        kind: 'text',
        text: fretStr,
        x: eventX,
        y: stringY,
        font: 'fret',
        size: shape ? shape.digitSize : fontSize,
        anchor: 'middle',
        baseline: 'central',
        weight: FRET_FONT_WEIGHT,
        fill: fretFill,
        role: 'event',
        className: 'fret-number' + fretClass,
        sourceId: noteId
      });
    }

    // Arpeggio / non-arpeggio: beside the digits, from the span's first note to
    // its last (the event's outermost digit when the end is not here). Tab
    // stacks pitch the way notation does — highest string on top — so the
    // wave and its arrowhead read the same on both staves.
    if (args.spanMarks) {
      const startIdx = event.notes.findIndex(n => n.id !== undefined && args.spanMarks!.has(n.id));
      const drawn = positions.flatMap((pos, k) => (pos ? [{ k, y: staffTop + (pos.str - 1) * TAB_STRING_SPACING_SP, pos }] : []));
      const start = drawn.find(d => d.k === startIdx);
      if (start) {
        const marks = args.spanMarks.get(event.notes[startIdx].id!)!;
        const endId = marks.arpeggio?.span.end ?? marks.nonArpeggio?.span.end;
        const end = drawn.find(d => event.notes![d.k].id === endId);
        const ys = drawn.map(d => d.y);
        const other = end?.y ?? (start.y === Math.max(...ys) ? Math.min(...ys) : Math.max(...ys));
        const widest = Math.max(...drawn.map(d => fontSize * 0.6 * Math.max(1, String(d.pos!.fret).length)));
        emitSpanMarks({
          // The digits' knock-out masks sit on the string lines, so the wave
          // needs more air than a notehead would to read as its own mark.
          leftInkX: eventX - (widest / 2) * ink - TAB_ARPEGGIO_EXTRA_GAP_SP,
          yTop: Math.min(start.y, other),
          yBottom: Math.max(start.y, other),
          marks,
          primitives
        });
      }
    }

    if (primaryNoteId) {
      index.set(primaryNoteId, { measureIndex, voiceIndex, eventIndex });
      // Also index the chord notes — they all click-target the same event.
      for (const id of noteIds) {
        if (id !== undefined && id !== primaryNoteId && !index.has(id)) {
          index.set(id, { measureIndex, voiceIndex, eventIndex });
        }
      }
    }
  };

  const belowVoice = lowestTabVoice(voices);
  voices.forEach((sequence, voiceIndex) => {
    sequence.content.forEach((item, eventIndex) => {
      const slot = slots[voiceIndex]?.[eventIndex];
      if (!slot) return;
      const voiceKey = `${voiceIndex}`;
      // The item's own duration, in x: where the next column starts, or the
      // bar's end barline. A vibrato wiggle and a bend curve draw across it.
      const itemEndX = slots[voiceIndex]?.[eventIndex + 1]?.x ?? measureEndX;

      // Containers hold events, and the plan reserved ONE slot for the whole
      // container — its first inner column. The inner columns are then walked
      // exactly as the notation layout walks them (`emitTupletGroup`,
      // `emitGraceGroup`), because both staves read the one plan and a walk
      // that disagreed with it by a term would slide the tab out of column.
      if (isGrace(item) || isTuplet(item)) {
        const inner = innerColumns(item, slot, ink, columns);
        inner.forEach(({ event, x, endX }, containerIndex) => {
          try {
            drawEvent({
              event,
              eventIndex,
              containerIndex,
              eventX: x,
              eventEndX: endX,
              // A grace is small on tab for the same reason it is small on the
              // notation staff: it is an ornament, and a full-size digit would
              // read as part of the beat it decorates.
              scale: isGrace(item) ? GRACE_FRET_SCALE : 1,
              voiceKey,
              // Un-timed events take no technique ordinal: the ordinals number
              // the beats a palm-mute run spans, and a grace is not one of
              // them. It still records a site, so a technique it carries
              // (a slide or hammer-on into its principal) is drawn.
              ordinal: isGrace(item) ? -1 : nextOrdinal(techniqueSites, voiceKey),
              voiceIndex
            });
          } catch (e) {
            onIssue((e as Error).message);
          }
        });
        if (isTuplet(item) && showTupletBrackets && inner.length > 0) {
          // The notes it holds, keyed as their digits are: any one selected lights it.
          const keys = inner.flatMap(({ event }, containerIndex) => (event.notes ?? []).map((n, idx) =>
            synthesizeKeys
              ? noteKeyAt(n, measureIndex, voiceIndex, eventIndex, idx, containerIndex, args.keyPartIndex, args.keyStaffIndex)
              : n.id).filter((id): id is string => id !== undefined));
          emitTabTupletBracket(
            item,
            inner[0].x,
            inner[inner.length - 1].x,
            staffTop,
            staffHeight,
            primitives,
            voiceIndex === belowVoice ? 'below' : 'above',
            {
              selected: keys.some(key => selectedNoteIds.includes(key)),
              ...(selectionHooked(selectedNoteIds) ? { selects: selectionMark('n', keys) } : {})
            }
          );
        }
        return;
      }

      // Tremolos still aren't drawn on tab — the plan reserves their columns,
      // so the staves stay aligned in the "both" view. Unknown item kinds were
      // recorded by the plan.
      if (!isTimedEvent(item)) return;

      try {
        drawEvent({
          event: item,
          eventIndex,
          eventX: slot.x,
          eventEndX: itemEndX,
          scale: 1,
          voiceKey,
          ordinal: nextOrdinal(techniqueSites, voiceKey),
          voiceIndex
        });
      } catch (e) {
        onIssue((e as Error).message);
      }
    });
  });

  for (const span of spans) {
    for (const strike of strikes) {
      if (strike.str === span.str && strike.x > span.x + 1e-6 && strike.x < span.rect.spanEndX!) span.rect.spanEndX = strike.x;
    }
  }
}
