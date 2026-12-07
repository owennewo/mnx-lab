// Part of a stored sync redrawn by hand: a run of its segments replaced by pieces the owner or a
// listener places, each so many beats from a heard time, the same beats in all. For what the bar
// search cannot say — a bar he slows through, split at its heard beats; a held chord that moves
// where the next bar starts (In the Bleak Midwinter, bars 26–27, RUNS.md run 17). Pure: the
// command (`align.ts segments`, `align.ts resegment`) reads and writes the library.
import { decodeSyncSegments, type SyncSegment, type SyncSegments } from '../../src/model/syncSegments.ts';

/** A replacement segment: its beats, and the media second it starts at. */
export interface Piece { beats: number; start: number }
export interface SegmentRow {
  index: number; name: string; beats: number | null; start: number; end: number | null;
  /** Where it starts in the performance: bar played (1-based), the written bar, and its beat (1-based). */
  played: number; bar: number; beat: number;
}
export type Resegmented = { ok: true; value: SyncSegments; names: string[] } | { ok: false; message: string };

/** A performed beat (counted from the sync's start) as bar played, written bar and beat in it. */
function placeOf(beat: number, barBeats: readonly number[], writtenBars: readonly number[]) {
  let ordinal = 0, at = beat;
  while (ordinal < barBeats.length - 1 && at >= barBeats[ordinal] - 1e-9) { at -= barBeats[ordinal]; ordinal++; }
  return { ordinal, bar: writtenBars[ordinal], beat: at };
}

/** The stored segments as rows to choose from. */
export function describeSegments(doc: SyncSegments, barBeats: readonly number[], writtenBars: readonly number[]): SegmentRow[] {
  let beat = 0;
  return doc.segments.map((segment, index) => {
    const place = placeOf(beat, barBeats, writtenBars);
    beat += segment.beats ?? 0;
    return { index, name: segment.name, beats: segment.beats, start: doc.cuts[index], end: doc.cuts[index + 1] ?? null,
      played: place.ordinal + 1, bar: place.bar, beat: Math.round(place.beat * 1000) / 1000 + 1 };
  });
}

/** A name for beats [from, from + beats) of the performance: "Bar 26", "Beat 4 of bar 26",
 *  "Beats 2-4 of bar 27", "Bar 26 beat 4 to bar 27 beat 1"; a bar played again says its pass. */
export function pieceName(from: number, beats: number, barBeats: readonly number[], writtenBars: readonly number[]): string {
  const pass = (ordinal: number) => writtenBars.slice(0, ordinal + 1).filter(b => b === writtenBars[ordinal]).length;
  const label = (ordinal: number) => `bar ${writtenBars[ordinal]}${pass(ordinal) > 1 ? ` (pass ${pass(ordinal)})` : ''}`;
  const a = placeOf(from, barBeats, writtenBars), z = placeOf(from + beats - 1, barBeats, writtenBars);
  const whole = a.beat < 1e-9 && a.ordinal === z.ordinal && Math.abs(beats - barBeats[a.ordinal]) < 1e-9;
  if (whole) { const l = label(a.ordinal); return l[0].toUpperCase() + l.slice(1); }
  const n = (b: number) => Math.round(b * 1000) / 1000 + 1;
  if (a.ordinal === z.ordinal) return beats === 1 ? `Beat ${n(a.beat)} of ${label(a.ordinal)}` : `Beats ${n(a.beat)}-${n(z.beat)} of ${label(a.ordinal)}`;
  const l = label(a.ordinal);
  return `${l[0].toUpperCase() + l.slice(1)} beat ${n(a.beat)} to ${label(z.ordinal)} beat ${n(z.beat)}`;
}

/** Segments `from`–`to` (inclusive) replaced by `pieces`. The span's end stays where it is; the pieces'
 *  beats must add up to the span's, so every bar keeps its length; their starts run in order inside it. */
export function resegment(doc: SyncSegments, barBeats: readonly number[], writtenBars: readonly number[], from: number, to: number, pieces: readonly Piece[]): Resegmented {
  const bad = (message: string): Resegmented => ({ ok: false, message });
  if (!(Number.isSafeInteger(from) && Number.isSafeInteger(to) && 0 <= from && from <= to && to < doc.segments.length)) return bad(`segments ${from}-${to}: there are ${doc.segments.length} (0-${doc.segments.length - 1})`);
  const span = doc.segments.slice(from, to + 1);
  if (span.some(s => s.beats === null)) return bad('the open segment at the end has no beats to share out: close the sync first');
  if (!pieces.length || pieces.some(p => !Number.isSafeInteger(p.beats) || p.beats < 1 || !Number.isFinite(p.start))) return bad('each piece is a whole number of beats, at least 1, at a time in seconds: 1@117.56');
  const had = span.reduce((sum, s) => sum + s.beats!, 0), has = pieces.reduce((sum, p) => sum + p.beats, 0);
  if (had !== has) return bad(`the pieces hold ${has} beats; segments ${from}-${to} hold ${had}: a bar's length cannot change here`);
  const before = from > 0 ? doc.cuts[from - 1] : -Infinity, end = doc.cuts[to + 1];
  const starts = pieces.map(p => p.start);
  if (!(starts[0] > before && starts.every((t, i) => i === 0 || t > starts[i - 1]) && starts.at(-1)! < end))
    return bad(`the pieces' starts must run in order, after ${before === -Infinity ? 'nothing' : before.toFixed(2)} and before the span's end at ${end.toFixed(2)}`);
  let beat = doc.segments.slice(0, from).reduce((sum, s) => sum + (s.beats ?? 0), 0);
  const replaced: SyncSegment[] = pieces.map(p => { const name = pieceName(beat, p.beats, barBeats, writtenBars); beat += p.beats; return { name, beats: p.beats, bpm: null }; });
  const decoded = decodeSyncSegments({ ...doc, cuts: [...doc.cuts.slice(0, from), ...starts, ...doc.cuts.slice(to + 1)], segments: [...doc.segments.slice(0, from), ...replaced, ...doc.segments.slice(to + 1)] });
  return decoded.ok ? { ok: true, value: decoded.value, names: replaced.map(s => s.name) } : bad(decoded.message);
}

/** `58-59` or `58`. */
export function parseSpan(text: string | undefined): [number, number] | null {
  const m = /^(\d+)(?:-(\d+))?$/.exec(text ?? '');
  return m ? [Number(m[1]), Number(m[2] ?? m[1])] : null;
}
/** `1@117.56,1@118.32,3@119.08`. */
export function parsePieces(text: string | undefined): Piece[] | null {
  const parts = (text ?? '').split(',').map(p => /^(\d+)@(\d+(?:\.\d+)?)$/.exec(p.trim()));
  return parts.length && parts.every(Boolean) ? parts.map(m => ({ beats: Number(m![1]), start: Number(m![2]) })) : null;
}

/** Heard notes starting together (within `together` seconds of the first), in a window: the onsets a
 *  piece's start is read from. Pitches as given (heardNotes: the score's pitch), lowest first. */
export function chordOnsets(heard: readonly { start: number; pitch: number }[], from: number, to: number, together = 0.06): { start: number; pitches: number[] }[] {
  const chords: { start: number; pitches: number[] }[] = [];
  for (const note of [...heard].filter(h => h.start >= from && h.start <= to).sort((a, b) => a.start - b.start)) {
    const last = chords.at(-1);
    if (last && note.start - last.start <= together) { if (!last.pitches.includes(note.pitch)) last.pitches.push(note.pitch); }
    else chords.push({ start: note.start, pitches: [note.pitch] });
  }
  for (const chord of chords) chord.pitches.sort((a, b) => a - b);
  return chords;
}
const NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
export const pitchName = (midi: number) => `${NAMES[((midi % 12) + 12) % 12]}${Math.floor(midi / 12) - 1}`;
