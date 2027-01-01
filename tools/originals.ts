/**
 * Personal operator tool: listen to the pieces' original recordings, so that the stars in Performances can be
 * judged against them (docs/play-along.md, Stars). Studio does this itself for sound it holds; YouTube's it cannot.
 *
 *   npm run originals -- --list
 *   npm run originals -- --piece <part of a title, or a piece's id> [--audio <file>]
 *   npm run originals -- --all [--most <n>]
 *
 * Without `--audio` the sound comes from YouTube (yt-dlp), is listened to, and is deleted. Only the notes heard are
 * kept, in the library. Those already listened to are passed over, unless `--again`. Needs ffmpeg. The live library by default;
 * for the one on this computer, with `npm run dev` running, as in tools/performances.mjs:
 *   --endpoint http://localhost:$(npm run -s dev:port) --local-session-file .secrets/local-library-session.json
 */
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { earsFor, packNotes } from '../src/follow/ears.ts';
import { hearSound } from '../src/follow/hearSound.ts';
// @ts-expect-error a tool without types
import { operatorCredentials } from './library-ingest.mjs';

interface Row { id: string; piece_id: string; kind: string; external_id: string | null; ears: string | null; title: string | null; cents: number }
const given = new Map<string, string>(), args = process.argv.slice(2).filter(a => a !== '--'), FLAGS = ['list', 'all', 'again'], VALUES = ['piece', 'audio', 'most', 'endpoint', 'token-file', 'access-token-file', 'local-session-file'];
for (let i = 0; i < args.length; i++) {
  const name = args[i]!.replace(/^--/, '');
  if (FLAGS.includes(name)) given.set(name, 'yes');
  else if (VALUES.includes(name) && args[i + 1]) given.set(name, args[++i]!);
  else throw new Error(`Not understood: ${args[i]}`);
}
if (!given.has('list') && !given.has('all') && !given.has('piece')) throw new Error('Say --list, --piece <title> or --all.');
const endpoint = given.get('endpoint') ?? 'https://mnx-lab.totai.uk';
const { token, access } = await operatorCredentials({ endpoint, tokenFile: given.get('token-file'), accessFile: given.get('access-token-file'), localSessionFile: given.get('local-session-file') }) as { token: string; access: Record<string, string> };
async function call<T>(path: string, body?: unknown): Promise<T> {
  const send = () => fetch(`${endpoint}/api/library/ingest/studio/originals${path}`, { redirect: 'error', headers: { Authorization: `Bearer ${token}`, ...access, ...(body ? { 'Content-Type': 'application/json' } : {}) }, ...(body ? { method: 'PUT', body: JSON.stringify(body) } : {}) });
  // A save comes after a long silence, when the connection kept from the first request may have closed: it has been seen to
  // fail there and work when repeated. Reading and saving are both safe to send twice.
  const response = await send().catch(send);
  if (!response.ok) throw new Error(`originals${path}: HTTP ${response.status}`);
  return await response.json() as T;
}
const RATE = 48000;
function run(command: string, options: string[]): Buffer {
  const done = spawnSync(command, options, { maxBuffer: 2 ** 31 - 1 });
  if (done.error || done.status !== 0) throw new Error(`${command}: ${done.error?.message ?? done.stderr.toString().trim().split('\n').at(-1)}`);
  return done.stdout;
}
function samples(file: string): Float32Array {
  const raw = run('ffmpeg', ['-v', 'error', '-i', file, '-ac', '1', '-ar', String(RATE), '-f', 'f32le', '-']);
  return new Float32Array(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength));
}

const wanted = given.get('piece')?.toLowerCase(), { originals } = await call<{ originals: Row[] }>('');
const found = originals.filter(r => !wanted || r.piece_id.toLowerCase() === wanted || (r.title ?? '').toLowerCase().includes(wanted));
const waiting = found.filter(r => given.has('again') || r.ears !== earsFor(r.cents));
if (given.has('list')) {
  for (const r of found) console.log(`${r.ears === earsFor(r.cents) ? 'heard  ' : 'waiting'}  ${r.kind.padEnd(8)} ${r.title ?? r.piece_id}`);
  console.log(`${found.length} synced recording(s), ${waiting.length} not listened to.`);
} else {
  if (given.has('audio') && waiting.length !== 1) throw new Error(`--audio is for one recording; ${waiting.length} match.`);
  let failed = 0;
  for (const r of waiting.slice(0, Number(given.get('most') ?? Infinity))) {
    const dir = mkdtempSync(join(tmpdir(), 'mnx-original-'));
    try {
      let file = given.get('audio');
      if (!file) {
        if (r.kind !== 'youtube' || !/^[\w-]{11}$/.test(r.external_id ?? '')) { console.log(`${r.title}: studio listens to this one itself`); continue; }
        run('yt-dlp', ['-q', '--no-playlist', '-f', 'bestaudio', '-o', join(dir, 'sound.%(ext)s'), `https://www.youtube.com/watch?v=${r.external_id}`]);
        file = join(dir, readdirSync(dir)[0]!);
      }
      const heard = await hearSound(samples(file), RATE, r.cents);
      await call(`/${encodeURIComponent(r.id)}`, { ears: earsFor(r.cents), notes: packNotes(heard) });
      console.log(`${r.title}: ${heard.length} notes`);
    } catch (error) { failed++; console.error(`${r.title}: ${error instanceof Error ? [error.message, (error.cause as Error | undefined)?.message].filter(Boolean).join(': ') : String(error)}`); }
    finally { rmSync(dir, { recursive: true, force: true }); }
  }
  if (failed) process.exitCode = 1;
}
