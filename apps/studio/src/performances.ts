// What is played in a take, on its way to the library (docs/play-along.md).
import type { PlayedPerformance } from '../../../src/elements/followSession.ts';
import type { LibraryClient } from '../../../src/storage/libraryClient.ts';
import { PerformanceOutbox, indexedDbPerformances } from '../../../src/storage/performanceOutbox.ts';
import { BUILD } from './build.ts';

const store = indexedDbPerformances();
/** What a performance's file says of where it was played. `edited`: with changes the version does not have. */
export function whereabouts(piece: string, title: string, rendition: string | null, edited: boolean): PlayedPerformance['where'] {
  return { build: BUILD, piece, title, rendition, edited };
}
/** Save one, under the piece it was played on, wherever the page has got to since. */
export async function keepPerformance(client: LibraryClient, { id, file, seconds, playedAt, where }: PlayedPerformance): Promise<'saved' | 'waiting' | 'lost'> {
  const { piece, rendition } = where as { piece: string; rendition: string | null };
  try { return await new PerformanceOutbox(client, store).keep({ id, pieceId: piece, renditionId: rendition, playedAt, seconds, file }); }
  catch { return 'lost'; }
}
/** Take one out again, wherever it has got to. */
export function discardPerformance(client: LibraryClient, id: string) { return new PerformanceOutbox(client, store).discard(id); }
export function sendWaitingPerformances(client: LibraryClient) { return new PerformanceOutbox(client, store).sendWaiting(); }
