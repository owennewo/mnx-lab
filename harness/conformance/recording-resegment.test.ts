// Part of a stored sync redrawn by hand (tools/recording-align/resegment.ts): In the Bleak Midwinter's
// bar 26 split at its heard beats, and its last chord moved to bar 27's beat 2 (RUNS.md run 17).
import { expect, it } from 'vitest';
import { segmentsFromBarStarts, staleSegmentBars, syncpointsFromSegments } from '../../src/model/syncSegments.ts';
import { chordOnsets, describeSegments, parsePieces, parseSpan, pieceName, pitchName, resegment } from '../../tools/recording-align/resegment.ts';

// Four bars of 4/4 played 1 2 1 3 (bar 1 twice), two seconds a bar from 10 s.
const written = [1, 2, 1, 3], barBeats = [4, 4, 4, 4];
const stored = () => segmentsFromBarStarts([10, 12, 14, 16, 18], barBeats.map(() => 1), ['Bar 1', 'Bar 2', 'Bar 1 (pass 2)', 'Bar 3'])!;

it('splits a bar at its heard beats, naming each by its place, a repeated bar by its pass', () => {
  const r = resegment(stored(), barBeats, written, 2, 2, [{ beats: 1, start: 14 }, { beats: 1, start: 14.5 }, { beats: 2, start: 15.1 }]);
  if (!r.ok) throw new Error(r.message);
  expect(r.names).toEqual(['Beat 1 of bar 1 (pass 2)', 'Beat 2 of bar 1 (pass 2)', 'Beats 3-4 of bar 1 (pass 2)']);
  expect(r.value.cuts).toEqual([10, 12, 14, 14.5, 15.1, 16, 18]);
  expect(syncpointsFromSegments(r.value, barBeats)).not.toBeNull();
  expect(describeSegments(r.value, barBeats, written).map(row => [row.played, row.bar, row.beat])).toEqual([[1, 1, 1], [2, 2, 1], [3, 1, 1], [3, 1, 2], [3, 1, 3], [4, 3, 1]]);
});

it('moves where a bar starts across a held beat, and merges beats back into the bar they make', () => {
  const split = resegment(stored(), barBeats, written, 2, 3, [{ beats: 4, start: 14 }, { beats: 1, start: 16.6 }, { beats: 3, start: 17.1 }]);
  if (!split.ok) throw new Error(split.message);
  expect(split.names).toEqual(['Bar 1 (pass 2)', 'Beat 1 of bar 3', 'Beats 2-4 of bar 3']);
  const merged = resegment(split.value, barBeats, written, 3, 4, [{ beats: 4, start: 16.6 }]);
  if (!merged.ok) throw new Error(merged.message);
  expect(merged.value.segments.map(s => s.name)).toEqual(['Bar 1', 'Bar 2', 'Bar 1 (pass 2)', 'Bar 3']);
  // Every name a bar's again: studio's stale-sync check, which pairs by name, works once more.
  expect(staleSegmentBars(merged.value, barBeats)).toEqual([]);
});

it('refuses what would change a bar\'s length, or put the beats out of order or outside the span', () => {
  const doc = stored();
  const message = (r: ReturnType<typeof resegment>) => r.ok ? 'ok' : r.message;
  expect(message(resegment(doc, barBeats, written, 1, 1, [{ beats: 3, start: 12 }]))).toMatch(/hold 3 beats; segments 1-1 hold 4/);
  expect(message(resegment(doc, barBeats, written, 1, 1, [{ beats: 2, start: 13 }, { beats: 2, start: 12.5 }]))).toMatch(/in order/);
  expect(message(resegment(doc, barBeats, written, 1, 1, [{ beats: 2, start: 12 }, { beats: 2, start: 14.2 }]))).toMatch(/before the span's end at 14.00/);
  expect(message(resegment(doc, barBeats, written, 1, 1, [{ beats: 4, start: 9 }]))).toMatch(/after 10.00/);
  expect(message(resegment(doc, barBeats, written, 3, 4, [{ beats: 4, start: 16 }]))).toMatch(/there are 4/);
});

it('names a piece across a bar line by both ends, and reads the command\'s arguments', () => {
  expect(pieceName(7, 2, barBeats, written)).toBe('Bar 2 beat 4 to bar 1 (pass 2) beat 1');
  expect(parseSpan('62-64')).toEqual([62, 64]);
  expect(parseSpan('7')).toEqual([7, 7]);
  expect(parseSpan('7-')).toBeNull();
  expect(parsePieces('1@117.56,1@118.32,3@119.08')).toEqual([{ beats: 1, start: 117.56 }, { beats: 1, start: 118.32 }, { beats: 3, start: 119.08 }]);
  expect(parsePieces('1@x')).toBeNull();
});

it('lists the heard chords in a window, notes starting together as one, for reading a piece\'s start', () => {
  // Bar 26's beat 4 and the chord after it, from the capo 1 take: a strum's notes land a few ms apart.
  const heard = [{ start: 117.56, pitch: 46 }, { start: 117.58, pitch: 58 }, { start: 117.6, pitch: 62 }, { start: 117.26, pitch: 39 },
    { start: 119.08, pitch: 51 }, { start: 119.1, pitch: 39 }, { start: 119.11, pitch: 51 }, { start: 125, pitch: 40 }];
  const chords = chordOnsets(heard, 117.3, 121);
  expect(chords).toEqual([{ start: 117.56, pitches: [46, 58, 62] }, { start: 119.08, pitches: [39, 51] }]);
  expect(chords[0]!.pitches.map(pitchName)).toEqual(['A#2', 'A#3', 'D4']);
});
