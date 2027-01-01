/**
 * What is sung, along the performance (docs/play-along.md): each time through a bar has the verse that
 * pass sings, the one the page lights (`PerformedEntry.verse`). Pure.
 */
import { verseRows } from '../model/lyricRows.ts';
import type { MnxStructure } from '../model/mnx.ts';
import { syntheticEventKey } from '../model/noteKeys.ts';
import { containerEventsWithPaths, noteKeyAt } from '../model/noteWalk.ts';
import { linearizePasses } from '../model/passes.ts';
import { restSpansOf } from '../model/restSpans.ts';
import { performancePositionAt } from '../audio/scorePosition.ts';
import { add, compare, type Rational } from '../audio/time.ts';
import type { Performance } from '../audio/performanceTypes.ts';
import type { Beat } from '../follow/contract.ts';

/** One syllable, from when its note sounds until it stops or the next is sung. */
export interface PlayWord {
  readonly from: Beat;
  readonly to: Beat;
  readonly text: string;
  /** The word goes on in the next syllable. */
  readonly continues: boolean;
}
type Lines = Readonly<Record<string, { readonly text: string; readonly type?: string }>>;
const beats = (position: Rational): Beat => (Number(position.num) / Number(position.den)) * 4;

/** The words of the part that is drawn, or of the first part that has any: a song's may be on the singer's. */
export function wordsOf(document: MnxStructure, performance: Performance, partIndex: number): PlayWord[] {
  const rows = verseRows(document);
  if (!rows.length) return [];
  for (const part of [partIndex, ...document.parts.keys()]) {
    const words = wordsIn(document, performance, part, rows);
    if (words.length) return words;
  }
  return [];
}

function wordsIn(document: MnxStructure, performance: Performance, partIndex: number, rows: readonly string[]): PlayWord[] {
  const sung = eventsWithWords(document, partIndex);
  if (!sung.size) return [];
  const verses = linearizePasses(document).entries.map(entry => rows[entry.verse - 1]);
  const written = new Map(performance.written.map(w => [w.id, w]));
  // A tied note is sung for as long as it sounds.
  const until = new Map<string, Rational>();
  for (const s of performance.sounding) for (const id of s.writtenIds) {
    const end = add(s.position, s.duration), before = until.get(id);
    if (!before || compare(end, before) > 0) until.set(id, end);
  }
  const rests = new Map(restSpansOf(document).filter(r => r.partIndex === partIndex).map(r => [r.key, r]));
  const words: { from: Beat; to: Beat; text: string; continues: boolean }[] = [];
  for (const m of performance.measures) for (const { key, lines } of sung.get(m.measureIndex) ?? []) {
    const verse = verses[m.ordinal], line = verse === undefined ? undefined : lines[verse], text = line?.text.trim();
    if (!text) continue;
    const id = `w${m.ordinal}:${key}`, w = written.get(id), rest = rests.get(key);
    let from: Rational, to: Rational;
    if (w) { from = w.position; to = until.get(id) ?? add(w.position, w.duration); }
    else {
      if (!rest || compare(rest.start, m.from) < 0 || compare(rest.start, m.until) >= 0) continue;
      const at = performancePositionAt(performance, { ordinal: m.ordinal, metricOffset: rest.start }, 'after');
      if (!at.ok) continue;
      from = at.value; to = add(at.value, rest.duration);
    }
    words.push({ from: beats(from), to: beats(to), text, continues: line!.type === 'start' || line!.type === 'middle' });
  }
  words.sort((a, b) => a.from - b.from);
  // Two voices may carry the same words: one syllable at a time.
  const one = words.filter((word, i) => i === 0 || word.from - words[i - 1]!.from > 1e-6);
  return one.map((word, i) => ({ ...word, to: Math.min(word.to, one[i + 1]?.from ?? Infinity) }));
}

/** The events of a part that carry words, by bar, under the key of their first note, or of the rest. */
function eventsWithWords(document: MnxStructure, partIndex: number): Map<number, { key: string; lines: Lines }[]> {
  const found = new Map<number, { key: string; lines: Lines }[]>();
  document.parts[partIndex]?.measures?.forEach((measure, measureIndex) => {
    const voices = new Map<number, number>(); // counted for each staff, as every key counts them
    for (const sequence of measure.sequences ?? []) {
      const staffIndex = sequence.staff ?? 1, voiceIndex = (voices.get(staffIndex) ?? -1) + 1;
      voices.set(staffIndex, voiceIndex);
      sequence.content?.forEach((item, eventIndex) => {
        for (const { event, containerIndex } of containerEventsWithPaths(item)) {
          const lines = event.lyrics?.lines, note = event.notes?.[0];
          if (!lines) continue;
          const key = note ? noteKeyAt(note, measureIndex, voiceIndex, eventIndex, 0, containerIndex, partIndex, staffIndex)
            : event.id ?? syntheticEventKey({ partIndex, measureIndex, staffIndex, voiceIndex, eventIndex, ...(containerIndex === undefined ? {} : { containerIndex }) });
          found.set(measureIndex, [...(found.get(measureIndex) ?? []), { key, lines }]);
        }
      });
    }
  });
  return found;
}
