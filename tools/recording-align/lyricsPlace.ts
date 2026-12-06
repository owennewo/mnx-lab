// Heard words → the lyric panel's text (docs/lyric-text.md): each word on the lyric slot nearest when
// it is sung, its later syllables on the slots that follow, written in sung order with `|` for every
// bar played and `×N` for bars nobody sings. Pure: the times come from the recording's sync, the slots
// from studio's own lyric walk (lyricSlotsByBarPlayed), so what it writes is what the panel would parse.
// First made for In the Bleak Midwinter (RUNS.md run 15), where the words came from Parakeet.

export interface HeardWord {
  /** Seconds in the recording where the word starts. */
  start: number;
  /** Its syllables, in order: one slot each. */
  syllables: readonly string[];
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
  words.forEach((word, index) => {
    const syllables = word.syllables.map(clean).filter(Boolean);
    let best = -1;
    for (let j = cursor; j < slots.length; j++) {
      const t = slots[j].time;
      if (t === null) continue;
      if (best < 0 || Math.abs(t - word.start) < Math.abs(slots[best].time! - word.start)) best = j;
      else if (t > word.start) break;
    }
    if (!syllables.length) return;
    if (best < 0 || best + syllables.length > slots.length) { unplaced.push(index); return; }
    syllables.forEach((text, k) => { sung[best + k] = { text, first: k === 0, last: k === syllables.length - 1 }; });
    placed.push({ word: index, slot: best, offset: slots[best].time! - word.start });
    cursor = best + syllables.length;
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
    const tokens = mine.map(s => s ? `${s.first ? '' : '-'}${s.text}${s.last ? '' : '-'}` : '_');
    while (tokens.at(-1) === '_') tokens.pop();
    parts.push(`${tokens.join(' ').replace(/- -/g, '-')} |`);
  }
  return { text: parts.join(' ') + '\n', placed, unplaced };
}
