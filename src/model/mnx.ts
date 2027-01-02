export interface MnxPitch {
  step: 'C' | 'D' | 'E' | 'F' | 'G' | 'A' | 'B';
  octave: number;
  alter?: number;
}

// ---- MNX Lab extensions v6 (`_x.mnxLab`) — see docs/mnx-extensions.md ----
//
// Everything this project carries that W3C MNX v19 cannot express lives under
// ONE vendor key, `mnxLab`. The `_x` sub-key names an agent/vendor/community
// (w3c-cg/mnx#429), not a feature — `_x.tab` (v2) squatted a generic token in a
// shared namespace, so another app writing `_x.tab` for something else would
// have made our own validator reject a legal document.
//
// The flat shape (v5+) mirrors the draft in roadmap/proposed/low-priority/spec-instrument-position.md:
// `string`, `fret` and `fingering` sit FLAT on the vendor dict (peers of `pitch`,
// as they would be on `note`), the part declares `strings[]` + `capo` flat, and
// only `technique` (pending a general articulations proposal) and `staffKind`
// (upstream placement undecided) remain under the `tab` sub-namespace. The
// string is the authoritative choice; the fret derives from string + pitch, and
// a stored fret is validation-only. See roadmap/complete/core-derived-positions.md.

/** One control point on a bend curve. */
export interface MnxBendPoint {
  /** Fraction of the note's own duration: 0 = onset, 1 = release. */
  position: number;
  /** Offset from the written pitch in SEMITONES (MNX `pitch.alter` units). */
  alter: number;
}

export interface MnxTabTechnique {
  /** A bend as a curve. A pre-bend is a first point at 0 with a non-zero
   *  `alter`; a release is any later point whose `alter` decreases. */
  bend?: { points: MnxBendPoint[] };
  slide?: {
    type: 'shift' | 'legato' | 'slideIn' | 'slideOut';
    direction?: 'up' | 'down';
    target?: string;
  };
  /** Hammer-on or pull-off to `target` — one adornment (v6, the Soundslice
   *  convention): direction is implicit in the two pitches, so storing it
   *  would be a second spelling of a fact the music already states. */
  hammerPull?: { target: string };
  vibrato?: boolean;
  /** Identified by touching pitch, not touching fret — that covers fretless
   *  instruments and between-fret nodes (w3c-cg/mnx#179). */
  harmonic?: {
    type: 'natural' | 'artificial' | 'pinch' | 'tap' | 'semi' | 'feedback';
    touchingPitch?: MnxPitch;
  };
  palmMute?: boolean;
  /** A dead (muted, percussive) note: the string is struck but not stopped,
   *  so it has no pitch to ring. Drawn `x` in tab and as an x notehead; the
   *  written pitch stays so a consumer that ignores the flag still has a note. */
  dead?: boolean;
}

/** note._x.mnxLab.tab — v5+ keeps only `technique` here. */
export interface MnxTabNoteExtension {
  technique?: MnxTabTechnique;
}

export interface MnxFingering {
  hand: 'left' | 'right';
  finger: string;
}

/** The whole vendor dict at note._x.mnxLab. */
export interface MnxNoteExtension {
  /** Which string the note is played on — the performer's authoritative
   *  choice; 1 = highest-pitched string. The fret derives from this + pitch. */
  string?: number;
  /** Optional and NON-AUTHORITATIVE: rendering always derives the fret; a
   *  stored one only cross-checks it. 0 = open string, capo-relative. */
  fret?: number;
  fingering?: MnxFingering;
  tab?: MnxTabNoteExtension;
}

/** A chord root or bass note: an MNX pitch minus the octave. */
export interface MnxHarmonyStep {
  step: MnxPitch['step'];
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

/** One chord symbol on the global timeline. Structured (so it transposes) and
 *  literal (so odd spellings survive) — the pattern the CG settled on for
 *  dynamics. No duration: a chord lasts until the next one. */
export interface MnxHarmony {
  location: { fraction: [number, number] };
  root?: MnxHarmonyStep;
  quality: MnxHarmonyQuality;
  bass?: MnxHarmonyStep;
  degrees?: { value: number; alter?: number; type: 'add' | 'alter' | 'subtract' }[];
  /** Display override; present only when the source's literal spelling differs
   *  from what a consumer would render from the structure. */
  text?: string;
  color?: string;
}

/**
 * The performed feel of a pair of equal note values: written evenly, played
 * unevenly. A property OF the measure, on the GLOBAL timeline beside `tempos`,
 * because two parts cannot legitimately swing differently — the same test that
 * put key/time/tempo there.
 *
 * A **ratio**, not an enum. MusicXML settled this in 3.1 with
 * `<sound><swing>`: `<first>`/`<second>` positive integers plus an optional
 * `<swing-type>` (eighth or 16th). Every named feel a UI offers is a point in
 * that space — 2:1 "triplet", 3:1 "dotted", 1:3 the Scotch snap — so storing
 * the name would store an opinion about the ratio instead of the ratio.
 * MNX's own reference reserves `struct-swing-ratio` beside
 * `struct-swing-triplet-feel` for 1.0 but implements neither yet, so this
 * drafts the ratio form.
 *
 * The value **persists** until another measure declares one: a document states
 * a feel where it changes, not on every bar. `[1, 1]` is straight and is how a
 * swing is cancelled.
 */
export interface MnxLabSwing {
  /** `[first, second]` — the played proportions of the pair, in the smallest
   *  integers that express them. `[2, 1]` swings the first note twice as long
   *  as the second; `[1, 1]` is straight. */
  ratio: [number, number];
  /** Which pair swings, as an MNX `note-value`. Pairs are taken from the
   *  START OF THE BAR, two units at a time; a bar whose length leaves a
   *  half-pair over plays that remainder straight. */
  unit: { base: string; dots?: number };
  /** MusicXML's `<swing-style>`: a free-text performance qualifier ("heavy",
   *  "laid back") that names a nuance the ratio does not carry. Round-trips
   *  verbatim; nothing reads it. */
  style?: string;
  /** Printed marking override. Absent, the engraver draws the rhythmic
   *  equation the ratio implies; `"Swing"` prints that word instead. */
  text?: string;
}

/** Published MNX jump vocabulary. Keep this list aligned with the pinned
 * schema; private navigation values belong in `MNX_LAB_JUMP_TYPES` below. */
export const MNX_JUMP_TYPES = ['segno', 'dsalfine'] as const;
export type MnxJumpType = typeof MNX_JUMP_TYPES[number];

/** Navigation behaviours that published MNX v19 cannot express. `dalSegno`
 * and `dalSegnoAlFine` are present here only when an explicit mark ID is
 * needed (notably a double segno); their ordinary single-segno forms continue
 * to use the published `jump` object. */
export const MNX_LAB_JUMP_TYPES = [
  'toCoda',
  'daCapo',
  'daCapoAlFine',
  'daCapoAlCoda',
  'dalSegno',
  'dalSegnoAlFine',
  'dalSegnoAlCoda'
] as const;
export type MnxLabJumpType = typeof MNX_LAB_JUMP_TYPES[number];
export type NavigationJumpType = MnxJumpType | MnxLabJumpType;

export interface MnxLabNavigationMark {
  id: string;
  kind: 'segno' | 'coda';
  /** One symbol by default; two symbols identify the double target. */
  count?: 1 | 2;
  location: { fraction: [number, number] };
  color?: string;
}

export interface MnxLabNavigationJump {
  type: MnxLabJumpType;
  location: { fraction: [number, number] };
  /** The return destination for D.S. instructions, or the coda destination
   * for `toCoda`. An absent D.C. target means the beginning of the score. */
  target?: string;
  /** The coda destination armed by an `…AlCoda` instruction. */
  resumeAt?: string;
  /** Literal source caption; structured fields, never this string, drive playback. */
  text?: string;
}

export interface MnxLabNavigation {
  marks?: MnxLabNavigationMark[];
  jumps?: MnxLabNavigationJump[];
}

/** A label on a global measure: `rehearsal` is an index into the score ("A"),
 *  `section` names a formal unit of the piece ("Verse 1"). A property OF the
 *  measure, like `key` and `time` — not positioned within it, because a
 *  rehearsal mark indexes a bar and a section begins at a barline. */
export interface MnxMeasureLabel {
  label: string;
  color?: string;
}

/** A textual or symbolic instruction at a point in a part's measure ("Play 8x",
 *  "let ring"). Shaped like `dynamic-group`: positioned, optionally scoped to a
 *  staff and voice, oriented above/below/between. Carries no typography — how a
 *  direction is set is the renderer's decision. Exactly one of `text`/`glyphs`.
 *  **Proposed, not adopted** — see roadmap/proposed/low-priority/spec-score-text.md. */
export interface MnxDirection {
  position: { fraction: [number, number] };
  text?: string;
  glyphs?: string[];
  orient?: 'above' | 'auto' | 'below' | 'between';
  staff?: number;
  voice?: string;
  color?: string;
}

export interface MnxAccidentalDisplay {
  show: boolean;
  force?: boolean;
  /** The cautionary form: a shown accidental in brackets. The renderer does
   *  not draw the enclosure yet (`lab/01-pitches/01-parenthesized-accidental`
   *  pins that gap); the DOCUMENT has carried it all along, and campaign item
   *  6 gives it a way in. */
  enclosure?: { symbol: 'parentheses' | 'brackets' };
}

/** A tie from this note to `target` (a note id elsewhere in the document).
 *  `lv: true` with no target is a laissez-vibrer tie (short open hook). */
export interface MnxTie {
  target?: string;
  side?: 'up' | 'down';
  lv?: boolean;
  targetType?: 'nextNote' | 'crossVoice' | 'arpeggio' | 'crossJump';
}

export interface MnxNote {
  id?: string;
  pitch: MnxPitch;
  accidentalDisplay?: MnxAccidentalDisplay;
  ties?: MnxTie[];
  _x?: {
    mnxLab?: MnxNoteExtension;
  };
}

export interface MnxRest {
  /** Vertical position in half-staff-spaces from the middle line, positive up
   *  (MNX `rest.staffPosition`); absent = the value's default resting place. */
  staffPosition?: number;
}

/** Event-level markings (MNX `event-markings`): articulations + single-note tremolo. */
export interface MnxEventMarkings {
  accent?: object;
  breath?: object;
  softAccent?: object;
  spiccato?: object;
  staccatissimo?: object;
  staccato?: object;
  stress?: object;
  strongAccent?: object;
  tenuto?: object;
  tremolo?: { marks?: number };
  unstress?: object;
}

/** MNX `note-value-base` — the full schema enum (renderer support varies;
 *  durations without a Bravura glyph degrade to fallbacks). */
export type MnxNoteValueBase =
  | 'duplexMaxima' | 'maxima' | 'longa' | 'breve'
  | 'whole' | 'half' | 'quarter' | 'eighth'
  | '16th' | '32nd' | '64th' | '128th' | '256th' | '512th' | '1024th'
  | '2048th' | '4096th';

/** One syllable of one lyric line on an event. `type` start/middle continue
 *  into the next syllable with a hyphen. */
export interface MnxEventLyricLine {
  text: string;
  type?: 'start' | 'middle' | 'end' | 'whole';
}

/** A slur from this event to `target` (an event id). `startNote`/`endNote`
 *  pin the endpoints to specific chord members; `side` forces the curve
 *  direction (default: opposite the start event's stem). */
export interface MnxSlur {
  target: string;
  side?: 'up' | 'down';
  sideEnd?: 'up' | 'down';
  startNote?: string;
  endNote?: string;
  lineType?: string;
}

/** MNX `fermata`: on an event (over that note or rest) or on a global measure
 *  (over the bar's closing barline). `symbol` picks the sign, `duration` is a
 *  performance hint, `orient` the side; `pointing: down` also reads as the
 *  below-staff form when no side is given. */
export interface MnxFermata {
  duration?: 'auto' | 'none' | 'veryLong' | 'long' | 'normal' | 'short' | 'veryShort';
  orient?: 'above' | 'below' | 'auto';
  pointing?: 'up' | 'down' | 'auto';
  symbol?: 'normal' | 'angled' | 'square' | 'doubleAngled' | 'doubleSquare' | 'doubleDot' | 'halfCurve' | 'curlew';
  color?: string;
}

export interface MnxEvent {
  /** The published schema's optional discriminator (`literal-string-event`);
   *  most documents omit it, and a duration is what makes an item an event. */
  type?: 'event';
  /** Referenced by beams and slurs. */
  id?: string;
  duration: {
    base: MnxNoteValueBase;
    dots?: number;
  };
  /** Lyrics: line id → syllable (verses stack below the staff). */
  lyrics?: {
    lines?: Record<string, MnxEventLyricLine>;
  };
  fermata?: MnxFermata;
  markings?: MnxEventMarkings;
  notes?: MnxNote[];
  rest?: MnxRest;
  slurs?: MnxSlur[];
}

/** MNX `grace` container: un-timed events stealing time around a neighbour.
 *  Reference engravings default to the slashed (acciaccatura) form, so render
 *  a slash unless `slash` is explicitly false. */
export interface MnxGrace {
  type: 'grace';
  id?: string;
  content: MnxEvent[];
  graceType?: 'makeTime' | 'stealFollowing' | 'stealPrevious';
  slash?: boolean;
}

/** MNX `tremolo` container: two alternating events, each WRITTEN with the
 *  tremolo's total duration; `marks` = beam/slash count between them, `outer`
 *  = the performed value (duration × multiple = the real metric time). */
export interface MnxTremolo {
  type: 'tremolo';
  id?: string;
  content: MnxEvent[];
  marks?: number;
  outer?: {
    duration: {
      base: MnxNoteValueBase;
      dots?: number;
    };
    multiple?: number;
  };
}

/** MNX `tuplet` container: inner events performed in the time of `outer`
 *  (inner 3×eighth in outer 2×eighth = a triplet). Number/bracket display is
 *  conventional: a number always (unless `showNumber: "noNumber"`), a bracket
 *  unless the whole group is joined by one beam. */
export interface MnxTuplet {
  type: 'tuplet';
  id?: string;
  /** Tuplets may contain recursively nested sequence items. */
  content: MnxSequenceItem[];
  inner: {
    duration: { base: MnxNoteValueBase; dots?: number };
    multiple: number;
  };
  outer: {
    duration: { base: MnxNoteValueBase; dots?: number };
    multiple: number;
  };
  bracket?: 'yes' | 'no' | 'auto';
  showNumber?: 'noNumber' | 'inner' | 'both';
  showValue?: 'noNumber' | 'inner' | 'both';
  orient?: string;
  staff?: number;
}

export type MnxSequenceItem = MnxEvent | MnxGrace | MnxTremolo | MnxTuplet;

export function isGrace(item: MnxSequenceItem): item is MnxGrace {
  return (item as MnxGrace).type === 'grace';
}

export function isTremolo(item: MnxSequenceItem): item is MnxTremolo {
  return (item as MnxTremolo).type === 'tremolo';
}

export function isTuplet(item: MnxSequenceItem): item is MnxTuplet {
  return (item as MnxTuplet).type === 'tuplet';
}

/**
 * Runtime-tolerant classifier for sequence content. Schema-valid documents can
 * carry kinds the renderer doesn't model yet (tuplet, octave-shift, …) — the
 * layout pipeline degrades those to placeholder columns plus a per-measure
 * diagnostic instead of crashing the whole render.
 */
export function sequenceItemKind(
  item: MnxSequenceItem
): 'event' | 'grace' | 'tremolo' | 'tuplet' | 'unknown' {
  if ((item as MnxGrace).type === 'grace') return 'grace';
  if ((item as MnxTremolo).type === 'tremolo') return 'tremolo';
  if ((item as MnxTuplet).type === 'tuplet') return 'tuplet';
  // Anything carrying a duration spaces like an event — e.g. `space` items,
  // which are timed but draw nothing (no notes, no rest). Other un-timed
  // containers (octave-shift, …) are the kinds the model can't place yet.
  return (item as MnxEvent).duration ? 'event' : 'unknown';
}

/** Narrowing form of `sequenceItemKind(item) === 'event'`. */
export function isTimedEvent(item: MnxSequenceItem): item is MnxEvent {
  return sequenceItemKind(item) === 'event';
}

/**
 * The view the DOCUMENT asks for, from `_x.mnxLab.tab.staffKind` — a hint the
 * author declared, never a command (docs/core-viewer-surface.md: read-only
 * means "I do not edit the document", not "the document edits me").
 *
 * `both` wins over `tab` when parts disagree: the composed system shows every
 * part's notation, so it is the reading that loses no one's music. Returns
 * undefined when no part declares one, which is the signal to fall through to
 * the built-in default rather than to guess.
 *
 * Lives in `model/` because both the engine (gating the tab projection) and
 * the element (resolving `view="auto"`) must answer this identically — two
 * copies of this rule would be two definitions of what a document means.
 */
export function declaredStaffKind(
  doc: MnxStructure | undefined
): 'notation' | 'tab' | 'both' | undefined {
  const kinds = (doc?.parts ?? []).map(part => part?._x?.mnxLab?.tab?.staffKind);
  if (kinds.includes('both')) return 'both';
  if (kinds.includes('tab')) return 'tab';
  if (kinds.includes('notation')) return 'notation';
  return undefined;
}

/** Does any part opt into a fingerboard view? Gates the tab projections. */
export function wantsTabView(doc: MnxStructure | undefined): boolean {
  const kind = declaredStaffKind(doc);
  return kind === 'tab' || kind === 'both';
}

/** MNX `full-measure-rest`: an empty-content sequence resting the whole bar.
 *  Conventionally drawn as a whole rest centred in the measure, any meter. */
export interface MnxFullMeasureRest {
  visualDuration?: {
    base: MnxNoteValueBase;
    dots?: number;
  };
  /** Half-space offset from the middle staff line, positive = up. */
  staffPosition?: number;
}

export interface MnxSequence {
  content: MnxSequenceItem[];
  fullMeasure?: MnxFullMeasureRest;
  staff?: number;
  voice?: string;
}

/** A beam over `events`; nested `beams` are one level deeper (16th, 32nd, …).
 *  A nested beam with a single event is a hook ("partial beam"). */
export interface MnxBeam {
  events: string[];
  beams?: MnxBeam[];
  direction?: 'left' | 'right';
}

/** Standard dynamic values (MNX v27 `dynamic-value`, a closed enum). v24 widened
 *  the range by four (pppp…fffff) and v25 added the extremes (pppppp, ffffff),
 *  so the whole conventional ladder is now first-class. Marks still outside it
 *  (fp, fz, z, …) travel in `glyphs`, and sfz/rfz are expressed structurally as
 *  `type: 'accent'` with `accentPrefix`/`accentSuffix`. */
export type MnxDynamicValue =
  | 'pppppp'
  | 'ppppp'
  | 'pppp'
  | 'ppp'
  | 'pp'
  | 'p'
  | 'mp'
  | 'mf'
  | 'f'
  | 'ff'
  | 'fff'
  | 'ffff'
  | 'fffff'
  | 'ffffff'
  | 'n';

/** A dynamic marking (MNX v24 `dynamic-group`) at a metric position. `type` is
 *  required. A plain dynamic carries a `value` (enum) and/or `glyphs` (explicit
 *  SMuFL names for marks outside the enum). `wedgeType`/`end` describe a hairpin
 *  (crescendo/diminuendo) — not yet rendered; see the renderer gap in
 *  roadmap/complete/lab-spec-approval.md. */
export interface MnxDynamic {
  position: {
    fraction: [number, number];
  };
  type: 'immediate' | 'gradual' | 'relative' | 'accent';
  value?: MnxDynamicValue;
  /** Explicit SMuFL glyph names (MNX v19 `smufl-glyph-list`) — used for marks
   *  outside the `value` enum, e.g. ["dynamicSforzato"]. */
  glyphs?: string[];
  /** Hairpin direction; paired with `end`. Renderer gap: not drawn yet. */
  wedgeType?: 'increasing' | 'decreasing';
  end?: {
    measure: string;
    position: { fraction: [number, number] };
  };
  relativeValue?: 'louder' | 'softer';
  /** The dynamic held *after* the accent's attack — only valid for
   *  `type: 'accent'`. Replaced v19's `attackValue`, and the two are **not** a
   *  rename: the roles of `value` and this field swapped. An "fp" was
   *  `{attackValue: 'f', value: 'p'}` under v19 and is `{value: 'f',
   *  residualValue: 'p'}` under v24 — so a v19 document still validates while
   *  meaning the opposite dynamic. Anything reading `value` for an accent group
   *  must know which version produced it. */
  residualValue?: MnxDynamicValue;
  /** Accent prefix/suffix (v24): "sfz" is prefix `s` + value `f` + suffix `z`,
   *  "rfz" is prefix `r`. NOTE: the v24 schema's enums for these erroneously
   *  carry literal quote characters, so it rejects `s` and accepts `"s"` —
   *  see docs/mnx-spec-submodule.md. Typed here as the spec *intends*. */
  accentPrefix?: 's' | 'r' | '';
  accentSuffix?: 'z' | '';
  /** Points at the id of the immediately preceding dynamic group, hinting that
   *  the two should render as a single unit. */
  visuallyContinues?: string;
  /** For a hairpin angled across staves: the staff it ends on. */
  staffEnd?: number;
  prefix?: string;
  suffix?: string;
  orient?: 'above' | 'auto' | 'below' | 'between';
  staff?: number;
  voice?: string;
}

/** An octave-shift line (MNX `ottava`, part-measure `ottavas`): the notes from
 *  `position` in this measure through `end` (a measure id + metric position)
 *  sound `value` octaves off the written pitch — +1/+2/+3 = 8va/15ma/22ma above,
 *  −1/−2/−3 = below. `orient` overrides the above/below default. */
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

/** MNX `non-arpeggio`: the bracket that says "do NOT roll this chord". */
export interface MnxNonArpeggio {
  position: { fraction: [number, number] };
  span: { start: string; end: string };
  color?: string;
}

export interface MnxOttava {
  position: {
    fraction: [number, number];
  };
  end: {
    measure: string;
    position: {
      fraction: [number, number];
    };
  };
  value: 1 | 2 | 3 | -1 | -2 | -3;
  orient?: 'above' | 'below' | 'auto';
  staff?: number;
  voice?: string;
}

export interface MnxPartMeasure {
  arpeggios?: MnxArpeggio[];
  nonArpeggios?: MnxNonArpeggio[];
  beams?: MnxBeam[];
  dynamics?: MnxDynamic[];
  /** Free-text/symbolic instructions for this part. **Proposed, not adopted** —
   *  see roadmap/proposed/low-priority/spec-score-text.md. */
  directions?: MnxDirection[];
  ottavas?: MnxOttava[];
  clefs?: {
    clef: {
      sign: string;
      staffPosition?: number;
      octave?: number;
      /** An explicit SMuFL glyph, overriding the sign+octave choice. */
      glyph?: string;
      /** `false` hides the octave figure on a transposing clef (the sign
       *  still SOUNDS at `octave`). */
      showOctave?: boolean;
      color?: string;
    };
    /** Metric onset within the measure as a whole-note fraction
     *  [numerator, denominator]; absent = the start of the measure. */
    position?: {
      fraction: [number, number];
    };
    staff?: number;
  }[];
  sequences: MnxSequence[];
}

export interface MnxTuningEntry {
  /** Explicit string number — array order carries no meaning. */
  string: number;
  pitch: MnxPitch;
}

/**
 * Standard guitar tuning, as an explicit declaration. NOT a default: since the
 * instrument-neutrality change (roadmap/complete/core-derived-positions.md) an
 * absent `strings[]` means "no fingerboard declared" and tab views are
 * unavailable — no consumer silently assumes guitar. This constant exists for
 * the places that DECLARE standard tuning explicitly: the upgrade shim
 * materializing it into older tab documents, importers, presets, tests.
 */
export const STANDARD_GUITAR_STRINGS: readonly MnxTuningEntry[] = [
  { string: 1, pitch: { step: 'E', octave: 4 } },
  { string: 2, pitch: { step: 'B', octave: 3 } },
  { string: 3, pitch: { step: 'G', octave: 3 } },
  { string: 4, pitch: { step: 'D', octave: 3 } },
  { string: 5, pitch: { step: 'A', octave: 2 } },
  { string: 6, pitch: { step: 'E', octave: 2 } }
];

/** part._x.mnxLab.tab — v5+ keeps only `staffKind` here. */
export interface MnxTabPartExtension {
  /** The part's preferred presentation; tab-ness is a view, not content. */
  staffKind?: 'notation' | 'tab' | 'both';
}

/** The whole vendor dict at part._x.mnxLab. */
export interface MnxPartExtension {
  /** Sounding pitch of each open string, before the capo. Named `strings`
   *  (not "tuning") because temperament work already claims that word
   *  (w3c-cg/mnx#365). Absent ⇒ no fingerboard: no instrument is ever
   *  assumed, though a viewer may supply one as presentation (`TabSetup`). */
  strings?: MnxTuningEntry[];
  /** Shifts open-string pitches AND re-origins printed fret numbers. */
  capo?: number;
  tab?: MnxTabPartExtension;
}

/**
 * One person or body credited with making the work — a draft of MusicXML's
 * `<creator type="…">`, mapping to Dublin Core `dc:creator`. A performing
 * artist is NOT a role here: see `MnxLabWork.artist`.
 */
export interface MnxLabCreator {
  /** Recommended: composer, lyricist, arranger, transcriber, translator,
   *  editor, publisher. Open on purpose — an unfamiliar role from another
   *  application round-trips verbatim rather than failing validation. */
  role: string;
  name: string;
}

/**
 * What the piece IS. MNX v27 has no document metadata at all (w3c-cg/mnx#267,
 * w3c/mnx#56), so this drafts a standard root-level `work` object. Plain
 * strings only — MNX has no formatted text, and printed placement is a layout
 * concern (MusicXML's `<credit>`), never document metadata.
 */
export interface MnxLabWork {
  title?: string;
  subtitle?: string;
  /** The performer this transcription is of — Guitar Pro's `<Artist>`. Flat
   *  rather than a `creators` role because a performer is not a creator. */
  artist?: string;
  album?: string;
  creators?: MnxLabCreator[];
  copyright?: string;
  source?: string;
  /** Free editorial text: performance instructions, provenance, anything the
   *  named fields do not cover. */
  notes?: string;
}

/**
 * What wrote THIS file (w3c-cg/mnx#547). It describes the MNX document in
 * hand, so it is stamped by whatever writes the file and never copied forward
 * from a source document — an importer replaces it with its own.
 */
export interface MnxLabEncoding {
  software?: string;
  version?: string;
  /** `YYYY-MM-DD`. */
  date?: string;
}

/** The vendor dict at the document root, beside `mnx`/`global`/`parts`. */
export interface MnxRootExtension {
  work?: MnxLabWork;
  encoding?: MnxLabEncoding;
}

/** MNX `part-transposition`: the interval from SOUNDING to WRITTEN pitch (a
 *  guitar is {halfSteps: 12, staffDistance: 7}). Display only — MNX pitch is
 *  sounding. */
export interface MnxPartTransposition {
  interval: { halfSteps: number; staffDistance: number };
  keyFifthsFlipAt?: number;
  /** Show written pitch even in a concert-pitch score (piccolo, double bass,
   *  guitar). */
  prefersWrittenPitches?: boolean;
}

export interface MnxPart {
  // Optional per the MNX schema — `part` requires only `measures`.
  id?: string;
  name?: string;
  /** Staves this part is notated on (grand staff = 2); default 1. */
  staves?: number;
  measures: MnxPartMeasure[];
  transposition?: MnxPartTransposition;
  _x?: {
    mnxLab?: MnxPartExtension;
  };
}

export interface MnxGlobalMeasure {
  /** Referenced by scores (system starts, multimeasure-rest ranges). */
  id?: string;
  key?: {
    fifths: number;
    color?: string;
  };
  time?: {
    count: number;
    unit: number;
    /** Render as a symbol instead of numerals: `common` = 𝄴 (C), `cut` = 𝄵 (¢). */
    display?: 'common' | 'cut';
  };
  barline?: {
    type?: 'regular' | 'dotted' | 'dashed' | 'heavy' | 'double' | 'final'
      | 'heavyLight' | 'heavyHeavy' | 'tick' | 'short' | 'noBarline';
  };
  /** Forward repeat at the start of this measure (`|:`). */
  repeatStart?: object;
  /** Backward repeat at the end of this measure (`:|`); times > 2 prints "Nx". */
  repeatEnd?: {
    times?: number;
  };
  /** Volta bracket starting here, spanning `duration` measures (default 1);
   *  `open` brackets have no closing hook. */
  ending?: {
    duration?: number;
    numbers?: number[];
    open?: boolean;
    color?: string;
  };
  /** Segno sign at a metric position; `glyph` may pick a SMuFL variant. */
  segno?: {
    id?: string;
    location: {
      fraction: [number, number];
    };
    glyph?: string;
    color?: string;
  };
  /** A fermata over the bar's closing barline. */
  fermata?: MnxFermata;
  /** The bar's displayed number, when the document says one. */
  number?: number;
  /** "fine" marking at a metric position. */
  fine?: {
    location: {
      fraction: [number, number];
    };
    color?: string;
  };
  /** Jump instruction — MNX v17 knows only D.S. (`segno`) and D.S. al Fine
   *  (`dsalfine`); there is no coda / D.C. vocabulary yet. */
  jump?: {
    type: MnxJumpType;
    location: {
      fraction: [number, number];
    };
  };
  /** Metronome marks ("note = bpm"), drawn above the start of the measure. */
  tempos?: {
    bpm: number;
    value: {
      base: MnxNoteValueBase;
      dots?: number;
    };
    location?: {
      fraction: [number, number];
    };
  }[];
  /** A rehearsal mark: an arbitrary index into the score ("A", "12"). Score-wide,
   *  so it sits beside `segno`/`fine`/`jump` rather than in a part. **Proposed,
   *  not adopted** — validates against `schemas/mnx-schema.proposed.json` only.
   *  See roadmap/proposed/low-priority/spec-score-text.md. */
  rehearsal?: MnxMeasureLabel;
  /** The formal section beginning here ("Intro", "Verse 1"), extending until the
   *  next one. Separate from `rehearsal` because it states what the music *is*
   *  rather than indexing it. **Proposed, not adopted** — see `rehearsal`. */
  section?: MnxMeasureLabel;
  /** Vendor extensions. `harmonies` are chord symbols, `swing` is the
   *  performed feel, and `navigation` carries navigation that published MNX
   *  cannot express. `_x` is declared in
   *  the schema's `global-attrs`. See docs/mnx-extensions.md. */
  _x?: {
    mnxLab?: {
      harmonies?: MnxHarmony[];
      swing?: MnxLabSwing;
      navigation?: MnxLabNavigation;
    };
  };
}

/** One node of a layout's content tree: a staff drawing from part sources,
 *  or a (possibly bracketed) group of further nodes. A staff with multiple
 *  sources merges those parts onto one staff — chorded when no stems are
 *  given, voice-split when sources carry `stem` directions. */
export interface MnxLayoutContent {
  type: 'staff' | 'group';
  sources?: {
    part: string;
    staff?: number;
    /** Which named voice of the part this staff draws — the spec's
     *  `staff-source.voice`, used by organ-layout to split manuals. */
    voice?: string;
    stem?: 'up' | 'down';
    label?: string;
    labelref?: string;
  }[];
  content?: MnxLayoutContent[];
  /** Staff name shown left of the system. */
  label?: string;
  /** Pull the label from a part property (e.g. "name" / "shortName"). */
  labelref?: string;
  /** Group decoration: bracket/brace left of the group. The values are the
   *  schema's `staff-symbol` enum — `noSymbol`, NOT `none`. */
  symbol?: 'bracket' | 'brace' | 'noSymbol';
  /** The schema's `staff-group-barline-style` enum. `regular`/`noBarline`
   *  were never in it (core-layout-authoring.md). */
  barlineStyle?: 'individual' | 'instrument' | 'unified' | 'mensurstrich';
}

export interface MnxLayout {
  id: string;
  content: MnxLayoutContent[];
}

/** An MNX score: one presentation of the document (full score, single part…),
 *  with its own system breaks and multimeasure-rest collapsing. */
export interface MnxScore {
  name?: string;
  /** References a layout id; absent = all parts. */
  layout?: string;
  pages?: {
    layout?: string;
    systems?: {
      measure: string;
      layout?: string;
      /** Layout swapped mid-system, at a rhythmic position. */
      layoutChanges?: {
        layout: string;
        location: { measure?: string; position?: { fraction: [number, number] } };
      }[];
    }[];
  }[];
  multimeasureRests?: {
    /** Measure id where the collapsed range starts. */
    start: string;
    /** Number of measures collapsed into the H-bar. */
    duration: number;
    label?: string;
  }[];
}

export interface MnxStructure {
  mnx: {
    version: number;
    support?: {
      useAccidentalDisplay?: boolean;
      useBeams?: boolean;
    };
  };
  global: {
    measures: MnxGlobalMeasure[];
    /** Document-wide lyric line ordering and metadata (labels/languages). */
    lyrics?: {
      lineOrder?: string[];
      lineMetadata?: Record<string, {
        label?: string;
        lang?: string;
      }>;
    };
  };
  layouts?: MnxLayout[];
  scores?: MnxScore[];
  parts: MnxPart[];
  _x?: {
    mnxLab?: MnxRootExtension;
  };
}

export interface MnxDocument {
  id: string;
  /** Host-owned fallback label: scenario name, filename, or library title. Used
   *  when the document states no `work.title` of its own. */
  name: string;
  lastUpdated: number;
  mnxJson: MnxStructure;
}

/**
 * Document metadata: what the piece is (`work`) and what wrote the file
 * (`encoding`). Both are read from the DOCUMENT, never from a host wrapper —
 * an earlier shape carried title/artist beside `mnxJson`, which meant every
 * save and every round trip silently dropped them.
 */
export function documentWork(doc: MnxStructure | undefined): MnxLabWork | undefined {
  return doc?._x?.mnxLab?.work;
}

/**
 * The document's title, or null when it states none. Deliberately not the same
 * as `scores[].name`, which labels a LAYOUT ("Full score", "Guitar part") and
 * is what the engine prints — a document may have several, or none.
 */
export function documentTitle(doc: MnxStructure | undefined): string | null {
  return documentWork(doc)?.title?.trim() || null;
}

/** The performer this transcription is of, or null. */
export function documentArtist(doc: MnxStructure | undefined): string | null {
  return documentWork(doc)?.artist?.trim() || null;
}

/** Creators with the given role, in document order (`composer`, `lyricist`, …). */
export function creatorsWithRole(
  doc: MnxStructure | undefined,
  role: string
): MnxLabCreator[] {
  return (documentWork(doc)?.creators ?? []).filter(entry => entry.role === role);
}
