import type { D1Database, R2Bucket } from '@cloudflare/workers-types';
import { audioRange } from './audioRange.ts';
import { LibraryError } from './types.ts';
import { MAX_AUDIO_BYTES } from '../../src/model/recordingAttachment.ts';

/** Days a performance is kept, unless it is pinned. */
export const PERFORMANCE_DAYS = 30;
export interface Performance { id: string; owner: string; piece_id: string; rendition_id: string | null; r2_key: string; sha256: string; bytes: number; duration_s: number; played_at: string; expires_at: string | null; created_at: string }
export interface NewPerformance { sha256: string; bytes: number; duration_s: number; played_at: string; rendition_id: string | null }
function invalid(message: string): never { throw new LibraryError('invalid', message); }
const after = (from: number) => new Date(from + PERFORMANCE_DAYS * 86400000).toISOString();
const SHOWN = 'f.id,f.piece_id,f.rendition_id,f.bytes,f.duration_s,f.played_at,f.expires_at', LIVE = '(f.expires_at IS NULL OR f.expires_at>?)';

/** What was played with the microphone: each a file of its own, never shared, so deleting one deletes its bytes. */
export class Performances {
  constructor(private db: D1Database, private bucket: R2Bucket) {}
  private sql(text: string, ...values: unknown[]) { return this.db.prepare(text).bind(...values); }
  /** One of the owner's that has not expired, on a piece that is not deleted. */
  private async one(owner: string, id: string): Promise<Performance> {
    const row = await this.sql(`SELECT f.* FROM performances f JOIN pieces p ON p.id=f.piece_id WHERE f.owner=? AND f.id=? AND p.deleted_at IS NULL AND ${LIVE}`, owner, id, new Date().toISOString()).first<Performance>();
    if (!row) throw new LibraryError('not_found', 'Performance not found.');
    return row;
  }
  private async erase(row: Pick<Performance, 'id' | 'r2_key'>) {
    // The file first: if this stops half way the row is still there to try again from.
    await this.bucket.delete(row.r2_key);
    await this.sql('DELETE FROM performances WHERE id=?', row.id).run();
  }
  /** Nothing runs on a clock here, so what has expired goes when the owner next lists or saves one. It is out of reach already. */
  private async sweep(owner: string) {
    const { results } = await this.sql('SELECT id,r2_key FROM performances WHERE owner=? AND expires_at<=? LIMIT 20', owner, new Date().toISOString()).all<Performance>();
    for (const row of results) await this.erase(row);
  }
  async list(owner: string, piece: string) {
    await this.sweep(owner);
    return (await this.sql(`SELECT ${SHOWN} FROM performances f JOIN pieces p ON p.id=f.piece_id WHERE f.owner=? AND f.piece_id=? AND p.deleted_at IS NULL AND ${LIVE} ORDER BY f.played_at DESC LIMIT 500`,
      owner, piece, new Date().toISOString()).all<Performance>()).results;
  }
  /** Across pieces, latest first, with each piece's title: for the operator. */
  async latest(owner: string) {
    return (await this.sql(`SELECT ${SHOWN},(SELECT t.value FROM tags t WHERE t.piece_id=f.piece_id AND t.owner=f.owner AND t.dimension='title' LIMIT 1) AS title
      FROM performances f WHERE f.owner=? AND ${LIVE} ORDER BY f.played_at DESC LIMIT 200`, owner, new Date().toISOString()).all<Performance & { title: string | null }>()).results;
  }
  /** Safe to send again: the same id and sound is the same performance. */
  async add(owner: string, piece: string, id: string, made: NewPerformance, body: ReadableStream | null) {
    if (!/^[0-9a-f-]{36}$/.test(id)) invalid('Expected a performance id.');
    if (!/^[0-9a-f]{64}$/.test(made.sha256) || !Number.isSafeInteger(made.bytes) || made.bytes < 1 || made.bytes > MAX_AUDIO_BYTES) invalid('A performance is 1 byte to 64 MiB, with a SHA-256 checksum.');
    if (!Number.isFinite(made.duration_s) || made.duration_s <= 0 || made.duration_s > 86400) invalid('Expected how long it is, in seconds.');
    const played = Date.parse(made.played_at);
    if (!Number.isFinite(played) || played > Date.now() + 86400000) invalid('Expected when it was played.');
    if (played <= Date.now() - PERFORMANCE_DAYS * 86400000) invalid('It was played too long ago to keep.');
    if (!await this.sql('SELECT 1 FROM pieces WHERE id=? AND owner=? AND deleted_at IS NULL', piece, owner).first()) throw new LibraryError('not_found', 'Piece not found.');
    const old = await this.sql('SELECT owner,piece_id,sha256 FROM performances WHERE id=?', id).first<Performance>();
    if (old) {
      await body?.cancel();
      if (old.owner !== owner || old.piece_id !== piece || old.sha256 !== made.sha256) throw new LibraryError('conflict', 'That performance id is taken.');
      return;
    }
    if (!body) invalid('Expected the sound.');
    await this.sweep(owner);
    const key = `performances/${owner}/${id}`;
    let stored;
    try { stored = await this.bucket.put(key, body as unknown as Parameters<R2Bucket['put']>[1], { sha256: made.sha256 }); }
    catch { throw new LibraryError('blob', 'The performance did not arrive whole. Send it again.'); }
    if (!stored || stored.size !== made.bytes) throw new LibraryError('blob', 'The performance did not arrive whole. Send it again.');
    await this.sql(`INSERT INTO performances (id,owner,piece_id,rendition_id,r2_key,sha256,bytes,duration_s,played_at,expires_at,created_at)
      VALUES (?,?,?,(SELECT id FROM renditions WHERE id=? AND piece_id=?),?,?,?,?,?,?,?) ON CONFLICT (id) DO NOTHING`,
      id, owner, piece, made.rendition_id, piece, key, made.sha256, made.bytes, made.duration_s, new Date(played).toISOString(), after(played), new Date().toISOString()).run();
  }
  /** Unpinned, it has its 30 days again from now. */
  async pin(owner: string, id: string, pinned: boolean) {
    const row = await this.one(owner, id);
    if (pinned !== (row.expires_at === null)) await this.sql('UPDATE performances SET expires_at=? WHERE id=?', pinned ? null : after(Date.now()), id).run();
  }
  async remove(owner: string, id: string) { await this.erase(await this.one(owner, id)); }
  async read(owner: string, id: string, options: { range?: string; head?: boolean } = {}) {
    const row = await this.one(owner, id), range = audioRange(options.head ? undefined : options.range, row.bytes);
    if (options.head || range.status === 416) return { row, range, body: null };
    const object = await this.bucket.get(row.r2_key, range.status === 206 ? { range: { offset: range.offset, length: range.length } } : undefined);
    if (!object || object.size !== row.bytes) throw new LibraryError('blob', 'The performance’s sound is missing.');
    return { row, range, body: object.body };
  }
}
