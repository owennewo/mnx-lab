/**
 * A document as the play-along view reads it: one part's notes on their strings along a line of
 * quarter-note beats, repeats written out (docs/play-along.md). Pure.
 *
 * It is a `FollowScore`, so what the view draws and what a follower listens for are the same
 * notes under the same ids. Everything is taken from the compiled performance — the synth's own
 * reading of the document — so the cursor, the sound and the ink cannot disagree about when.
 */
import { displayedMeasureNumbers } from '../model/measureNumbers.ts';
import { resolveEventPositions, tabPositionContext } from '../engine/tab/guitarPositions.ts';
import { ZERO, add, compare, createTempoMap, divide, subtract, type Rational } from '../audio/time.ts';
import { midiOf } from '../audio/pitch.ts';
import { beatGrid, documentMeter } from '../audio/practice.ts';
import { occurrencesOf } from '../audio/playbackPosition.ts';
import { performancePositionAt } from '../audio/scorePosition.ts';
import type { Performance } from '../audio/performanceTypes.ts';
import { documentTitle, type MnxNote, type MnxSequenceItem, type MnxStructure, type MnxTabTechnique } from '../model/mnx.ts';
import { chordSymbolDisplay } from '../model/harmony.ts';
import { containerContent, forEachNoteAddress, type NoteAddress } from '../model/noteWalk.ts';
import { restSpansOf } from '../model/restSpans.ts';
import { setupOf, type Setup } from './setup.ts';
import { wordsOf, type PlayWord } from './words.ts';
import { leftHand, type Grip, type Hand } from './hand.ts';
import { guessFingers, type LeftFinger, type RightFinger } from './fingering.ts';
import type { Beat, FollowBar, FollowNote, FollowScore } from '../follow/contract.ts';

export type { LeftFinger, RightFinger };
export interface PlayNote extends FollowNote {
  /** 1 is the highest-pitched string. */
  readonly string: number;
  /** What to print in the note: its fret, or × for a dead note. */
  readonly text: string;
  /** The fret held down: null for a dead note, 0 for an open string. */
  readonly fret: number | null;
  /** Which of the part's voices it belongs to, from 0. */
  readonly voice: number;
  /** The finger that holds it down and the one that plucks it, where either is known or could be guessed. */
  readonly left: LeftFinger | null;
  readonly right: RightFinger | null;
  /** Which of those the document does not write: a guess, for the eye only. */
  readonly guessed: { readonly left: boolean; readonly right: boolean };
  /** Slurred (hammered on or pulled off) from the note this many notes before it in `notes`; 0: struck. */
  readonly slurredFrom: number;
  /** Slid to, on its string, from the note this many notes before it; 0: not. */
  readonly slidFrom: number;
  /** That slide sounds without the string being plucked again. */
  readonly legato: boolean;
  /** Squeezed in before the note it leans on. */
  readonly grace: boolean;
  /** A grace note the synth has no note to steal time from, so it has no time of its own: how many places before its beat it stands, 1 the nearest. 0 for every note that sounds. */
  readonly early: number;
  /** In a rolled chord, how long after the chord's beat the synth sounds it. It is drawn with its chord, and `PlayRoll` says which way to go. */
  readonly rolled: Beat;
  readonly technique: Technique;
}
/** A chord whose notes are struck one after another, across the strings. */
export interface PlayRoll {
  readonly beat: Beat;
  /** The first and the last of its strings, 1 the highest-pitched. */
  readonly high: number;
  readonly low: number;
  /** The way the pitch goes: up from the lowest string, as the thumb strums. Null where the score does not say, and then the synth goes up. */
  readonly way: 'up' | 'down' | null;
  /** One quick stroke, not a spread. */
  readonly strum: boolean;
}
export interface Technique {
  /** How far the string is bent, in semitones, at fractions of the note's length; empty if it is not. */
  readonly bend: readonly { readonly at: number; readonly up: number }[];
  /** Slid into from nowhere, or off to nowhere: 1 upwards, -1 downwards, 0 neither. */
  readonly slideIn: -1 | 0 | 1;
  readonly slideOut: -1 | 0 | 1;
  readonly vibrato: boolean;
  readonly palmMute: boolean;
  readonly harmonic: NonNullable<MnxTabTechnique['harmonic']>['type'] | null;
}
export interface PlayRest {
  readonly beat: Beat;
  readonly duration: number;
}
/** A counted beat, whatever length the time signature gives it. */
export interface Pulse {
  readonly from: Beat;
  readonly to: Beat;
  /** Its number in the bar. */
  readonly count: number;
  /** How many equal parts the notes in it divide it into. */
  readonly divisions: number;
}
export interface PlayBar extends FollowBar {
  /** Its place in the performance; what the synth calls it. */
  readonly ordinal: number;
  readonly label: string;
  /** The number the score gives it, 0 for a pickup, and which time through where it is repeated. */
  readonly number: number;
  readonly pass: string | null;
  readonly section: string | null;
  /** The time signature, where it changes. */
  readonly meter: string | null;
  readonly chords: readonly { readonly beat: Beat; readonly text: string }[];
}
export interface Timeline extends FollowScore {
  readonly title: string;
  readonly partIndex: number;
  /** String numbers, top line first. */
  readonly strings: readonly number[];
  /** The tuning and the capo. */
  readonly setup: Setup;
  readonly notes: readonly PlayNote[];
  readonly bars: readonly PlayBar[];
  readonly pulses: readonly Pulse[];
  readonly rests: readonly PlayRest[];
  readonly rolls: readonly PlayRoll[];
  /** What is sung, each time through its own verse. */
  readonly words: readonly PlayWord[];
  readonly hand: Hand;
  /** The opening tempo as written, in quarter notes a minute. */
  readonly bpm: number;
}
export type TimelineResult = { ok: true; timeline: Timeline } | { ok: false; message: string };

const FOUR = 4;
const NOT_GUESSED = Object.freeze({ left: false, right: false });
const beats = (position: Rational): Beat => (Number(position.num) / Number(position.den)) * FOUR;
const DIVISIONS = [2, 3, 4, 6, 8, 12, 16] as const;
const ORDINALS = ['', '', '2nd', '3rd'];
const time = (pass: number) => `${ORDINALS[pass] ?? `${pass}th`} time`;

/** The fewest equal parts of a beat that every onset in it lands on. */
export function divisionsOf(fractions: readonly number[], compound: boolean): number {
  const usual = compound ? 3 : 2;
  const lands = (d: number) => fractions.every(f => Math.abs(f * d - Math.round(f * d)) < 0.02);
  return DIVISIONS.find(d => d >= usual && lands(d)) ?? usual;
}

/** The first part with strings to play it on, or -1. */
export function stringedPart(document: MnxStructure): number {
  return document.parts.findIndex(part => tabPositionContext(part) !== null);
}

const PLAIN: Technique = Object.freeze({ bend: [], slideIn: 0, slideOut: 0, vibrato: false, palmMute: false, harmonic: null });
function techniqueOf(note: MnxNote): Technique {
  const t = note._x?.mnxLab?.tab?.technique;
  if (!t) return PLAIN;
  const way = t.slide?.direction === 'down' ? -1 : 1;
  const points = (t.bend?.points ?? []).filter(p => Number.isFinite(p.alter) && p.position >= 0 && p.position <= 1);
  return {
    bend: points.some(p => p.alter) ? points.map(p => ({ at: p.position, up: p.alter })).sort((a, b) => a.at - b.at) : [],
    slideIn: t.slide?.type === 'slideIn' ? way : 0, slideOut: t.slide?.type === 'slideOut' ? way : 0,
    vibrato: !!t.vibrato, palmMute: !!t.palmMute, harmonic: t.harmonic?.type ?? null,
  };
}
/** How many events from the end of its grace group a note is; 0 if it is in none. */
function earlyOf({ sequence, eventIndex, containerIndex }: NoteAddress): number {
  let item: MnxSequenceItem | undefined = sequence.content[eventIndex];
  for (const slot of containerIndex === undefined ? [] : [containerIndex].flat()) {
    const inner: MnxSequenceItem[] | null | undefined = item && containerContent(item);
    if (!inner) return 0;
    if (item!.type === 'grace') return inner.length - slot;
    item = inner[slot];
  }
  return 0;
}
/** When the hand plays a note: a silent grace note has no time of its own, and still comes before its beat; a rolled chord is one shape, put down at once. */
const reached = (n: { beat: Beat; early: number; rolled: Beat }): Beat => n.beat - n.early / 16 - n.rolled;
/** The finger the document writes; it holds one hand's for each note. */
function writtenFinger(note: MnxNote): { left: LeftFinger | null; right: RightFinger | null } {
  const f = note._x?.mnxLab?.fingering;
  return {
    left: f?.hand === 'left' && /^[1-4T]$/.test(f.finger) ? (f.finger as LeftFinger) : null,
    right: f?.hand === 'right' && /^[pimac]$/.test(f.finger) ? (f.finger as RightFinger) : null,
  };
}

export function makeTimeline(document: MnxStructure, performance: Performance, partIndex = stringedPart(document)): TimelineResult {
  const part = document.parts[partIndex];
  const context = tabPositionContext(part);
  // No instrument is ever assumed: without strings there is no tab to draw.
  if (!part || !context) return { ok: false, message: 'This score does not say what strings it is played on, so there is no tab to follow.' };
  if (!performance.measures.length) return { ok: false, message: 'This score has no bars.' };

  // Where each written note sits on the strings.
  const placed = new Map<string, { note: MnxNote; string: number; text: string; fret: number | null; voice: number; early: number }>();
  const voices = new Map<string, number>(); // named voices, in order of appearance
  const targets = new Map<string, { key: string; by: 'slur' | 'slide'; legato: boolean }>(); // joined-to key ← joined-from key
  forEachNoteAddress(document, address => {
    if (address.partIndex !== partIndex) return;
    const at = resolveEventPositions(address.event.notes ?? [], context)[address.noteIndex];
    if (!at) return;
    const technique = address.note._x?.mnxLab?.tab?.technique;
    if (technique?.hammerPull) targets.set(technique.hammerPull.target, { key: address.key, by: 'slur', legato: true });
    else if (technique?.slide?.target) targets.set(technique.slide.target, { key: address.key, by: 'slide', legato: technique.slide.type === 'legato' });
    // A named voice keeps its number wherever its sequence stands in the bar.
    const name = address.sequence.voice;
    if (name !== undefined && !voices.has(name)) voices.set(name, voices.size);
    placed.set(address.key, { early: earlyOf(address), voice: name === undefined ? address.voiceIndex : voices.get(name)!, note: address.note, string: at.str, text: technique?.dead ? '×' : String(at.touch ?? at.fret), fret: technique?.dead ? null : at.fret });
  });

  const sounds = new Map(performance.voices.map(v => [v.id, v]));
  const written = new Map(performance.written.map(w => [w.id, w]));
  const measures = performance.measures;
  let meter = '';
  const numbers = displayedMeasureNumbers(document);
  const bars = measures.map((m, i): PlayBar => {
    let time: { count: number; unit: number } | undefined;
    for (let b = m.measureIndex; b >= 0 && !time; b--) time = document.global.measures[b]?.time ?? undefined;
    const now = time ? `${time.count}/${time.unit}` : meter, changed = now !== meter;
    meter = now;
    return { ...barOf(document, performance, numbers[m.measureIndex]!, m.ordinal, i), meter: changed ? now : null };
  });

  // Sounded notes, not written ones: a tied note is one note, struck once.
  type Draft = { -readonly [K in keyof PlayNote]: PlayNote[K] } & { key: string; ordinal: number };
  const notes: Draft[] = [];
  const used = new Map<string, number>();
  for (const s of performance.sounding) {
    if (sounds.get(s.voice)?.partIndex !== partIndex) continue;
    const w = written.get(s.writtenIds[0]!), at = w && placed.get(w.noteKey);
    if (!w || !at) continue;
    const again = used.get(w.id) ?? 0;
    used.set(w.id, again + 1);
    // A tie's later soundings are the same stroke: what it asks for is drawn once.
    const technique = again ? PLAIN : techniqueOf(at.note), grace = compare(w.metricDuration, ZERO) === 0;
    const [first] = technique.bend, started = first && first.at < 0.02 ? Math.round(first.up) : 0;
    notes.push({
      id: again ? `${w.id}#${again}` : w.id, key: w.noteKey, ordinal: w.ordinal,
      beat: beats(s.position), duration: beats(s.duration), midi: s.midi + started, ...(grace || at.fret === null ? { faint: true } : {}), string: at.string, text: at.text,
      ...writtenFinger(at.note), guessed: NOT_GUESSED, fret: at.fret, voice: at.voice, slidFrom: 0, legato: false, slurredFrom: 0, grace, early: 0, rolled: 0, technique,
    });
  }
  // A grace note with nothing before it to steal from (the first note, after a rest, each time a repeat comes round) is silent, and is still there to play.
  for (const w of performance.written) {
    const at = w.soundingIds.length || compare(w.metricDuration, ZERO) !== 0 ? undefined : placed.get(w.noteKey);
    const midi = at?.early ? midiOf(at.note.pitch) : undefined;
    if (!at || midi === undefined) continue;
    notes.push({
      id: w.id, key: w.noteKey, ordinal: w.ordinal, beat: beats(w.position), duration: 0, midi, faint: true, string: at.string, text: at.text,
      ...writtenFinger(at.note), guessed: NOT_GUESSED, fret: at.fret, voice: at.voice, slidFrom: 0, legato: false, slurredFrom: 0, grace: true, early: at.early, rolled: 0, technique: techniqueOf(at.note),
    });
  }
  notes.sort((a, b) => a.beat - b.beat || b.early - a.early || a.string - b.string);
  const rolls = rollsOf(document, performance, partIndex, notes);
  const byKey = new Map<string, number>();
  notes.forEach((n, i) => {
    const from = targets.get(n.key), index = from && byKey.get(from.key);
    if (from && index !== undefined && notes[index]!.string === n.string) {
      n[from.by === 'slur' ? 'slurredFrom' : 'slidFrom'] = i - index;
      n.legato = from.legato;
    }
    byKey.set(n.key, i);
  });

  const meterOf = documentMeter(performance, document);
  const grid = beatGrid(performance, meterOf);
  const end = beats(measures.reduce((e, m) => (compare(add(m.position, m.duration), e) > 0 ? add(m.position, m.duration) : e), ZERO));
  // A grace note is squeezed in before the beat it leans on, and a roll is spread after its own: neither says anything about how the beat divides.
  const onsets = notes.filter(n => !n.grace).map(reached).sort((a, b) => a - b);
  const pulses: Pulse[] = [];
  let o = 0;
  grid.forEach((g, i) => {
    const next = grid[i + 1], from = beats(g.position), to = next ? beats(next.position) : end;
    const { beat } = meterOf(g.ordinal), pulse = Math.max(1e-6, to - from), inside: number[] = [];
    while (o < onsets.length && onsets[o]! < to - 1e-6) {
      if (onsets[o]! >= from - 1e-6) inside.push((onsets[o]! - from) / pulse);
      o++;
    }
    const position = divide(g.metricOffset, beat);
    pulses.push({ from, to, count: Number(position.num / position.den) + 1, divisions: divisionsOf(inside, beat.num === 3n) });
  });

  const tempo = createTempoMap(performance.tempo).changes;
  const opening = tempo[0] ? Number(tempo[0].quarterBpm.num) / Number(tempo[0].quarterBpm.den) : 120;
  // One chord, one shape for the hand: a chord lasts until the next is named, and a bar starts one either way.
  const starts = new Map<Beat, boolean>();
  for (const b of bars) { if (!starts.has(b.from)) starts.set(b.from, false); for (const c of b.chords) starts.set(c.beat, true); }
  const grips = [...starts].sort((a, b) => a[0] - b[0]).map(([from, named], i, at): Grip => ({ from, named, to: at[i + 1]?.[0] ?? end }));
  const gripAt = (beat: Beat) => { let g = 0; while (g + 1 < grips.length && grips[g + 1]!.from <= beat + 1e-6) g++; return g; };
  const fingers = guessFingers(notes.map((n, i) => {
    const back = n.slurredFrom || n.slidFrom;
    return { beat: reached(n), duration: n.duration, string: n.string, fret: n.fret, grip: gripAt(n.beat), left: n.left, right: n.right,
      ...(back ? { from: { index: i - back, by: n.slurredFrom ? 'slur' as const : 'slide' as const } } : {}) };
  }), 60 / opening);
  const scales: { beat: Beat; scale: number }[] = [];
  for (const t of tempo) {
    const scale = Number(t.quarterBpm.num) / Number(t.quarterBpm.den) / opening;
    if (scale !== (scales.at(-1)?.scale ?? 1)) scales.push({ beat: beats(t.position), scale });
  }

  const played = notes.map(({ key: _key, ordinal: _ordinal, ...note }, i): PlayNote => {
    const { left, right } = fingers[i]!;
    return { ...note, left, right, guessed: { left: left !== note.left, right: right !== note.right } };
  });
  return {
    ok: true,
    timeline: {
      title: documentTitle(document) ?? 'Untitled', partIndex, strings: context.strings.map(s => s.string).sort((a, b) => a - b), setup: setupOf(context),
      notes: played, hand: leftHand(played.map(n => (n.early || n.rolled ? { ...n, beat: reached(n), duration: n.duration + n.rolled } : n)), grips),
      bars, pulses, rests: restsOf(document, performance, partIndex, notes), rolls, words: wordsOf(document, performance, partIndex), end, tempo: scales, bpm: opening,
    },
  };
}

function barOf(document: MnxStructure, performance: Performance, number: number, ordinal: number, index: number): Omit<PlayBar, 'meter'> {
  const m = performance.measures[index]!, global = document.global.measures[m.measureIndex];
  const from = beats(m.position), to = beats(add(m.position, m.duration));
  const pass = occurrencesOf(performance, m.measureIndex) > 1 && m.occurrence > 1 ? time(m.occurrence) : null;
  const chords = (global?._x?.mnxLab?.harmonies ?? []).flatMap(h => {
    const offset = { num: BigInt(h.location.fraction[0]), den: BigInt(h.location.fraction[1]) };
    const at = performancePositionAt(performance, { ordinal, metricOffset: offset }, 'after');
    return at.ok && beats(at.value) < to - 1e-6 ? [{ beat: beats(at.value), text: chordSymbolDisplay(h) }] : [];
  });
  return {
    ordinal, from, to,
    label: `Bar ${number}${pass ? `, ${pass}` : ''}`, number, pass,
    section: global?.section?.label ?? global?.rehearsal?.label ?? null,
    chords,
  };
}

/** Where nothing in the part sounds and a rest is written: one mark for however many voices rest there. */
/** The rolled chords, each time they come round; puts on each of their notes how long after the chord's beat it sounds. */
function rollsOf(document: MnxStructure, performance: Performance, partIndex: number, notes: { key: string; ordinal: number; beat: Beat; midi: number; string: number; rolled: Beat }[]): PlayRoll[] {
  const at = new Map(performance.written.map(w => [`${w.ordinal}/${w.noteKey}`, beats(w.position)]));
  const rolls: PlayRoll[] = [];
  for (const measure of performance.measures) for (const mark of document.parts[partIndex]!.measures?.[measure.measureIndex]?.arpeggios ?? []) {
    const beat = at.get(`${measure.ordinal}/${mark.span.start}`);
    // Every voice has its notes in it, as in the sound: those of its beat between its two ends.
    const chord = notes.filter(n => n.ordinal === measure.ordinal && at.get(`${n.ordinal}/${n.key}`) === beat);
    const ends = [mark.span.start, mark.span.end].map(key => chord.find(n => n.key === key)?.midi);
    if (ends[0] === undefined || ends[1] === undefined) continue;
    const [least, most] = [Math.min(ends[0], ends[1]), Math.max(ends[0], ends[1])], struck = chord.filter(n => n.midi >= least && n.midi <= most);
    const first = Math.min(...struck.map(n => n.beat)), strings = struck.map(n => n.string);
    for (const n of struck) n.rolled = n.beat - first;
    rolls.push({ beat: first, high: Math.min(...strings), low: Math.max(...strings), way: mark.direction === 'up' || mark.direction === 'down' ? mark.direction : null, strum: mark._x?.mnxLab?.strum === true });
  }
  return rolls.sort((a, b) => a.beat - b.beat);
}
function restsOf(document: MnxStructure, performance: Performance, partIndex: number, notes: readonly FollowNote[]): PlayRest[] {
  const byMeasure = new Map<number, { start: Rational; duration: Rational }[]>();
  for (const r of restSpansOf(document))
    if (r.partIndex === partIndex) byMeasure.set(r.measureIndex, [...(byMeasure.get(r.measureIndex) ?? []), r]);
  const rests = new Map<number, PlayRest>();
  for (const m of performance.measures)
    for (const r of byMeasure.get(m.measureIndex) ?? []) {
      if (compare(r.start, m.from) < 0 || compare(add(r.start, r.duration), m.until) > 0) continue;
      const at = performancePositionAt(performance, { ordinal: m.ordinal, metricOffset: r.start }, 'after');
      if (!at.ok) continue;
      const beat = beats(at.value), duration = beats(subtract(add(r.start, r.duration), r.start));
      if (!rests.has(beat) || rests.get(beat)!.duration < duration) rests.set(beat, { beat, duration });
    }
  const candidates = [...rests.values()].sort((a, b) => a.beat - b.beat);
  // Notes are in time order, so one that sounds into the rest started before the rest ends.
  let first = 0, ringing = 0;
  return candidates.filter(r => {
    while (first < notes.length && notes[first]!.beat < r.beat - 1e-6) {
      ringing = Math.max(ringing, notes[first]!.beat + notes[first]!.duration);
      first++;
    }
    const next = notes[first];
    return ringing <= r.beat + 1e-6 && !(next && next.beat < r.beat + r.duration - 1e-6);
  });
}
