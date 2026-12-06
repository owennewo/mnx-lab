// Heard words → the lyric panel's text (docs/lyric-text.md): each syllable on the lyric slot nearest when
// it is sung (never before the syllable ahead of it), written in sung order with `|` for every
// bar played and `×N` for bars nobody sings. Pure: the times come from the recording's sync, the slots
// from studio's own lyric walk (lyricSlotsByBarPlayed), so what it writes is what the panel would parse.
// First made for In the Bleak Midwinter (RUNS.md run 15), where the words came from Parakeet.

export interface HeardWord {
  /** Seconds in the recording where the word starts. */
  start: number;
  /** Its syllables, in order: one slot each. */
  syllables: readonly string[];
  /** When each syllable starts, when known (the recogniser's pieces of the word); without them, the
   *  later syllables go on the slots straight after the first. */
  starts?: readonly number[];
}
/** A lyric slot: the bar played it is in, and when the recording plays it (null: outside the sync). */
export interface LyricSlot { ordinal: number; time: number | null }
export interface PlacedWord { word: number; slot: number; offset: number }
export interface LyricPlacement {
  text: string;
  placed: PlacedWord[];
  /** Words that found no slot: past the end of the music, or before the first synced slot. */
  unplaced: number[];
}

/** Letters the text format reads as marks (docs/lyric-text.md); a syllable keeps none of them. */
const clean = (syllable: string) => syllable.replace(/[\s|_~×]/g, '').replace(/^-+|-+$/g, '');

export function placeWords(words: readonly HeardWord[], bars: readonly (readonly LyricSlot[])[]): LyricPlacement {
  const slots = bars.flat();
  const sung: (null | { text: string; first: boolean; last: boolean })[] = slots.map(() => null);
  const placed: PlacedWord[] = [], unplaced: number[] = [];
  let cursor = 0;
  /** The synced slot nearest a time, from `from` on (-1: none); the search stops once slots pass it. */
  const nearest = (from: number, time: number) => {
    let best = -1;
    for (let j = from; j < slots.length; j++) {
      const t = slots[j].time;
      if (t === null) continue;
      if (best < 0 || Math.abs(t - time) < Math.abs(slots[best].time! - time)) best = j;
      else if (t > time) break;
    }
    return best;
  };
  words.forEach((word, index) => {
    const kept = word.syllables.map((text, k) => ({ text: clean(text), start: word.starts?.[k] })).filter(s => s.text);
    if (!kept.length) return;
    const first = nearest(cursor, word.start);
    if (first < 0 || first + kept.length > slots.length) { unplaced.push(index); return; }
    const at = [first];
    // A syllable's time never takes it onto the next word's slot: that word is sung after it.
    const following = words.slice(index + 1).find(w => w.syllables.some(text => clean(text)));
    const theirs = following ? nearest(first + 1, following.start) : -1;
    for (let k = 1; k < kept.length; k++) {
      const next = at[k - 1] + 1, start = kept[k].start;
      // Never so late that the syllables after it run out of slots, nor past the next word's.
      const latest = Math.min(slots.length, theirs < 0 ? slots.length : theirs) - (kept.length - k);
      const found = start === undefined ? next : nearest(next, start);
      at.push(Math.min(Math.max(found, next), latest));
    }
    kept.forEach(({ text }, k) => { sung[at[k]] = { text, first: k === 0, last: k === kept.length - 1 }; });
    placed.push({ word: index, slot: first, offset: slots[first].time! - word.start });
    cursor = at[at.length - 1] + 1;
  });

  const parts: string[] = [];
  let silent = 0, at = 0;
  const lastSung = sung.reduce((last, s, j) => s ? j : last, -1);
  for (const bar of bars) {
    const from = at; at += bar.length;
    if (from > lastSung) break;
    const mine = sung.slice(from, at);
    if (!mine.some(Boolean)) { silent++; continue; }
    if (silent) { parts.push(`×${silent} |`); silent = 0; }
    // An unsung slot inside a word is a held syllable (`win- _ -ter`): the parser skips it the same way.
    const tokens = mine.map(s => s ? `${s.first ? '' : '-'}${s.text}${s.last ? '' : '-'}` : '_');
    // Trailing skips are dropped, except where the bar ends inside a word: they hold its syllable.
    const ending = mine.filter(Boolean).at(-1)!;
    if (ending.last) while (tokens.at(-1) === '_') tokens.pop();
    parts.push(`${tokens.join(' ').replace(/- -/g, '-')} |`);
  }
  return { text: parts.join(' ') + '\n', placed, unplaced };
}
