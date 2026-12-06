// Heard words placed on a score's lyric slots by time (tools/recording-align/lyricsPlace.ts), and the
// text it writes read back by studio's own lyric parser.
import fs from 'node:fs';
import path from 'node:path';
import { expect, it } from 'vitest';
import { placeWords, type LyricSlot } from '../../tools/recording-align/lyricsPlace.ts';
import { lyricSlotsByBarPlayed, parseLyricText } from '../../src/edit/lyricText.ts';
import type { MnxStructure } from '../../src/model/mnx.ts';

/** Bars of four slots, a slot every half second from 10 s. */
const grid = (bars: number): LyricSlot[][] => Array.from({ length: bars }, (_, b) => Array.from({ length: 4 }, (_, k) => ({ ordinal: b, time: 10 + (b * 4 + k) * 0.5 })));

it('puts each word on the slot nearest when it is sung and its later syllables on the slots after', () => {
  const placed = placeWords([
    { start: 12.05, syllables: ['In'] },          // bar 2, slot 1 (12.0)
    { start: 12.95, syllables: ['mid', 'win', 'ter'] },   // bar 2, slot 3 (13.0), running into bar 3
    { start: 16.4, syllables: ['snow'] },          // bar 4, slot 2 (16.5)
  ], grid(5));
  expect(placed.text).toBe('×1 | In _ mid-win- | -ter | _ snow |\n');
  expect(placed.placed.map(p => p.slot)).toEqual([4, 6, 13]);
  expect(placed.unplaced).toEqual([]);
});

it('never places a word before the one sung ahead of it, and leaves what the music cannot hold', () => {
  const placed = placeWords([
    { start: 10.0, syllables: ['a'] },
    { start: 10.05, syllables: ['long'] },         // nearest slot taken: the next free one
    { start: 10.1, syllables: ['time'] },
    { start: 30, syllables: ['past', 'the', 'end'] },
  ], grid(1));
  expect(placed.text).toBe('a long time |\n');
  expect(placed.unplaced).toEqual([3]);
});

it('puts a later syllable where it is sung, holding the one before over the notes between', () => {
  // "win" at 13.0 s, "ter" a second later: the slot between held, at the end of bar 2.
  const placed = placeWords([{ start: 12.5, syllables: ['mid', 'win', 'ter'], starts: [12.5, 13.0, 14.0] }], grid(4));
  expect(placed.text).toBe('×1 | _ mid-win- _ | -ter |\n');
  // Without the syllables' own times they follow on.
  expect(placeWords([{ start: 12.5, syllables: ['mid', 'win', 'ter'] }], grid(4)).text).toBe('×1 | _ mid-win-ter |\n');
});

it('never runs a word\'s syllables past the end of the music, nor onto the next word', () => {
  const placed = placeWords([
    { start: 10, syllables: ['a', 'go'], starts: [10, 99] },   // a time far too late: "go" stays before "snow"
    { start: 11, syllables: ['snow'] },
  ], grid(1));
  expect(placed.unplaced).toEqual([]);
  expect(placed.text).toBe('a-go snow |\n');
  expect(placeWords([{ start: 10, syllables: ['a', 'go'], starts: [10, 99] }], grid(1)).text).toBe('a- _ _ -go |\n');
});

it('keeps the text format\'s marks out of a syllable', () => {
  expect(placeWords([{ start: 10, syllables: ['you|r', 'way_'] }], grid(1)).text).toBe('your-way |\n');
});

it('writes text that studio\'s parser places without a problem, on a real score\'s slots', () => {
  const doc: MnxStructure = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, '../../converters/fixtures/Sun-did-glide.mnx.json'), 'utf8'));
  // A slot every quarter second of score time, as a steady recording would play it.
  let t = 0;
  const bars = lyricSlotsByBarPlayed(doc, 0).map((onsets, ordinal) => {
    const at = t; t += 2;
    return onsets.map(onset => ({ ordinal, time: at + 2 * Number(onset.num) / Number(onset.den) }));
  });
  const sung = bars.flat().filter((_, i) => i % 3 === 1).slice(0, 12);
  const placed = placeWords(sung.map((slot, i) => ({ start: slot.time!, syllables: i % 4 === 0 ? ['sun', 'did'] : ['glide'] })), bars);
  expect(placed.unplaced).toEqual([]);
  const parsed = parseLyricText(doc, 0, placed.text);
  expect(parsed.diagnostics).toEqual([]);
  expect(parsed.lines[0]!.syllables.size).toBe(15);
});

it('writes held syllables the parser puts on the slots they were placed on, across a bar line', () => {
  const doc: MnxStructure = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, '../../converters/fixtures/Sun-did-glide.mnx.json'), 'utf8'));
  const bars = lyricSlotsByBarPlayed(doc, 0).slice(0, 4).map((onsets, ordinal) => onsets.map(onset => ({ ordinal, time: ordinal * 2 + 2 * Number(onset.num) / Number(onset.den) })));
  const slots = bars.flat();
  // A word whose last syllable is sung three slots after its second, over a bar line.
  const placed = placeWords([{ start: slots[1]!.time!, syllables: ['mid', 'win', 'ter'], starts: [slots[1]!.time!, slots[2]!.time!, slots[5]!.time!] }], bars);
  const parsed = parseLyricText(doc, 0, placed.text);
  expect(parsed.diagnostics).toEqual([]);
  expect([...parsed.lines[0]!.syllables.keys()].map(Number)).toEqual([1, 2, 5]);
});
