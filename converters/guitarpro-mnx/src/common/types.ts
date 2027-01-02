/**
 * MNX types used by this converter.
 *
 * These MIRROR the canonical definitions in `src/model/mnx.ts`. They are
 * duplicated rather than imported because this is a standalone npm package and
 * TypeScript's `rootDir` will not emit declarations for sources outside it.
 *
 * The duplication is deliberately NOT the safety mechanism — `tests/` validates
 * every document this converter produces against the precompiled JSON Schemas
 * (`worker/generated/validate-mnx.mjs` + `validate-extensions.mjs`), which is the real
 * contract and catches drift these interfaces never could. If you extend these,
 * mirror `src/model/mnx.ts` exactly; do not invent shapes here.
 */

export type MnxStep = 'C' | 'D' | 'E' | 'F' | 'G' | 'A' | 'B';

export interface MnxPitch {
  step: MnxStep;
  octave: number;
  alter?: number;
}

export interface MnxRhythmicPosition {
  fraction: [number, number];
}

export type MnxNoteValueBase =
  | 'duplexMaxima' | 'maxima' | 'longa' | 'breve'
  | 'whole' | 'half' | 'quarter' | 'eighth'
  | '16th' | '32nd' | '64th' | '128th' | '256th' | '512th' | '1024th'
  | '2048th' | '4096th';

export interface MnxNoteValue {
  base: MnxNoteValueBase;
  dots?: number;
}

// ---- MNX Lab extensions v6 (`_x.mnxLab`) — see docs/mnx-extensions.md ----
// Since v5, `string`/`fret`/`fingering` sit FLAT on the vendor dict (`fret` is
// optional and non-authoritative — validation only; converters keep writing it
// because the source formats store both). Only `technique` and `staffKind`
// remain under `tab`.

/** One control point on a bend curve. */
export interface MnxBendPoint {
  /** Fraction of the note's own duration: 0 = onset, 1 = release. */
  position: number;
  /** Offset from the written pitch in SEMITONES (MNX `pitch.alter` units). */
  alter: number;
}

export type MnxHarmonicType =
  | 'natural' | 'artificial' | 'pinch' | 'tap' | 'semi' | 'feedback';

export interface MnxTabTechnique {
  /** A bend as a curve. A pre-bend is a first point at 0 with a non-zero
   *  `alter`; a release is any later point whose `alter` decreases. */
  bend?: { points: MnxBendPoint[] };
  slide?: {
    type: 'shift' | 'legato' | 'slideIn' | 'slideOut';
    direction?: 'up' | 'down';
    target?: string;
  };
  /** Hammer-on or pull-off — one adornment (v6); direction implicit in the pitches. */
  hammerPull?: { target: string };
  vibrato?: boolean;
  harmonic?: {
    type: MnxHarmonicType;
    touchingPitch?: MnxPitch;
  };
  palmMute?: boolean;
  dead?: boolean;
}

/** A chord root or bass note: an MNX pitch minus the octave. */
export interface MnxHarmonyStep {
  step: MnxStep;
  alter?: number;
}

export type MnxHarmonyQuality =
  | 'major' | 'minor' | 'augmented' | 'diminished'
  | 'dominantSeventh' | 'majorSeventh' | 'minorSeventh' | 'diminishedSeventh'
  | 'augmentedSeventh' | 'halfDiminished' | 'majorMinor'
  | 'majorSixth' | 'minorSixth'
  | 'dominantNinth' | 'majorNinth' | 'minorNinth'
  | 'dominantEleventh' | 'majorEleventh' | 'minorEleventh'
  | 'dominantThirteenth' | 'majorThirteenth' | 'minorThirteenth'
  | 'suspendedSecond' | 'suspendedFourth'
  | 'neapolitan' | 'italian' | 'french' | 'german' | 'pedal' | 'power' | 'tristan'
  | 'other' | 'none';

export interface MnxHarmonyDegree {
  value: number;
  alter?: number;
  type: 'add' | 'alter' | 'subtract';
}

/** One chord symbol on the global timeline. No duration — a chord lasts until
 *  the next one. `text` appears only when the source's literal spelling differs
 *  from what a consumer would render from the structure. */
export interface MnxHarmony {
  location: { fraction: [number, number] };
  root?: MnxHarmonyStep;
  quality: MnxHarmonyQuality;
  bass?: MnxHarmonyStep;
  degrees?: MnxHarmonyDegree[];
  text?: string;
}

/** A label on a global measure: `rehearsal` is an index into the score ("A"),
 *  `section` names a formal unit of the piece ("Verse 1"). A property OF the
 *  measure, like `key` and `time` — not positioned within it, because a
 *  rehearsal mark indexes a bar and a section begins at a barline. */
export interface MnxMeasureLabel {
  label: string;
  color?: string;
}

/** A textual or symbolic instruction at a point in a part's measure. Shaped like
 *  `dynamic-group`. Carries no typography. **Proposed, not adopted.** */
export interface MnxDirection {
  position: { fraction: [number, number] };
  text?: string;
  glyphs?: string[];
  orient?: 'above' | 'auto' | 'below' | 'between';
  staff?: number;
  voice?: string;
  color?: string;
}

/** The performed feel of a pair of equal note values, as a ratio on a unit.
 *  See `src/model/mnx.ts` — and `common/swing.ts` for the Guitar Pro table. */
export interface MnxLabSwing {
  ratio: [number, number];
  unit: MnxNoteValue;
  style?: string;
  text?: string;
}

export const MNX_JUMP_TYPES = ['segno', 'dsalfine'] as const;
export type MnxJumpType = typeof MNX_JUMP_TYPES[number];
export const MNX_LAB_JUMP_TYPES = [
  'toCoda', 'daCapo', 'daCapoAlFine', 'daCapoAlCoda',
  'dalSegno', 'dalSegnoAlFine', 'dalSegnoAlCoda'
] as const;
export type MnxLabJumpType = typeof MNX_LAB_JUMP_TYPES[number];
export type NavigationJumpType = MnxJumpType | MnxLabJumpType;

export interface MnxLabNavigationMark {
  id: string;
  kind: 'segno' | 'coda';
  count?: 1 | 2;
  location: MnxRhythmicPosition;
  color?: string;
}

export interface MnxLabNavigationJump {
  type: MnxLabJumpType;
  location: MnxRhythmicPosition;
  target?: string;
  resumeAt?: string;
  text?: string;
}

export interface MnxLabNavigation {
  marks?: MnxLabNavigationMark[];
  jumps?: MnxLabNavigationJump[];
}

export interface MnxGlobalMeasureExtension {
  harmonies?: MnxHarmony[];
  swing?: MnxLabSwing;
  navigation?: MnxLabNavigation;
}

export interface MnxTabNoteExtension {
  technique?: MnxTabTechnique;
}

export interface MnxNoteExtension {
  /** The performer's choice; 1 = highest-pitched string. */
  string?: number;
  /** Optional, non-authoritative (validation only); 0 = open, capo-relative. */
  fret?: number;
  fingering?: { hand: 'left' | 'right'; finger: string };
  tab?: MnxTabNoteExtension;
}

export interface MnxTuningEntry {
  /** Explicit string number — array order carries no meaning. */
  string: number;
  pitch: MnxPitch;
}

export interface MnxTabPartExtension {
  staffKind?: 'notation' | 'tab' | 'both';
}

export interface MnxPartExtension {
  /** Sounding open-string pitches, before the capo. Absent ⇒ standard guitar. */
  strings?: MnxTuningEntry[];
  capo?: number;
  tab?: MnxTabPartExtension;
}

/**
 * Document metadata — extension v6.2, at the DOCUMENT root. `work` is what the
 * piece is (w3c-cg/mnx#267), `encoding` is what wrote the file (w3c-cg/mnx#547).
 * Mirrors src/model/mnx.ts by hand, like every other type in this file.
 */
export interface MnxLabCreator {
  /** composer | lyricist | arranger | transcriber | … — open, not an enum. */
  role: string;
  name: string;
}

export interface MnxLabWork {
  title?: string;
  subtitle?: string;
  /** The performer, not a creator: Guitar Pro's `<Artist>`. */
  artist?: string;
  album?: string;
  creators?: MnxLabCreator[];
  copyright?: string;
  source?: string;
  notes?: string;
}

export interface MnxLabEncoding {
  software?: string;
  version?: string;
  /** `YYYY-MM-DD`. */
  date?: string;
}

export interface MnxRootExtension {
  work?: MnxLabWork;
  encoding?: MnxLabEncoding;
}

// ---- Core document ----

export interface MnxTie {
  target?: string;
  side?: 'up' | 'down';
  lv?: boolean;
  targetType?: 'nextNote' | 'crossVoice' | 'arpeggio' | 'crossJump';
}

export interface MnxNote {
  id?: string;
  pitch: MnxPitch;
  accidentalDisplay?: { show: boolean; force?: boolean };
  ties?: MnxTie[];
  _x?: { mnxLab?: MnxNoteExtension };
}

export interface MnxRest {
  staffPosition?: number;
}

export interface MnxEventMarkings {
  accent?: object;
  staccato?: object;
  strongAccent?: object;
  tenuto?: object;
  tremolo?: { marks?: number };
}

export interface MnxEventLyricLine {
  text: string;
  type?: 'start' | 'middle' | 'end' | 'whole';
}

/** A slur from this event to `target` (an event id). */
export interface MnxSlur {
  target: string;
  side?: 'up' | 'down';
  sideEnd?: 'up' | 'down';
  startNote?: string;
  endNote?: string;
  lineType?: string;
}

export interface MnxEvent {
  /** Referenced by slurs. */
  id?: string;
  duration: MnxNoteValue;
  lyrics?: { lines?: Record<string, MnxEventLyricLine> };
  markings?: MnxEventMarkings;
  notes?: MnxNote[];
  rest?: MnxRest;
  slurs?: MnxSlur[];
}

export interface MnxTuplet {
  type: 'tuplet';
  id?: string;
  content: MnxEvent[];
  inner: { duration: MnxNoteValue; multiple: number };
  outer: { duration: MnxNoteValue; multiple: number };
  bracket?: 'yes' | 'no' | 'auto';
  showNumber?: 'noNumber' | 'inner' | 'both';
}

export interface MnxGrace {
  type: 'grace';
  id?: string;
  content: MnxEvent[];
  graceType?: 'makeTime' | 'stealFollowing' | 'stealPrevious';
  slash?: boolean;
}

export type MnxSequenceItem = MnxEvent | MnxGrace | MnxTuplet;

export function isGrace(item: MnxSequenceItem): item is MnxGrace {
  return (item as MnxGrace).type === 'grace';
}

export function isTuplet(item: MnxSequenceItem): item is MnxTuplet {
  return (item as MnxTuplet).type === 'tuplet';
}

/** True for items that occupy metric time and carry a duration. */
export function isTimedEvent(item: MnxSequenceItem): item is MnxEvent {
  const type = (item as MnxGrace | MnxTuplet).type;
  if (type === 'grace' || type === 'tuplet') return false;
  return (item as MnxEvent).duration !== undefined;
}

export interface MnxSequence {
  content: MnxSequenceItem[];
  fullMeasure?: { visualDuration?: MnxNoteValue; staffPosition?: number };
  staff?: number;
  voice?: string;
}

/** Standard dynamic values (MNX `dynamic-value`, a closed enum). */
export type MnxDynamicValue =
  | 'pppppp' | 'ppppp' | 'pppp' | 'ppp' | 'pp' | 'p' | 'mp'
  | 'mf' | 'f' | 'ff' | 'fff' | 'ffff' | 'fffff' | 'ffffff' | 'n';

/** A dynamic marking (MNX `dynamic-group`) at a metric position in a part
 *  measure. The converter reads and writes only `immediate` groups with a
 *  `value`; the rest of the shape is mirrored so a document carrying it types. */
export interface MnxDynamic {
  position: { fraction: [number, number] };
  type: 'immediate' | 'gradual' | 'relative' | 'accent';
  value?: MnxDynamicValue;
  glyphs?: string[];
  wedgeType?: 'increasing' | 'decreasing';
  end?: { measure: string; position: { fraction: [number, number] } };
  relativeValue?: 'louder' | 'softer';
  residualValue?: MnxDynamicValue;
  orient?: 'above' | 'auto' | 'below' | 'between';
  staff?: number;
  voice?: string;
}

/** MNX `arpeggio`: a chord rolled from `span.start` to `span.end` (note ids,
 *  bottom to top), at a rhythmic position in the part measure. */
export interface MnxArpeggio {
  position: { fraction: [number, number] };
  span: { start: string; end: string };
  direction?: 'up' | 'down' | 'auto';
  arrow?: boolean;
  color?: string;
  /** `strum`: one quick stroke of the hand, not a spread roll. */
  _x?: { mnxLab?: { strum?: boolean } };
}

export interface MnxPartMeasure {
  arpeggios?: MnxArpeggio[];
  dynamics?: MnxDynamic[];
  /** Free-text/symbolic instructions for this part. **Proposed**, not adopted. */
  directions?: MnxDirection[];
  clefs?: {
    clef: { sign: string; staffPosition?: number; octave?: number };
    position?: { fraction: [number, number] };
    staff?: number;
  }[];
  sequences: MnxSequence[];
}

/** MNX `part-transposition`: the interval from SOUNDING to WRITTEN pitch. */
export interface MnxPartTransposition {
  interval: { halfSteps: number; staffDistance: number };
  keyFifthsFlipAt?: number;
  prefersWrittenPitches?: boolean;
}

export interface MnxPart {
  id?: string;
  name?: string;
  staves?: number;
  measures: MnxPartMeasure[];
  transposition?: MnxPartTransposition;
  _x?: { mnxLab?: MnxPartExtension };
}

export interface MnxGlobalMeasure {
  id?: string;
  /** The displayed bar number; `0` on a short first bar marks a pickup (common/pickup.ts). */
  number?: number;
  key?: { fifths: number };
  time?: { count: number; unit: number; display?: 'common' | 'cut' };
  barline?: { type?: string };
  repeatStart?: object;
  repeatEnd?: { times?: number };
  ending?: { duration?: number; numbers?: number[]; open?: boolean };
  segno?: { id?: string; location: MnxRhythmicPosition; glyph?: string; color?: string };
  fine?: { location: MnxRhythmicPosition; color?: string };
  jump?: { type: MnxJumpType; location: MnxRhythmicPosition };
  tempos?: {
    bpm: number;
    value: MnxNoteValue;
    location?: { fraction: [number, number] };
  }[];
  /** Rehearsal mark and formal section name. **Proposed** standard MNX
   *  objects, not yet adopted — see roadmap/proposed/low-priority/spec-score-text.md. */
  rehearsal?: MnxMeasureLabel;
  section?: MnxMeasureLabel;
  /** Vendor extensions: chord symbols, which standard MNX has no concept of at
   *  all. Schema-legal: `_x` is declared in `global-attrs`. */
  _x?: {
    mnxLab?: MnxGlobalMeasureExtension;
  };
}

export interface MnxStructure {
  mnx: {
    version: number;
    support?: { useAccidentalDisplay?: boolean; useBeams?: boolean };
  };
  global: {
    measures: MnxGlobalMeasure[];
    lyrics?: {
      lineOrder?: string[];
      lineMetadata?: Record<string, { label?: string; lang?: string }>;
    };
  };
  parts: MnxPart[];
  _x?: { mnxLab?: MnxRootExtension };
}
