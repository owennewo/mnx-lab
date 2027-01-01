/**
 * Performances on their way to the library (docs/play-along.md). Each is put in this browser first and taken out once
 * the library has it, so a lost connection or a closed page costs nothing: it goes the next time studio opens.
 */
import { LibraryRequestError, type LibraryClient } from './libraryClient.ts';
import { indexedDbTable } from './recoveryStore.ts';

export interface WaitingPerformance { readonly id: string; readonly pieceId: string; readonly renditionId: string | null; readonly playedAt: string; readonly seconds: number; readonly file: Blob }
export interface PerformanceStore {
  all(): Promise<WaitingPerformance[]>;
  put(performance: WaitingPerformance): Promise<void>;
  remove(id: string): Promise<void>;
}
export function indexedDbPerformances(name = 'mnx-studio.performances'): PerformanceStore {
  const run = indexedDbTable(name, 'waiting', 'id');
  return {
    all: () => run<WaitingPerformance[]>('readonly', store => store.getAll()),
    put: async performance => { await run('readwrite', store => store.put(performance)); },
    remove: async id => { await run('readwrite', store => store.delete(id)); },
  };
}
/** The library would not keep it any longer than this either (worker/library/performances.ts). */
const KEPT = 30 * 86400000;

export class PerformanceOutbox {
  private readonly client: Pick<LibraryClient, 'addPerformance' | 'deletePerformance'>;
  private readonly store: PerformanceStore;
  constructor(client: Pick<LibraryClient, 'addPerformance' | 'deletePerformance'>, store: PerformanceStore) { this.client = client; this.store = store; }

  /** `saved`: the library has it. `waiting`: this browser does, and it will be sent later. */
  async keep(performance: WaitingPerformance): Promise<'saved' | 'waiting'> {
    // A browser that stores nothing can still send it.
    const held = await this.store.put(performance).then(() => true, () => false);
    try { await this.send(performance); return 'saved'; }
    catch (error) { if (!held) throw error; return 'waiting'; }
  }
  private async send({ id, pieceId, renditionId, playedAt, seconds, file }: WaitingPerformance) {
    await this.client.addPerformance(pieceId, id, file, { played_at: playedAt, duration_s: seconds, rendition_id: renditionId });
    await this.store.remove(id).catch(() => {});
  }
  /** It is not wanted after all, wherever it has got to. */
  async discard(id: string): Promise<void> {
    await this.store.remove(id).catch(() => {});
    try { await this.client.deletePerformance(id); }
    catch (error) { if (!(error instanceof LibraryRequestError && error.status === 404)) throw error; }
  }
  /** Whatever did not get there before. One the library refuses is tried again until it is too old to keep. */
  async sendWaiting(now = Date.now()): Promise<void> {
    for (const performance of await this.store.all().catch(() => [])) {
      if (Date.parse(performance.playedAt) < now - KEPT) { await this.store.remove(performance.id).catch(() => {}); continue; }
      try { await this.send(performance); }
      catch (error) { if (error instanceof LibraryRequestError && (error.status === 0 || error.status === 401)) return; }
    }
  }
}
