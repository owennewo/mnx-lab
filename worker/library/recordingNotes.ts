import type { D1Database } from '@cloudflare/workers-types';
import { storedTuningCents } from '../../src/model/recordingAttachment.ts';
import { LibraryError } from './types.ts';

export interface RecordingNotes { ears: string; notes: number[] }
/** Two numbers a note: half an hour of busy playing. */
const MOST = 100_000;
function invalid(message: string): never { throw new LibraryError('invalid', message); }

/** What the listener hears in a recording. Not an edit of the piece, so its revision has no part in it. */
export class RecordingNotesStore {
  constructor(private db: D1Database) {}
  private sql(text: string, ...values: unknown[]) { return this.db.prepare(text).bind(...values); }
  private async mine(owner: string, recording: string) {
    if (!await this.sql('SELECT 1 FROM recordings r JOIN pieces p ON p.id=r.piece_id WHERE r.id=? AND p.owner=? AND p.deleted_at IS NULL', recording, owner).first()) throw new LibraryError('not_found', 'Recording not found.');
  }
  /** Null: nobody has listened to it. */
  async read(owner: string, recording: string): Promise<RecordingNotes | null> {
    await this.mine(owner, recording);
    const row = await this.sql('SELECT ears,notes FROM recording_notes WHERE recording_id=?', recording).first<{ ears: string; notes: string }>();
    return row && { ears: row.ears, notes: JSON.parse(row.notes) as number[] };
  }
  async write(owner: string, recording: string, ears: unknown, notes: unknown) {
    if (typeof ears !== 'string' || !/^\d+(?:[+-]\d+)?$/.test(ears)) invalid('Expected which listener heard it.');
    if (!Array.isArray(notes) || notes.length % 2 || notes.length > MOST || !notes.every(n => Number.isSafeInteger(n) && n >= 0)) invalid('Expected a time and a pitch for each note.');
    await this.mine(owner, recording);
    await this.sql('INSERT INTO recording_notes (recording_id,ears,notes,created_at) VALUES (?,?,?,?) ON CONFLICT (recording_id) DO UPDATE SET ears=excluded.ears,notes=excluded.notes,created_at=excluded.created_at',
      recording, ears, JSON.stringify(notes), new Date().toISOString()).run();
  }
  /** Every synced recording, with its piece's title and which listener has heard it: for the operator. */
  async all(owner: string) {
    const { results } = await this.sql(`SELECT r.id,r.piece_id,r.kind,r.name,r.external_id,r.provenance,n.ears,
      (SELECT t.value FROM tags t WHERE t.piece_id=p.id AND t.owner=p.owner AND t.dimension='title' LIMIT 1) AS title
      FROM recordings r JOIN pieces p ON p.id=r.piece_id LEFT JOIN recording_notes n ON n.recording_id=r.id
      WHERE p.owner=? AND p.deleted_at IS NULL AND r.syncpoints IS NOT NULL AND r.syncpoints NOT IN ('null','[]') ORDER BY title,r.id`, owner)
      .all<{ id: string; piece_id: string; kind: string; name: string | null; external_id: string | null; provenance: string | null; ears: string | null; title: string | null }>();
    return results.map(({ provenance, ...r }) => ({ ...r, cents: storedTuningCents(provenance) ?? 0 }));
  }
}
