// A take as something to play: its file, and where it went in the score (src/follow/takeSync.ts), so that the
// cursor, the synth and the click go with it.
import { noteSize, readNote } from '../../../src/audio/flac.ts';
import type { AudioRecordingSource } from '../../../src/audio/playbackBackend.ts';
import { takeSync } from '../../../src/follow/takeSync.ts';
import type { PerformanceLog } from '../../../src/follow/performanceLog.ts';
import type { MnxStructure } from '../../../src/model/mnx.ts';
import type { LibraryClient } from '../../../src/storage/libraryClient.ts';

/** A take on this page. `file`: it was played here, so it need not be fetched. */
export interface Take { readonly id: string; readonly played_at: string; readonly duration_s: number; readonly expires_at: string | null; readonly file?: Blob }

const time = new Intl.DateTimeFormat(undefined, { hour: '2-digit', minute: '2-digit' }), day = new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short' });
/** Short enough for the footer: the time today, the day before that. */
export function takeName({ played_at }: Pick<Take, 'played_at'>, now = new Date()): string {
  const at = new Date(played_at);
  return `Take, ${at.toDateString() === now.toDateString() ? time.format(at) : day.format(at)}`;
}

/** The log in a take's file, without the sound after it, and how long the sound is. */
export async function readTakeLog(client: LibraryClient, { id, file }: Pick<Take, 'id' | 'file'>): Promise<{ log: PerformanceLog; seconds: number }> {
  const bytes = async (to: number) => {
    if (file) return new Uint8Array(await file.slice(0, to).arrayBuffer());
    const response = await fetch(client.performanceUrl(id), { headers: { Range: `bytes=0-${to - 1}` } });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    return new Uint8Array(await response.arrayBuffer());
  };
  const { note, samples, sampleRate } = readNote(await bytes(noteSize(await bytes(46))));
  return { log: JSON.parse(note) as PerformanceLog, seconds: samples / sampleRate };
}

/** What the player needs of a take. `cents`: the piece's tuning, which whoever played was in. */
export async function takeSource(client: LibraryClient, take: Take, document: MnxStructure, cents: number): Promise<AudioRecordingSource> {
  const { barsOf } = await import('./assessments.ts');
  const syncpoints = await Promise.all([readTakeLog(client, take), barsOf(document)]).then(([{ log, seconds }, bars]) => takeSync(log, bars, seconds), () => null);
  return { kind: 'audio', id: take.id, name: takeName(take), media: take.file ?? client.performanceUrl(take.id), syncpoints, tuningCents: cents, take: true };
}
