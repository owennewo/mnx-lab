import {
  MnxStructure,
  MnxPart,
  MnxPartMeasure,
  MnxGlobalMeasure,
  MnxSequence,
  MnxSequenceItem,
  MnxEvent,
  MnxGrace,
  MnxNote,
  MnxPitch,
  MnxTabTechnique,
  MnxEventLyricLine,
  MnxHarmony,
  MnxHarmonicType,
  MnxBendPoint,
  MnxDynamic,
  MnxDynamicValue,
  MnxArpeggio,
  MnxDirection,
  MnxEventMarkings,
  MnxLabNavigationJump,
  MnxLabNavigationMark
} from '../common/types.js';
import { parseChordSymbol } from '../common/harmony.js';
import { gpScoreInfoToWork, rootExtension } from '../common/scoreMetadata.js';
import { swingFromTripletFeel } from '../common/swing.js';
import { mnxDurationToWholes, tupletRatio, wholesToFraction } from '../common/duration.js';
import { harmonicInterval } from '../common/harmonics.js';
import { alphaTabTuningToMnx, midiToPitch, pitchToMidi } from '../common/tuning.js';
import { gpTranspositionToMnx } from '../common/transposition.js';
import {
  GpifDocument,
  GpifBeat,
  GpifNote,
  GpifRhythm,
  GpifTrack
} from './document.js';

/**
 * GPIF document → MNX, clean-room.
 *
 * Source fidelity takes precedence over the historical alphaTab-backed mapper.
 * Differential tests cover shared behavior; explicit source-based regressions
 * pin absent voices, authored pitch spelling and rhythmic chord positions.
 * See research/gpif-field-notes.md for the format evidence and open questions.
 */

export interface GpifImportOptions {
  /** Called for anything in the source this converter cannot represent. */
  onWarning?: (message: string) => void;
  /**
   * `YYYY-MM-DD` stamped into `_x.mnxLab.encoding.date`. Omitted by default so
   * a library caller's output is deterministic and diffable; the CLI, which
   * writes a file for a person, passes today's date.
   */
  encodingDate?: string;
}

/** GPIF `Clef` strings → MNX clef signs. Defaults to treble, like the source. */
const CLEFS: Record<string, { sign: string; staffPosition?: number }> = {
  G2: { sign: 'G', staffPosition: -2 },
  F4: { sign: 'F', staffPosition: -4 },
  C3: { sign: 'C', staffPosition: -3 },
  C4: { sign: 'C', staffPosition: -4 }
};

const HARMONIC_TYPES: Record<string, MnxHarmonicType> = {
  Natural: 'natural',
  Artificial: 'artificial',
  Pinch: 'pinch',
  Tap: 'tap',
  Semi: 'semi',
  Feedback: 'feedback'
};

/** Slide flag bits — research/gpif-field-notes.md §8. */
const SLIDE_SHIFT = 0x01;
const SLIDE_LEGATO = 0x02;
const SLIDE_OUT_DOWN = 0x04;
const SLIDE_OUT_UP = 0x08;
const SLIDE_IN_FROM_BELOW = 0x10;
const SLIDE_IN_FROM_ABOVE = 0x20;

/** GPIF beat `Dynamic` → MNX `dynamic-value`. */
const DYNAMICS: Record<string, MnxDynamicValue> = {
  PPP: 'ppp', PP: 'pp', P: 'p', MP: 'mp', MF: 'mf', F: 'f', FF: 'ff', FFF: 'fff'
};

/** GPIF `<Accent>` bits → MNX event markings (field notes §9 #1). */
const ACCENT_MARKINGS: [number, keyof MnxEventMarkings][] = [
  [0x01, 'staccato'],
  [0x04, 'strongAccent'],
  [0x08, 'accent'],
  [0x10, 'tenuto']
];

/** A note instance awaiting a technique target (hammer-on / slide-to). */
interface NoteRecord {
  sourceId: number;
  /** Beat ordinal within the voice chain — targets resolve strictly forward. */
  order: number;
  /** GPIF string number (0 = lowest); targets pair on the same string. */
  gpString: number | null;
  id: string;
  technique: MnxTabTechnique | null;
  note: MnxNote;
  wantsHammerTarget: boolean;
  wantsSlideTarget: boolean;
  /** Grace notes are never a tie's origin: a tie joins principal notes. */
  grace: boolean;
}

interface ImportState {
  nextNoteId: number;
  /** Events are given ids only when a slur targets them. */
  nextEventId: number;
  /** Notes something in the source this converter cannot carry. */
  report: (label: string, measureIndex: number) => void;
}

export function gpifToMnx(source: GpifDocument, options: GpifImportOptions = {}): MnxStructure {
  const warn = options.onWarning ?? (() => {});
  const doc = withPickupLength(source);

  // Everything met but not represented, reported once per kind at the end — a
  // file with 40 let-rings wants one line, not 40.
  const unrepresented = new Map<string, { count: number; firstMeasure: number }>();
  const report = (label: string, measureIndex: number) => {
    const seen = unrepresented.get(label);
    if (seen) seen.count++;
    else unrepresented.set(label, { count: 1, firstMeasure: measureIndex });
  };

  const fifthsByMeasure = resolveFifths(doc);
  const globalMeasures = buildGlobalMeasures(doc, fifthsByMeasure, report);
  if (doc !== source) globalMeasures[0]!.number = 0;
  applyHarmonies(doc, globalMeasures);

  const state: ImportState = { nextNoteId: 0, nextEventId: 0, report };
  const parts = doc.tracks.map((track, trackIndex) =>
    buildPart(doc, track, trackIndex, fifthsByMeasure, state, warn)
  );

  // Verse ids are 1..N by position; declare only verses that carry a syllable.
  const usedVerses = new Set<number>();
  for (const [trackIndex] of doc.tracks.entries()) {
    for (const masterBar of doc.masterBars) {
      const bar = doc.bars.get(masterBar.barIds[trackIndex] ?? -1);
      for (const voiceId of bar?.voiceIds ?? []) {
        for (const beatId of doc.voices.get(voiceId)?.beatIds ?? []) {
          (doc.beats.get(beatId)?.lyricLines ?? []).forEach((chunk, index) => {
            if (chunk && chunk.trim()) usedVerses.add(index);
          });
        }
      }
    }
  }
  // A blank line BELOW a sung one is an unsung verse holding its place (an
  // instrumental first pass): declared empty, in order, so verse 2 stays verse 2
  // (src/model/lyricRows.ts). Blank lines past the last sung one say nothing.
  const highest = Math.max(-1, ...usedVerses);
  const held = Array.from({ length: highest + 1 }, (_, i) => i).filter(i => !usedVerses.has(i));
  const lineOrder = (held.length ? Array.from({ length: highest + 1 }, (_, i) => i) : [...usedVerses].sort((a, b) => a - b))
    .map(i => `${i + 1}`);
  const lineMetadata = Object.fromEntries(held.map(i => [`${i + 1}`, {}]));

  for (const [label, { count, firstMeasure }] of unrepresented) {
    warn(`measure ${firstMeasure + 1}: ${label} is not represented (${count} in the file).`);
  }

  return {
    mnx: { version: 1 },
    global: {
      measures: globalMeasures,
      ...(lineOrder.length > 0 ? { lyrics: { lineOrder, ...(held.length ? { lineMetadata } : {}) } } : {})
    },
    parts,
    _x: rootExtension(gpScoreInfoToWork(doc.metadata), options.encodingDate)
  };
}

/** Key signature carried forward across bars that declare none. */
function resolveFifths(doc: GpifDocument): number[] {
  const fifths: number[] = [];
  let current = 0;
  for (const masterBar of doc.masterBars) {
    if (masterBar.fifths !== null) current = masterBar.fifths;
    fifths.push(current);
  }
  return fifths;
}

function buildGlobalMeasures(
  doc: GpifDocument,
  fifthsByMeasure: number[],
  report: ImportState['report']
): MnxGlobalMeasure[] {
  const measures: MnxGlobalMeasure[] = [];
  const targetIds = directionTargetIds();

  // MNX declares attributes change-only; track what has been emitted.
  let lastTime = '';
  let lastFifths: number | null = null;
  // Guitar Pro stamps `TripletFeel` on every bar; a swing declaration persists
  // until another bar changes it, so only the changes are stated. A file that
  // is swung throughout ends up with one declaration on bar 1 — which is also
  // the one bar an engraver prints the marking over.
  let lastFeel = 'NoTripletFeel';

  for (const [barIndex, masterBar] of doc.masterBars.entries()) {
    const measure: MnxGlobalMeasure = {};
    for (const tag of masterBar.unrecognized ?? []) report(`master bar ${tag}`, barIndex);

    const fifths = fifthsByMeasure[barIndex] ?? 0;
    if (fifths !== lastFifths) {
      measure.key = { fifths };
      lastFifths = fifths;
    }

    const timeKey = `${masterBar.timeNumerator}/${masterBar.timeDenominator}`;
    if (timeKey !== lastTime) {
      measure.time = { count: masterBar.timeNumerator, unit: masterBar.timeDenominator };
      lastTime = timeKey;
    }

    if (masterBar.repeatStart) measure.repeatStart = {};
    if (masterBar.repeatCount !== null && masterBar.repeatCount > 1) {
      measure.repeatEnd = { times: masterBar.repeatCount };
    }
    if (masterBar.doubleBar) measure.barline = { type: 'double' };
    applyDirections(measure, masterBar, barIndex, targetIds, report);

    // Section / rehearsal labels: Guitar Pro conflates the two into one
    // `Section{Letter, Text}`; split, because a rehearsal mark is an index
    // into the score while a section name states what the music IS.
    const marker = masterBar.sectionLetter?.trim();
    const sectionText = masterBar.sectionText?.trim();
    if (marker) measure.rehearsal = { label: marker };
    if (sectionText) measure.section = { label: sectionText };

    const feel = (masterBar.tripletFeel ?? 'NoTripletFeel').trim() || 'NoTripletFeel';
    if (feel !== lastFeel) {
      // A return to straight is a declaration too: it cancels what is in force.
      if (barIndex > 0 || feel !== 'NoTripletFeel')
        measure._x = { mnxLab: { ...measure._x?.mnxLab, swing: swingFromTripletFeel(feel) } };
      lastFeel = feel;
    }

    for (const bpm of doc.tempoAutomations.get(barIndex) ?? []) {
      // A tempo the bar has just stated is the same mark again: files saved
      // from an earlier reading carry the opening tempo twice (tempo-once.test.ts).
      if (measure.tempos?.at(-1)?.bpm === bpm) continue;
      measure.tempos = measure.tempos ?? [];
      measure.tempos.push({ bpm, value: { base: 'quarter' } });
    }

    measures.push(measure);
  }

  collapseAlternateEndings(doc, measures);
  return measures;
}

type DirectionTargetToken = 'Segno' | 'SegnoSegno' | 'Coda' | 'DoubleCoda';

const TARGET_IDS: Record<DirectionTargetToken, string> = {
  Segno: 'segno', SegnoSegno: 'double-segno', Coda: 'coda', DoubleCoda: 'double-coda'
};

function directionTargetIds(): Map<string, string> {
  // Predeclare all four IDs, including absent targets: a malformed file still
  // retains what its jump intended to name, so traversal can diagnose the
  // missing destination instead of silently turning it into an unqualified jump.
  return new Map(Object.entries(TARGET_IDS));
}

function applyDirections(
  measure: MnxGlobalMeasure,
  masterBar: GpifDocument['masterBars'][number],
  barIndex: number,
  targetIds: Map<string, string>,
  report: ImportState['report']
): void {
  const atStart = { fraction: [0, 1] as [number, number] };
  // The END of the bar is its own length in whole notes, never a whole note: a jump
  // at [1, 1] lies past the end of a 3/8 bar, and the performance cannot reach it.
  const atEnd = { fraction: reduceFraction(masterBar.timeNumerator, masterBar.timeDenominator) };
  const navigation: { marks: MnxLabNavigationMark[]; jumps: MnxLabNavigationJump[] } = {
    marks: [],
    jumps: []
  };

  for (const token of masterBar.directionTargets) {
    if (token === 'Fine') {
      measure.fine = { location: atEnd };
    } else if (token === 'Segno') {
      measure.segno = { id: targetIds.get(token), location: atStart };
    } else if (token === 'SegnoSegno' || token === 'Coda' || token === 'DoubleCoda') {
      navigation.marks.push({
        id: targetIds.get(token)!,
        kind: token.includes('Coda') ? 'coda' : 'segno',
        ...(token === 'SegnoSegno' || token === 'DoubleCoda' ? { count: 2 as const } : {}),
        location: atStart
      });
    } else {
      report(`master bar direction Target ${token || '(empty)'}`, barIndex);
    }
  }

  const ref = (token: DirectionTargetToken) => targetIds.get(token);
  for (const token of masterBar.directionJumps) {
    if (token === 'DaSegno') measure.jump = { type: 'segno', location: atEnd };
    else if (token === 'DaSegnoAlFine') measure.jump = { type: 'dsalfine', location: atEnd };
    else {
      const jump = gpifLabJump(token, ref, atEnd);
      if (jump) navigation.jumps.push(jump);
      else report(`master bar direction Jump ${token || '(empty)'}`, barIndex);
    }
  }

  if (navigation.marks.length || navigation.jumps.length) {
    measure._x = { mnxLab: {
      ...measure._x?.mnxLab,
      navigation: {
        ...(navigation.marks.length ? { marks: navigation.marks } : {}),
        ...(navigation.jumps.length ? { jumps: navigation.jumps } : {})
      }
    } };
  }
}

function gpifLabJump(
  token: string,
  ref: (token: DirectionTargetToken) => string | undefined,
  location: { fraction: [number, number] }
): MnxLabNavigationJump | null {
  const text: Record<string, string> = {
    DaCapo: 'D.C.', DaCapoAlCoda: 'D.C. al Coda',
    DaCapoAlDoubleCoda: 'D.C. al Double Coda', DaCapoAlFine: 'D.C. al Fine',
    DaSegnoSegno: 'D.S.S.', DaSegnoAlCoda: 'D.S. al Coda',
    DaSegnoAlDoubleCoda: 'D.S. al Double Coda', DaSegnoSegnoAlCoda: 'D.S.S. al Coda',
    DaSegnoSegnoAlDoubleCoda: 'D.S.S. al Double Coda', DaSegnoSegnoAlFine: 'D.S.S. al Fine',
    DaCoda: 'To Coda', DaDoubleCoda: 'To Double Coda'
  };
  const common = { location, text: text[token] };
  switch (token) {
    case 'DaCapo': return { type: 'daCapo', ...common };
    case 'DaCapoAlFine': return { type: 'daCapoAlFine', ...common };
    case 'DaCapoAlCoda': return { type: 'daCapoAlCoda', resumeAt: ref('Coda'), ...common };
    case 'DaCapoAlDoubleCoda': return { type: 'daCapoAlCoda', resumeAt: ref('DoubleCoda'), ...common };
    case 'DaSegnoSegno': return { type: 'dalSegno', target: ref('SegnoSegno'), ...common };
    case 'DaSegnoSegnoAlFine': return { type: 'dalSegnoAlFine', target: ref('SegnoSegno'), ...common };
    case 'DaSegnoAlCoda': return { type: 'dalSegnoAlCoda', target: ref('Segno'), resumeAt: ref('Coda'), ...common };
    case 'DaSegnoAlDoubleCoda': return { type: 'dalSegnoAlCoda', target: ref('Segno'), resumeAt: ref('DoubleCoda'), ...common };
    case 'DaSegnoSegnoAlCoda': return { type: 'dalSegnoAlCoda', target: ref('SegnoSegno'), resumeAt: ref('Coda'), ...common };
    case 'DaSegnoSegnoAlDoubleCoda': return { type: 'dalSegnoAlCoda', target: ref('SegnoSegno'), resumeAt: ref('DoubleCoda'), ...common };
    case 'DaCoda': return { type: 'toCoda', target: ref('Coda'), ...common };
    case 'DaDoubleCoda': return { type: 'toCoda', target: ref('DoubleCoda'), ...common };
    default: return null;
  }
}

/**
 * Guitar Pro flags EVERY bar of a volta with the same ending mask; MNX states
 * the bracket once with a `duration`. Collapse each run of identical masks.
 */
function collapseAlternateEndings(doc: GpifDocument, measures: MnxGlobalMeasure[]): void {
  const maskAt = (index: number) => doc.masterBars[index]?.alternateEndingsMask ?? 0;

  for (let index = 0; index < measures.length; index++) {
    const mask = maskAt(index);
    if (!mask || mask === maskAt(index - 1)) continue; // not the start of a run

    let last = index;
    while (last + 1 < measures.length && maskAt(last + 1) === mask) last++;

    const numbers: number[] = [];
    for (let bit = 0; bit < 8; bit++) if (mask & (1 << bit)) numbers.push(bit + 1);

    // The schema requires `duration` on every ending — a one-bar volta is
    // `duration: 1`, not an omission. Found by the library's storage check on
    // the first real score with a one-bar third ending (studio storage, 2026-09-11).
    const duration = last - index + 1;
    measures[index].ending = { numbers, duration };
  }
}

/** Preserve triplet/quintuplet positions exactly, without a dyadic tick grid. */
/**
 * A file marked `Anacrusis` keeps the piece's signature on its first bar and
 * lets the notes say how long it is (alphaTab's `calculateDuration` reads it
 * the same way: the longest voice across every track). The lab stores a bar's
 * TRUE length as its signature, so the pickup becomes that length in the
 * signature's own unit — one beat of 4/4 is 1/4 — and `number: 0` marks it
 * (roadmap/proposed/core-anacrusis.md). Returns `doc` itself when nothing changes.
 */
function withPickupLength(doc: GpifDocument): GpifDocument {
  const first = doc.masterBars[0];
  if (!doc.anacrusis || !first || doc.masterBars.length < 2) return doc;
  let longest: [number, number] = [0, 1];
  for (const barId of first.barIds) {
    for (const voiceId of doc.bars.get(barId)?.voiceIds ?? []) {
      let onset: [number, number] = [0, 1];
      for (const beatId of doc.voices.get(voiceId)?.beatIds ?? []) {
        const beat = doc.beats.get(beatId);
        const rhythm = beat ? doc.rhythms.get(beat.rhythmRef) : undefined;
        if (beat && rhythm?.base && beat.graceKind === null) onset = advance(onset, rhythm);
      }
      if (onset[0] * longest[1] > longest[0] * onset[1]) longest = onset;
    }
  }
  // Empty, or not short: an ordinary first bar that happens to carry the flag.
  if (longest[0] === 0 || longest[0] * first.timeDenominator >= first.timeNumerator * longest[1]) return doc;
  let unit = first.timeDenominator;
  while ((longest[0] * unit) % longest[1] !== 0 && unit < 128) unit *= 2;
  if ((longest[0] * unit) % longest[1] !== 0) return doc;
  const pickup = { ...first, timeNumerator: (longest[0] * unit) / longest[1], timeDenominator: unit };
  return { ...doc, masterBars: [pickup, ...doc.masterBars.slice(1)] };
}

function reduceFraction(numerator: number, denominator: number): [number, number] {
  let a = Math.abs(numerator), b = denominator;
  while (b) [a, b] = [b, a % b];
  return [numerator / (a || 1), denominator / (a || 1)];
}

/** `onset` moved past one beat of `rhythm`, tuplet ratio applied. */
function advance(onset: [number, number], rhythm: GpifRhythm): [number, number] {
  const [n, d] = wholesToFraction(mnxDurationToWholes(rhythm.base!, rhythm.dots));
  const num = n * rhythm.tupletDenominator;
  const den = d * rhythm.tupletNumerator;
  return reduceFraction(onset[0] * den + num * onset[1], onset[1] * den);
}

/**
 * Chord symbols → `global.measures[i]._x.mnxLab.harmonies`. Guitar Pro states
 * a chord as a `Chord` diagram reference or a bare `FreeText`; both are read,
 * collected across every track, and deduplicated by position — harmony is
 * global in MNX Lab, and Guitar Pro stores it per beat per track.
 */
function applyHarmonies(doc: GpifDocument, measures: MnxGlobalMeasure[]): void {
  const byMeasure = new Map<number, Map<string, MnxHarmony>>();

  for (const [trackIndex, track] of doc.tracks.entries()) {
    for (const [measureIndex, masterBar] of doc.masterBars.entries()) {
      const bar = doc.bars.get(masterBar.barIds[trackIndex] ?? -1);
      for (const voiceId of bar?.voiceIds ?? []) {
        let onset: [number, number] = [0, 1];
        for (const beatId of doc.voices.get(voiceId)?.beatIds ?? []) {
          const beat = doc.beats.get(beatId);
          if (!beat) continue;
          const rhythm = doc.rhythms.get(beat.rhythmRef);

          const chordName = beat.chordId !== null ? track.chordNames.get(beat.chordId) : undefined;
          const freeText = beat.freeText?.trim() ?? '';
          // A diagram's name is a chord whatever it says; bare free text only
          // when it spells one — otherwise it is a direction (buildSequence).
          const symbol = chordName?.trim() || (spellsChord(freeText) ? freeText : '');
          const parsed = symbol ? parseChordSymbol(symbol) : null;
          if (parsed) {
            const fraction = onset;
            const key = `${fraction[0]}/${fraction[1]}`;
            const slot = byMeasure.get(measureIndex) ?? new Map<string, MnxHarmony>();
            // First track wins; a later track restating the same chord is the
            // same musical fact, not a second one.
            if (!slot.has(key)) slot.set(key, { location: { fraction }, ...parsed });
            byMeasure.set(measureIndex, slot);
          }

          if (rhythm?.base && beat.graceKind === null) onset = advance(onset, rhythm);
        }
      }
    }
  }

  for (const [index, slot] of byMeasure) {
    const measure = measures[index];
    if (!measure) continue;
    const harmonies = [...slot.values()].sort(
      (a, b) =>
        a.location.fraction[0] / a.location.fraction[1] -
        b.location.fraction[0] / b.location.fraction[1]
    );
    measure._x = { ...measure._x, mnxLab: { ...measure._x?.mnxLab, harmonies } };
  }
}

/**
 * Does bare free text spell a chord symbol? `parseChordSymbol` never refuses —
 * "Verse 1-4" comes back as an `other` chord — so the test is structural: a
 * root and a quality the suffix table names, or N.C. Anything less is text.
 */
function spellsChord(text: string): boolean {
  const parsed = text ? parseChordSymbol(text) : null;
  return parsed !== null && (parsed.quality === 'none' || (parsed.root !== undefined && parsed.quality !== 'other'));
}

function buildPart(
  doc: GpifDocument,
  track: GpifTrack,
  trackIndex: number,
  fifthsByMeasure: number[],
  state: ImportState,
  warn: (message: string) => void
): MnxPart {
  const tuning = track.tuningLowToHigh;
  const stringCount = tuning.length;

  const measures: MnxPartMeasure[] = [];
  let lastClefKey = '';
  // Per-voice state that outlives a measure: lyric hyphen continuation, the
  // technique-target records, and the beat ordinal the records are ordered by.
  const lyricContinuation = new Map<number, boolean[]>();
  const voiceRecords = new Map<number, NoteRecord[]>();
  const voiceOrder = new Map<number, number>();
  // Guitar Pro stamps a dynamic on every beat; MNX states the changes. The
  // part tracks what it last stated, each voice what it last played — so a
  // voice that first appears mid-piece inherits the part's level instead of
  // restating it.
  const voiceDynamics = new Map<number, { last: string | null }>();
  const partDynamic = { current: doc.unmarkedDynamic ?? 'MF' };
  const voiceSlurs = new Map<number, SlurState>();

  for (const [measureIndex, masterBar] of doc.masterBars.entries()) {
    const fifths = fifthsByMeasure[measureIndex] ?? 0;
    const measure: MnxPartMeasure = { sequences: [] };
    const marks: MeasureMarks = { dynamics: [], arpeggios: [], directions: [] };

    const bar = doc.bars.get(masterBar.barIds[trackIndex] ?? -1);

    // Clefs are emitted change-only, matching the rest of the project.
    const clef = CLEFS[bar?.clef ?? ''] ?? CLEFS.G2;
    const clefKey = `${clef.sign}/${clef.staffPosition}`;
    if (clefKey !== lastClefKey) {
      measure.clefs = [{ clef }];
      lastClefKey = clefKey;
    }

    for (const [voiceIndex, voiceId] of (bar?.voiceIds ?? []).entries()) {
      const beats =
        voiceId < 0
          ? []
          : (doc.voices.get(voiceId)?.beatIds ?? [])
              .map(id => doc.beats.get(id))
              .filter((beat): beat is GpifBeat => beat !== undefined);
      // Keep source voice numbers across gaps, but never materialize padding.
      // A real beat with no notes remains an authored rest in buildSequence.
      if (beats.length === 0) continue;

      if (!lyricContinuation.has(voiceIndex)) lyricContinuation.set(voiceIndex, []);
      if (!voiceRecords.has(voiceIndex)) voiceRecords.set(voiceIndex, []);
      if (!voiceDynamics.has(voiceIndex)) voiceDynamics.set(voiceIndex, { last: null });
      if (!voiceSlurs.has(voiceIndex)) voiceSlurs.set(voiceIndex, { from: null, measureIndex: 0 });

      measure.sequences.push(
        buildSequence(doc, beats, voiceIndex, track, fifths, measureIndex, state, warn, {
          lyricContinuation: lyricContinuation.get(voiceIndex)!,
          records: voiceRecords.get(voiceIndex)!,
          nextOrder: () => {
            const value = voiceOrder.get(voiceIndex) ?? 0;
            voiceOrder.set(voiceIndex, value + 1);
            return value;
          },
          dynamic: voiceDynamics.get(voiceIndex)!,
          partDynamic,
          marks,
          slur: voiceSlurs.get(voiceIndex)!
        })
      );
    }

    if (measure.sequences.length === 0) {
      measure.sequences.push({ voice: 'v1', content: [], fullMeasure: {} });
    }

    const byPosition = (a: { position: { fraction: [number, number] } },
      b: { position: { fraction: [number, number] } }) =>
      a.position.fraction[0] / a.position.fraction[1] - b.position.fraction[0] / b.position.fraction[1];
    if (marks.dynamics.length) measure.dynamics = marks.dynamics.sort(byPosition);
    if (marks.arpeggios.length) measure.arpeggios = marks.arpeggios.sort(byPosition);
    if (marks.directions.length) measure.directions = marks.directions.sort(byPosition);

    measures.push(measure);
  }

  for (const records of voiceRecords.values()) resolveTargets(records);
  for (const slur of voiceSlurs.values()) {
    if (slur.from) state.report('beat <Legato> slurring into nothing', slur.measureIndex);
  }

  const transposition = gpTranspositionToMnx(track.transpositionPitch);
  const part: MnxPart = {
    id: `P${trackIndex + 1}`,
    name: track.name.trim() || 'unknown',
    measures,
    ...(transposition ? { transposition } : {})
  };

  if (stringCount > 0) {
    part._x = {
      mnxLab: {
        // MNX tuning entries run string 1 = highest; GPIF pitches run low→high.
        strings: alphaTabTuningToMnx([...tuning].reverse(), fifthsByMeasure[0] ?? 0),
        ...(track.capo ? { capo: track.capo } : {}),
        // Guitar Pro scores are single-source tab+notation, exactly the tab
        // extension's model.
        tab: { staffKind: 'both' as const }
      }
    };
  }

  return part;
}

interface VoiceState {
  lyricContinuation: boolean[];
  records: NoteRecord[];
  nextOrder: () => number;
  /** The GPIF dynamic this voice last played; null before its first note. */
  dynamic: { last: string | null };
  /** The GPIF dynamic the part last stated. */
  partDynamic: { current: string };
  marks: MeasureMarks;
  slur: SlurState;
}

/** A voice's open legato chain: the event it started on, and where. */
interface SlurState {
  from: MnxEvent | null;
  measureIndex: number;
}

/** Part-measure objects the voices of one measure contribute to. */
interface MeasureMarks {
  dynamics: MnxDynamic[];
  arpeggios: MnxArpeggio[];
  directions: MnxDirection[];
}

function buildSequence(
  doc: GpifDocument,
  beats: GpifBeat[],
  voiceIndex: number,
  track: GpifTrack,
  fifths: number,
  measureIndex: number,
  state: ImportState,
  warn: (message: string) => void,
  voice: VoiceState
): MnxSequence {
  const content: MnxSequenceItem[] = [];
  const groups = groupTuplets(doc, beats);
  let onset: [number, number] = [0, 1];

  // Grace beats and tuplet beats are both RUNS in Guitar Pro — a per-beat flag
  // repeated across neighbours — and both are single CONTAINERS in MNX, so the
  // walk buffers a run and flushes it when the run ends.
  let graceRun: MnxEvent[] = [];
  let graceKind: string | null = null;
  let tupletRun: { events: MnxEvent[]; group: TupletGroup } | null = null;

  /** A finished grace run, emitted immediately BEFORE the beat it decorates. */
  const flushGrace = () => {
    if (graceRun.length === 0) return;
    if (tupletRun) {
      warn(
        `measure ${measureIndex + 1}: a grace note inside a tuplet was moved ahead ` +
          `of the group (MNX tuplets contain events, not containers).`
      );
    }
    const grace: MnxGrace = { type: 'grace', content: graceRun };
    // `BeforeBeat` is the acciaccatura crushed in ahead of the beat; `OnBeat`
    // lands on the beat and delays its principal. MNX names the same two
    // `stealPrevious` and `stealFollowing`.
    grace.graceType = graceKind === 'OnBeat' ? 'stealFollowing' : 'stealPrevious';
    content.push(grace);
    graceRun = [];
    graceKind = null;
  };

  const flushTuplet = () => {
    if (!tupletRun) return;
    const { events, group } = tupletRun;
    tupletRun = null;
    const ratio = tupletRatio(
      events.map(e => mnxDurationToWholes(e.duration.base, e.duration.dots ?? 0)),
      group.numerator,
      group.denominator
    );
    if (!ratio) {
      // An incomplete group performs in a time no MNX duration × multiple
      // spells; emit the events flat and say what was lost.
      warn(
        `measure ${measureIndex + 1}: a ${group.numerator}:${group.denominator} ` +
          `tuplet of ${events.length} beat(s) does not fill a whole group; its notes ` +
          `were written without the tuplet.`
      );
      content.push(...events);
      return;
    }
    content.push({ type: 'tuplet', content: events, ...ratio });
  };

  for (const [beatIndex, beat] of beats.entries()) {
    const order = voice.nextOrder();
    const rhythm = doc.rhythms.get(beat.rhythmRef);
    const base = rhythm?.base ?? null;
    if (base === null) {
      warn(
        `measure ${measureIndex + 1}: unsupported Guitar Pro duration; the beat was skipped.`
      );
      continue;
    }
    const dots = rhythm?.dots ?? 0;
    const grace = beat.graceKind !== null;
    const at = onset;
    if (!grace) onset = advance(onset, rhythm!);
    for (const tag of rhythm?.unrecognized ?? []) state.report(`rhythm ${tag}`, measureIndex);
    for (const tag of beat.unrecognized ?? []) state.report(`beat ${tag}`, measureIndex);

    const event: MnxEvent = {
      duration: dots > 0 ? { base, dots } : { base }
    };

    const noteIds = beat.noteIds ?? [];
    if (noteIds.length === 0) {
      event.rest = {};
    } else {
      const markings = markingsOf(noteIds, doc, measureIndex, state);
      if (markings) event.markings = markings;
      event.notes = noteIds.flatMap(id => {
        const note = doc.notes.get(id);
        return note
          ? [buildNote(note, id, track, fifths, order, state, voice.records, warn, measureIndex, grace)]
          : [];
      });
    }

    // Only a sounding principal beat states a level: Guitar Pro stamps rests
    // and graces too, and a rest's stamp is nothing a listener hears.
    if (!grace && noteIds.length > 0 && beat.dynamic) {
      const last = voice.dynamic.last ?? voice.partDynamic.current;
      if (beat.dynamic !== last && beat.dynamic !== voice.partDynamic.current) {
        const value = DYNAMICS[beat.dynamic];
        if (value) voice.marks.dynamics.push({ position: { fraction: at }, type: 'immediate', value });
        else state.report(`beat <Dynamic>${beat.dynamic}</Dynamic>`, measureIndex);
        voice.partDynamic.current = beat.dynamic;
      }
      voice.dynamic.last = beat.dynamic;
    }

    // A beat's free text is a chord symbol when it spells one and no diagram
    // names the chord (applyHarmonies); anything else — "Intro", "Verse 1-4",
    // "let ring" — is text over the staff. Guitar Pro gives it no placement,
    // and it draws above.
    const freeText = beat.freeText?.trim();
    if (freeText) {
      const chordName = beat.chordId !== null ? track.chordNames.get(beat.chordId)?.trim() : undefined;
      if (chordName || !spellsChord(freeText)) {
        voice.marks.directions.push({ position: { fraction: at }, text: freeText, orient: 'above' });
      }
    }

    const stroke = beat.arpeggio ?? beat.brush;
    const strokeName = beat.arpeggio ? `<Arpeggio>${stroke}</Arpeggio>` : `Property Brush ${stroke}`;
    if (beat.brush && (beat.arpeggio || (event.notes?.length ?? 0) < 2)) {
      state.report(`beat Property Brush ${beat.brush}${beat.arpeggio ? ' beside an arpeggio' : ' on fewer than two notes'}`, measureIndex);
    }
    if (stroke && event.notes && event.notes.length > 1) {
      // Guitar Pro names the STROKE, MNX the pitch: `Up` is an upstroke, which
      // meets the highest string first, so the roll falls — MNX `down`. alphaTab
      // plays it that way and Soundslice exports it as <arpeggiate direction="down">.
      const direction = stroke === 'Up' ? 'down' : stroke === 'Down' ? 'up' : null;
      if (!direction || grace) {
        state.report(`beat ${strokeName}${grace ? ' on a grace note' : ''}`, measureIndex);
      } else {
        // The span runs bottom to top by pitch, whatever way the roll goes.
        const byPitch = [...event.notes].sort((a, b) => pitchToMidi(a.pitch) - pitchToMidi(b.pitch));
        voice.marks.arpeggios.push({
          position: { fraction: at },
          span: { start: byPitch[0].id!, end: byPitch[byPitch.length - 1].id! },
          direction,
          // Guitar Pro always prints the direction as an arrowhead.
          arrow: true,
          ...(beat.arpeggio ? {} : { _x: { mnxLab: { strum: true } } })
        });
      }
    }

    const lyrics = buildLyrics(beat, voice.lyricContinuation);
    if (lyrics) event.lyrics = lyrics;

    // Guitar Pro slurs a beat into the next one, and chains: every beat of a
    // slur but the last carries the origin flag. MNX states one slur, from the
    // first event to the last, which must then have an id to be named by.
    if (voice.slur.from) {
      if (!beat.legatoOrigin) {
        // Guitar Pro will flag a rest as the destination (Sun-did-glide.gpx
        // does, 15 times, last note of a bar into the rest after it), but a
        // slur joins notes: one ending on a rest is named, not drawn.
        if (event.notes?.length) {
          event.id = `e${state.nextEventId++}`;
          voice.slur.from.slurs = [{ target: event.id }];
        } else {
          state.report('beat <Legato> slurring into a rest', measureIndex);
        }
        voice.slur.from = null;
      }
    } else if (beat.legatoOrigin) {
      voice.slur.from = event;
      voice.slur.measureIndex = measureIndex;
    }

    if (beat.graceKind !== null) {
      if (graceKind !== null && graceKind !== beat.graceKind) flushGrace();
      // A grace beat is un-timed: it neither joins a tuplet group nor ends one.
      graceRun.push(event);
      graceKind = graceKind ?? beat.graceKind;
      continue;
    }

    const group = groups.get(beatIndex);
    if (tupletRun && tupletRun.group !== group) flushTuplet();
    if (group) {
      flushGrace();
      if (!tupletRun) tupletRun = { events: [], group };
      tupletRun.events.push(event);
      continue;
    }

    flushGrace();
    content.push(event);
  }

  flushTuplet();
  flushGrace();

  return { voice: `v${voiceIndex + 1}`, content };
}

interface TupletGroup {
  numerator: number;
  denominator: number;
}

/**
 * GPIF flags each beat's rhythm with `num:den` and groups nothing; a group is
 * re-derived by filling with written duration, so six flagged eighths are two
 * triplets and not one six-note tuplet.
 *
 * A group closes at the first beat where it is WHOLE: exactly `num` of one
 * plain note value — the unit an MNX tuplet can name. Nothing about the first
 * beat sets the unit, in either direction:
 *
 * - a triplet of eighths that opens with a hammered pair of sixteenths
 *   (16th 16th 8th 8th = three eighths) closed after its third beat when the
 *   target was `num` × the first beat, two sixteenths over, and fell out of its
 *   tuplet a third of a beat too long (Strolling Down the Highway, bars 14–15);
 * - a long-short triplet (quarter, eighth = three eighths) never reached
 *   `num` × its quarter, kept the next triplet's beats, and read back as one
 *   six-note group (the same piece, bar 16 — the same day, after the first fix,
 *   which still required that minimum).
 *
 * Six flagged eighths are still two triplets: the first closes at three.
 * Grace beats are un-timed and pass through without joining or breaking a
 * group.
 */
function groupTuplets(doc: GpifDocument, beats: GpifBeat[]): Map<number, TupletGroup> {
  const groups = new Map<number, TupletGroup>();
  let current: TupletGroup | null = null;
  let filled = 0;
  let whole = false;
  /** `wholes` is `num` of one plain note value (a power of two, breve down). */
  const plainTimes = (wholes: number, num: number) => {
    const unit = Math.log2(wholes / num);
    return Math.abs(unit - Math.round(unit)) < 1e-9 && unit <= 1;
  };

  for (const [index, beat] of beats.entries()) {
    if (beat.graceKind !== null) continue;
    const rhythm = doc.rhythms.get(beat.rhythmRef);
    const flagged =
      rhythm && rhythm.base !== null &&
      (rhythm.tupletNumerator !== 1 || rhythm.tupletDenominator !== 1);

    if (!flagged || !rhythm) {
      current = null;
      continue;
    }

    if (
      !current ||
      current.numerator !== rhythm.tupletNumerator ||
      current.denominator !== rhythm.tupletDenominator ||
      whole
    ) {
      current = { numerator: rhythm.tupletNumerator, denominator: rhythm.tupletDenominator };
      filled = 0;
    }

    groups.set(index, current);
    filled += mnxDurationToWholes(rhythm.base!, rhythm.dots);
    whole = plainTimes(filled, current.numerator);
  }

  return groups;
}

/**
 * GPIF beat `Lyrics/Line` entries → MNX `event.lyrics.lines`. A syllable that
 * continues into the next one ends with `-`; MNX says the same with
 * `type: 'start' | 'middle'`, which needs the previous chunk of the same
 * verse — carried across beats (and barlines) in `previousContinued`.
 */
function buildLyrics(
  beat: GpifBeat,
  previousContinued: boolean[]
): { lines: Record<string, MnxEventLyricLine> } | undefined {
  const chunks = beat.lyricLines;
  if (!chunks?.length) return undefined;

  const lines: Record<string, MnxEventLyricLine> = {};

  for (const [index, raw] of chunks.entries()) {
    const chunk = (raw ?? '').trim();
    // A blank line on this beat is a note the verse does not sing: a word
    // hyphenated across it ("Strol- · lin'") is still one word. The blank is
    // only there because another verse sings on this beat.
    if (!chunk) continue;

    const continues = chunk.endsWith('-');
    // `+` is Guitar Pro's escape for a space inside a single syllable.
    const text = (continues ? chunk.slice(0, -1) : chunk).replace(/\+/g, ' ');
    if (!text) {
      previousContinued[index] = false;
      continue;
    }

    const started = previousContinued[index] === true;
    lines[`${index + 1}`] = {
      text,
      type: continues ? (started ? 'middle' : 'start') : started ? 'end' : 'whole'
    };
    previousContinued[index] = continues;
  }

  return Object.keys(lines).length > 0 ? { lines } : undefined;
}

/**
 * A beat's articulations from its notes' `<Accent>` bitmasks. Guitar Pro
 * marks notes; MNX marks the event — so a marking on any note of a chord marks
 * the chord, which is also where an engraver draws it.
 */
function markingsOf(
  noteIds: number[],
  doc: GpifDocument,
  measureIndex: number,
  state: ImportState
): MnxEventMarkings | undefined {
  let flags = 0;
  for (const id of noteIds) flags |= doc.notes.get(id)?.accentFlags ?? 0;
  if (!flags) return undefined;

  const markings: MnxEventMarkings = {};
  let known = 0;
  for (const [bit, name] of ACCENT_MARKINGS) {
    known |= bit;
    if (flags & bit) (markings as Record<string, object>)[name] = {};
  }
  if (flags & ~known) {
    state.report(`note <Accent> bits 0x${(flags & ~known).toString(16)}`, measureIndex);
  }
  return Object.keys(markings).length ? markings : undefined;
}

function buildNote(
  gpNote: GpifNote,
  sourceId: number,
  track: GpifTrack,
  fifths: number,
  order: number,
  state: ImportState,
  records: NoteRecord[],
  warn: (message: string) => void,
  measureIndex: number,
  grace: boolean
): MnxNote {
  const id = `n${state.nextNoteId++}`;
  const stopped = soundingMidi(gpNote, track);
  const node = artificialNode(gpNote, measureIndex, warn);
  const naturalLift = naturalNodeLift(gpNote, measureIndex, warn);
  // An artificial harmonic sounds at its node, counted up from the stopped fret;
  // a natural one at its node counted from the nut, so 7 sounds the twelfth, not
  // the fret. MNX pitch is what sounds, and the fret played stays on the note.
  const midi = node ? stopped + node.interval : stopped + naturalLift;
  const authored = gpNote.concertPitch;
  const matches = authored && pitchToMidi(authored) === midi;
  // Guitar Pro may spell the stopped note; the octave above keeps its spelling.
  const lifted = !matches && authored && node && node.interval % 12 === 0 && pitchToMidi(authored) === stopped
    ? { ...authored, octave: authored.octave + node.interval / 12 }
    : undefined;
  if (authored && !matches && !lifted) {
    warn(`note ${sourceId}: ConcertPitch disagrees with sounding pitch; spelling was reconstructed.`);
  }
  const mnxNote: MnxNote = {
    id,
    pitch: matches ? { ...authored } : lifted ?? spellAuthored(gpNote.accidental, midi, track.capo) ?? midiToPitch(midi, fifths)
  };
  const stringCount = track.tuningLowToHigh.length;
  const onFingerboard = gpNote.string !== null && stringCount > 0;
  if (onFingerboard) {
    mnxNote._x = {
      mnxLab: {
        // GPIF string 0 = lowest; MNX string 1 = highest.
        string: stringCount - gpNote.string!,
        fret: gpNote.fret ?? 0
      }
    };
  }

  const { technique, wantsHammerTarget, wantsSlideTarget } = readTechniques(gpNote);
  if (node && technique?.harmonic) {
    technique.harmonic.touchingPitch = midiToPitch(stopped + node.touch, fifths);
  }
  if (technique) {
    mnxNote._x = mnxNote._x ?? {};
    mnxNote._x.mnxLab = { ...mnxNote._x.mnxLab, tab: { technique } };
  }

  if (gpNote.tieOrigin !== undefined) {
    const origin = records.find(record => record.sourceId === gpNote.tieOrigin);
    if (!origin) throw new Error(`Tie source ${gpNote.tieOrigin} is missing from this voice`);
    origin.note.ties = [{ target: id }];
  } else if (gpNote.tieDestination) {
    // GPIF flags the tied-INTO note and names no origin: it is the latest
    // earlier principal note in this voice on the same string (on the same
    // pitch, off the fingerboard).
    let origin: NoteRecord | undefined;
    for (let index = records.length - 1; index >= 0 && !origin; index--) {
      const record = records[index];
      if (record.order >= order || record.grace) continue;
      const sameSeat = gpNote.string !== null
        ? record.gpString === gpNote.string
        : record.gpString === null && pitchToMidi(record.note.pitch) === midi;
      if (sameSeat) origin = record;
    }
    if (origin) {
      origin.note.ties = [{ target: id }];
      // A tie holds one pitch: the destination sounds what the origin does.
      mnxNote.pitch = { ...origin.note.pitch };
      const originFret = origin.note._x?.mnxLab?.fret;
      if (mnxNote._x?.mnxLab && originFret !== undefined) mnxNote._x.mnxLab.fret = originFret;
    } else {
      warn(
        `measure ${measureIndex + 1}: note ${sourceId} is tied from nothing — no earlier ` +
          `note on its string in this voice; it was kept without a tie.`
      );
    }
  }

  if (gpNote.ghost) state.report('ghost-note styling (<AntiAccent>)', measureIndex);
  for (const tag of gpNote.unrecognized ?? []) state.report(`note ${tag}`, measureIndex);

  records.push({
    sourceId,
    order,
    gpString: gpNote.string,
    id,
    technique,
    note: mnxNote,
    wantsHammerTarget,
    wantsSlideTarget,
    grace
  });

  return mnxNote;
}

const AUTHORED_ALTERS: Record<string, number> = { Sharp: 1, Flat: -1, Natural: 0, DoubleSharp: 2, DoubleFlat: -2 };
const STEPS = ['C', 'D', 'E', 'F', 'G', 'A', 'B'] as const;
const STEP_PC: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
/** Diatonic steps a capo of N semitones moves a shape: 2 is a major second
 *  (E → F♯), 3 a minor third (E → G), 6 an augmented fourth. */
const CAPO_STEPS = [0, 1, 1, 2, 2, 3, 3, 4, 5, 5, 6, 6];

/** `midi` spelled with exactly `alter`, or null when that alter lands on no step. */
function spellWith(midi: number, alter: number): MnxPitch | null {
  const natural = midi - alter;
  const step = STEPS.find(s => STEP_PC[s] === ((natural % 12) + 12) % 12);
  if (!step) return null;
  const octave = Math.floor((natural - STEP_PC[step]) / 12) - 1;
  return alter ? { step, octave, alter } : { step, octave };
}

/**
 * The spelling a note's own `<Accidental>` asks for, carried to sounding pitch.
 *
 * Soundslice writes the accidental of the FINGERED note — the shape before the
 * capo (Baby Please Don't Go, capo 2: 461 of 484 spell validly that way, 157
 * as sounding) — so the shape is spelled first and moved up by the capo's
 * interval, which keeps a chord's spelling coherent: an open-E shape at capo 2
 * reads F♯–C♯–A♯, never G♭–D♭–B♭. An accidental that does not spell the shape
 * is not a spelling at all — Guitar Pro's own files carry ones that fit neither
 * reading reliably (Sun-did-glide.gpx: 77% shape, 56% sounding), and honouring
 * them as sounding spelled its B's as C♭ — so the key decides instead.
 */
function spellAuthored(accidental: string | undefined, midi: number, capo: number): MnxPitch | null {
  const alter = accidental === undefined ? undefined : AUTHORED_ALTERS[accidental];
  if (alter === undefined) return null;
  const shape = spellWith(midi - capo, alter);
  if (shape) {
    const steps = CAPO_STEPS[capo % 12] + 7 * Math.floor(capo / 12);
    const index = shape.octave * 7 + STEPS.indexOf(shape.step) + steps;
    const step = STEPS[((index % 7) + 7) % 7];
    const octave = Math.floor(index / 7);
    const moved = midi - ((octave + 1) * 12 + STEP_PC[step]);
    if (Math.abs(moved) <= 2) return moved ? { step, octave, alter: moved } : { step, octave };
  }
  return null;
}

/**
 * Sounding pitch, in preference order: the fingerboard arithmetic the field
 * notes verified on every fixture note (`tuning[string] + fret + capo`), then
 * the stated `Midi`, GP6's `Tone`/`Octave` pair, then explicit `ConcertPitch`.
 */
function soundingMidi(note: GpifNote, track: GpifTrack): number {
  if (note.soundingMidiOverride !== null && note.soundingMidiOverride !== undefined) {
    return note.soundingMidiOverride;
  }
  if (note.string !== null && note.fret !== null) {
    const open = track.tuningLowToHigh[note.string];
    if (open !== undefined) return open + note.fret + track.capo;
  }
  if (note.midi !== null) return note.midi;
  if (note.tone !== null && note.octave !== null) return note.tone + 12 * note.octave - 12;
  if (note.concertPitch) return pitchToMidi(note.concertPitch);
  return 60;
}

/**
 * An artificial harmonic's node, from `HarmonicFret` (absent = the octave):
 * how far up from the stopped fret it is touched, and what it sounds. Only for
 * a `.gpif` note — a binary GP3–5 note arrives with its sounding pitch already
 * worked out (`soundingMidiOverride`).
 */
function artificialNode(
  note: GpifNote,
  measureIndex: number,
  warn: (message: string) => void
): { touch: number; interval: number } | null {
  if (note.harmonicType !== 'Artificial' || note.soundingMidiOverride != null || note.string === null || note.fret === null) return null;
  const touch = note.harmonicFret ?? 12;
  const interval = harmonicInterval(touch);
  if (interval === undefined) {
    warn(`measure ${measureIndex + 1}: an artificial harmonic touched ${touch} frets up is not a known node; it sounds at the stopped fret.`);
    return null;
  }
  return { touch, interval };
}

/**
 * How far a natural harmonic sounds above its fret's own pitch: the node's
 * interval less the fret (0 at 12, where the two agree). Only for a `.gpif`
 * note — a binary GP3–5 note arrives with its sounding pitch already worked out.
 */
function naturalNodeLift(note: GpifNote, measureIndex: number, warn: (message: string) => void): number {
  if (note.harmonicType !== 'Natural' || note.soundingMidiOverride != null || note.string === null || note.fret === null) return 0;
  const interval = harmonicInterval(note.fret);
  if (interval === undefined) {
    warn(`measure ${measureIndex + 1}: a natural harmonic at fret ${note.fret} is not a known node; it sounds at the fret.`);
    return 0;
  }
  return interval - note.fret;
}

function readTechniques(note: GpifNote): {
  technique: MnxTabTechnique | null;
  wantsHammerTarget: boolean;
  wantsSlideTarget: boolean;
} {
  const technique: MnxTabTechnique = {};
  let found = false;
  let wantsHammerTarget = false;
  let wantsSlideTarget = false;

  if (note.vibrato) {
    technique.vibrato = true;
    found = true;
  }
  if (note.hopoOrigin) {
    // ONE adornment (extension v6): direction stays implicit in the pitches.
    // The file stores no link; the destination — the next note on the same
    // string in this voice — is resolved by `resolveTargets`, and an origin
    // with no destination drops the adornment rather than dangle a reference.
    wantsHammerTarget = true;
  }
  const flags = note.slideFlags;
  if (flags !== null) {
    if (flags & (SLIDE_SHIFT | SLIDE_LEGATO)) {
      technique.slide = { type: flags & SLIDE_LEGATO ? 'legato' : 'shift' };
      wantsSlideTarget = true;
      found = true;
    } else if (flags & (SLIDE_OUT_DOWN | SLIDE_OUT_UP)) {
      technique.slide = {
        type: 'slideOut',
        direction: flags & SLIDE_OUT_DOWN ? 'down' : 'up'
      };
      found = true;
    } else if (flags & (SLIDE_IN_FROM_BELOW | SLIDE_IN_FROM_ABOVE)) {
      technique.slide = {
        type: 'slideIn',
        direction: flags & SLIDE_IN_FROM_ABOVE ? 'down' : 'up'
      };
      found = true;
    }
  }
  const bend = buildBend(note);
  if (bend) {
    technique.bend = bend;
    found = true;
  }
  if (note.harmonicType !== null) {
    const type = HARMONIC_TYPES[note.harmonicType];
    if (type) {
      technique.harmonic = { type };
      found = true;
    }
  }
  if (note.palmMute) {
    technique.palmMute = true;
    found = true;
  }
  if (note.dead) {
    technique.dead = true;
    found = true;
  }

  return {
    technique: found || wantsHammerTarget ? technique : null,
    wantsHammerTarget,
    wantsSlideTarget
  };
}

/**
 * The bend CURVE from GPIF's seven floats. Values are percent of a whole tone
 * (100 = 2 semitones, so semitones = value / 50); offsets are percent of the
 * note's duration. Fixture evidence (field notes §8): a plain bend states only
 * origin and destination values, and the curve is the two endpoints.
 */
function buildBend(note: GpifNote): { points: MnxBendPoint[] } | null {
  const bend = note.bend;
  if (!bend) return null;

  if (bend.points) {
    const points = bend.points.map(point => ({ ...point }));
    if (!points.some(point => point.alter !== 0)) return null;
    if (points.length === 1) points.unshift({ position: 0, alter: 0 });
    return { points };
  }

  const origin = (bend.originValue ?? 0) / 50;
  const destination = (bend.destinationValue ?? 0) / 50;

  const points: MnxBendPoint[] = [{ position: 0, alter: origin }];
  if (bend.originOffset !== null) {
    points.push({ position: bend.originOffset / 100, alter: origin });
  }
  if (bend.middleValue !== null) {
    const middle = bend.middleValue / 50;
    const positioned = [bend.middleOffset1, bend.middleOffset2].filter(
      (offset): offset is number => offset !== null
    );
    if (positioned.length > 0) {
      for (const offset of positioned) points.push({ position: offset / 100, alter: middle });
    } else if (middle !== (origin + destination) / 2) {
      // An unpositioned middle sits at the MIDPOINT. Guitar Pro draws it there
      // and alphaTab reads it there (offset 30 of 60), so the position is not
      // actually ambiguous -- and treating it as such was destructive rather
      // than conservative. A bend and release states origin 0, middle 50,
      // destination 0: drop its middle and the curve is flat, at which point
      // "a curve that never leaves zero is no bend" below discards the whole
      // gesture. Every bend in a real transcription can be lost this way.
      //
      // A middle that IS the linear interpolation needs no point: the straight
      // line already passes through it at 0.5.
      points.push({ position: 0.5, alter: middle });
    }
  }
  if (bend.destinationOffset !== null && bend.destinationOffset < 100) {
    points.push({ position: bend.destinationOffset / 100, alter: destination });
  }
  points.push({ position: 1, alter: destination });

  points.sort((a, b) => a.position - b.position);
  const deduped = points.filter(
    (point, index) =>
      index === 0 ||
      point.position !== points[index - 1].position ||
      point.alter !== points[index - 1].alter
  );

  // A curve that never leaves zero is no bend.
  if (!deduped.some(point => point.alter !== 0)) return null;
  return { points: deduped };
}

/**
 * Pairs hammer-on/slide origins with their destinations: the first later note
 * on the same string in the same voice chain. An origin with no destination
 * loses the adornment (a `hammerPull` without a target would dangle); a
 * shift/legato slide keeps its type and merely omits the target.
 */
function resolveTargets(records: NoteRecord[]): void {
  for (const [index, record] of records.entries()) {
    if (!record.wantsHammerTarget && !record.wantsSlideTarget) continue;

    let target: NoteRecord | null = null;
    for (let later = index + 1; later < records.length; later++) {
      const candidate = records[later];
      if (candidate.order > record.order && candidate.gpString === record.gpString) {
        target = candidate;
        break;
      }
    }

    const technique = record.technique;
    if (!technique) continue;

    if (record.wantsHammerTarget && target) technique.hammerPull = { target: target.id };
    if (record.wantsSlideTarget && target && technique.slide) {
      technique.slide.target = target.id;
    }

    // A hammer origin with no destination may leave the technique empty.
    if (Object.keys(technique).length === 0) {
      const mnxLab = record.note._x?.mnxLab;
      if (mnxLab?.tab) {
        delete mnxLab.tab;
        if (Object.keys(mnxLab).length === 0) delete record.note._x;
      }
    }
  }
}
