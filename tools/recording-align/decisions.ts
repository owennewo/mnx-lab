// What the recording-align commands decide before they write, as pure functions: align.ts talks to
// the library and the files; whether a write may go ahead is here, where a test can reach it.

/** Written bars whose contents do not fill their time signature (placeholder rests, a pickup a note over). */
export function misfitBars(written: Record<string, { duration: number; signature: number | null }>): string[] {
  return Object.entries(written).filter(([, w]) => w.signature !== null && Math.abs(w.duration - w.signature) > 1e-9).map(([bar]) => bar);
}

/** How far a stored sync reaches: the last performed bar line it places (the end of its last bar). */
export function syncReach(syncpoints: string | null | undefined): number {
  if (!syncpoints) return 0;
  const points = JSON.parse(syncpoints) as number[][];
  return points.length ? Math.max(...points.map(p => p[0]!)) : 0;
}

export interface SyncWrite {
  /** Bars that misfit their time signature: the sync would count the wrong beats, and go stale when they are put right (run 9). */
  misfits: readonly string[];
  /** Whether the player would play this sync with the recording (verifySync). */
  verified: boolean;
  /** Performed bars this sync reaches. */
  bars: number;
  /** The recording's sync as it stands: its stored tuples, or nothing. */
  stored: string | null | undefined;
  /** The score was saved since this run fetched it, so all of this was checked against other bars. */
  scoreMoved: boolean;
  allow: { misfit?: boolean; unverified?: boolean; replace?: boolean; shorter?: boolean };
}
/** Why a sync may not be written, or null. The first reason given is the one to fix first. */
export function syncRefusal(w: SyncWrite): string | null {
  if (w.scoreMoved) return 'the score was saved since this run fetched it, so this sync was checked against other bars: fetch, score and structure again';
  if (w.misfits.length && !w.allow.misfit) return `${w.misfits.length === 1 ? `bar ${w.misfits[0]} holds` : `bars ${w.misfits.join(' ')} hold`} more or less than ${w.misfits.length === 1 ? 'its' : 'their'} time signature, so the sync's beats would be wrong: fix ${w.misfits.length === 1 ? 'it' : 'them'} first, or --misfit when that is meant`;
  if (!w.verified && !w.allow.unverified) return 'the player would not play this sync with the recording (above): read the report, or --unverified when that is meant';
  if (w.stored && !w.allow.replace) return 'the recording already has a sync; pass --replace only when the owner has said to replace it';
  const reach = syncReach(w.stored);
  if (w.bars < reach && !w.allow.shorter) return `this sync reaches the end of performed bar ${w.bars}, the one it would replace bar ${reach}: read the report (a search that stopped early?); --shorter only when that is meant`;
  return null;
}

/** `1,2,5-8` → [1, 2, 5, 6, 7, 8]; null if it is not that. */
export function parseBars(text: string | undefined): number[] | null {
  if (!text) return null;
  const bars = new Set<number>();
  for (const piece of text.split(',')) {
    const m = /^(\d+)(?:-(\d+))?$/.exec(piece.trim());
    if (!m) return null;
    const from = Number(m[1]), to = Number(m[2] ?? m[1]);
    if (from < 1 || to < from) return null;
    for (let bar = from; bar <= to; bar++) bars.add(bar);
  }
  return [...bars].sort((a, b) => a - b);
}

/**
 * The attacks the bar search can hear: every sounding event but those whose notes are all dead.
 * A dead note is a strum's click with no pitch, so no transcriber hears its written one, and
 * counted it made every dead-strum bar a "weak bar" (run 14: five of five mid-piece weak bars).
 * Palm mutes stay: damped too, but their pitch is heard.
 */
export function audibleSounding<S extends { writtenIds: readonly string[] }>(
  sounding: readonly S[], written: readonly { id: string; noteKey: string }[], deadNoteIds: ReadonlySet<string>): S[] {
  const keyOf = new Map(written.map(w => [w.id, w.noteKey]));
  return sounding.filter(s => !s.writtenIds.length || !s.writtenIds.every(id => deadNoteIds.has(keyOf.get(id) ?? '')));
}

/** The ids of a document's dead notes (`_x.mnxLab.tab.technique.dead`). */
export function deadNoteIds(document: unknown): Set<string> {
  const ids = new Set<string>();
  JSON.stringify(document, (_, v) => {
    if (v && typeof v === 'object' && typeof v.id === 'string' && v._x?.mnxLab?.tab?.technique?.dead) ids.add(v.id);
    return v;
  });
  return ids;
}

export interface LibraryPiece { id: string; title: string | null; artist: string | null; revision?: number; updated_at?: string }
/**
 * The pieces a query names: every word of it in the title or the artist, case and accents aside
 * ("gently weeps", "beatles while"). The library's list has no text search of its own (it filters
 * by tag), so `pieces` reads it all and asks this; an empty query names every piece.
 */
export function piecesMatching<P extends LibraryPiece>(pieces: readonly P[], query: string): P[] {
  const fold = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
  const words = fold(query).split(/\s+/).filter(Boolean);
  return pieces.filter(p => { const text = fold(`${p.title ?? ''} ${p.artist ?? ''}`); return words.every(w => text.includes(w)); });
}
