// What is played with the microphone in Follow, kept (docs/play-along.md): its file, the log in it, the library's
// side and the way there. The page itself is performances-smoke's to test.
import { describe, expect, it } from 'vitest';
import { FlacWriter, fromSixteen, noteSize, readNote, readSamples, toSixteen } from '../../src/audio/flac.ts';
import type { FollowScore, HeardNote } from '../../src/follow/contract.ts';
import { PerformanceRecorder, exact, hearAgain, inFile, type PerformanceLog } from '../../src/follow/performanceLog.ts';
import { takeSync } from '../../src/follow/takeSync.ts';
import { TrackingFollower } from '../../src/follow/trackingFollower.ts';
import { LibraryRequestError } from '../../src/storage/libraryClient.ts';
import { PerformanceOutbox, type WaitingPerformance } from '../../src/storage/performanceOutbox.ts';
import realApp from '../../worker/index.ts';
import { Library } from '../../worker/library/index.ts';
import { Performances } from '../../worker/library/performances.ts';
import { testIdentity } from '../helpers/libraryIdentity.ts';
import { libraryBindings, useLibraryRuntime } from '../helpers/libraryRuntime.ts';

let seed = 1;
const random = () => (seed = seed * 16807 % 2147483647) / 2147483647;

describe('the file', () => {
  it('gives back every sample, whatever the sound', () => {
    const sounds = {
      plucked: Int16Array.from({ length: 300_000 }, (_, i) => 9000 * Math.sin(i / 20) * Math.exp(-(i % 24000) / 9000) + 30 * random()),
      silence: new Int16Array(9000), noise: Int16Array.from({ length: 9000 }, () => (random() - 0.5) * 65535),
      extremes: Int16Array.from({ length: 5000 }, (_, i) => i % 2 ? 32767 : -32768), one: Int16Array.of(-5), none: new Int16Array(0),
    };
    for (const [name, sound] of Object.entries(sounds)) {
      const writer = new FlacWriter(44100);
      for (let i = 0; i < sound.length; i += 512) writer.push(sound.subarray(i, i + 512));
      const file = writer.finish('{"name":"Café"}');
      expect(noteSize(file.subarray(0, 46)), name).toBe(readNote(file).frames);
      expect(readNote(file.subarray(0, noteSize(file))).note, name).toBe('{"name":"Café"}');
      expect(readNote(file), name).toMatchObject({ note: '{"name":"Café"}', sampleRate: 44100, samples: sound.length });
      expect(Buffer.compare(Buffer.from(readSamples(file).buffer), Buffer.from(sound.buffer)), name).toBe(0);
      if (name === 'plucked') expect(file.length).toBeLessThan(sound.byteLength * 0.6);
    }
  });
  it('says so when it is damaged or cut short', () => {
    const writer = new FlacWriter(48000);
    writer.push(Int16Array.from({ length: 5000 }, () => random() * 900));
    const file = writer.finish(''), bad = file.slice();
    bad[file.length - 200]! ^= 4;
    expect(() => readSamples(bad)).toThrow();
    expect(() => readSamples(file.subarray(0, file.length - 200))).toThrow();
  });
  it('keeps the loudest sound in range, and what it holds is what is heard', () => {
    const sixteen = toSixteen(Float32Array.of(1.5, -1.5, 0.25));
    expect([...sixteen]).toEqual([32767, -32768, 8192]);
    expect([...toSixteen(fromSixteen(sixteen))]).toEqual([...sixteen]);
  });
});

describe('a take as something to play', () => {
  const bars = Array.from({ length: 8 }, (_, i) => ({ from: i * 4, to: i * 4 + 4 }));
  const log = (shown: [number, number][], over = bars, clock: [number, number][] = [[0, 0]]) => ({ scores: [{ bars: over }], clock, shown }) as unknown as PerformanceLog;
  /** Steadily from a beat to another, two a second, told ten times a second. */
  const steady = (from: number, to: number, at = 0): [number, number][] => Array.from({ length: (to - from) * 5 + 1 }, (_, i) => [at + i / 10, from + i / 5]);
  it('has an anchor for each beat the cursor went by, from where it began', () => {
    const sync = takeSync(log([[0, 8], [1, 8], [2, 8], ...steady(8, 14, 2.1)]), bars)!;
    expect(sync[0]).toEqual([2, 2.1, 0]);
    expect(sync.at(-1)).toEqual([3, expect.closeTo(5.1, 5), 240]);
    expect(sync).toHaveLength(7);
    expect(sync.every(([, at], i) => !i || at > sync[i - 1]![1])).toBe(true);
  });
  it('goes by the file, where the page’s clock slipped', () => {
    expect(takeSync(log(steady(0, 4, 1), bars, [[0, 0.5]]), bars)![0]).toEqual([0, 0.5, 0]);
  });
  it('ends with the sound, where the cursor went on after it', () => {
    expect(takeSync(log(steady(0, 8)), bars, 3)!.at(-1)).toEqual([1, 3, 240]);
  });
  it('is the longest stretch of one that went back', () => {
    const sync = takeSync(log([...steady(0, 3), ...steady(0, 8, 5), ...steady(4, 6, 12)]), bars)!;
    expect(sync[0]![1]).toBe(5);
    expect(sync.at(-1)).toEqual([2, expect.closeTo(9, 5), 0]);
  });
  it('goes on through a cursor that came back a little, from its very first bar', () => {
    // The beat went on by three beats without somebody who had stopped at beat 9.
    const sync = takeSync(log([...steady(0, 12), ...steady(9, 20, 8)]), bars)!;
    expect(sync[0]).toEqual([0, 0, 0]);
    expect(sync.at(-1)![0]).toBe(5);
    expect(sync.filter(([bar, , offset]) => bar === 2 && offset === 240)).toEqual([[2, expect.closeTo(8.5, 5), 240]]);
  });
  it('has none when the bars are others now, or hardly a beat was played', () => {
    expect(takeSync(log(steady(0, 8)), bars.map(b => ({ from: b.from * 0.75, to: b.to * 0.75 })))).toBeNull();
    expect(takeSync(log(steady(0, 1).slice(0, 4)), bars)).toBeNull();
    expect(takeSync(log([]), bars)).toBeNull();
  });
});

describe('the log', () => {
  const score: FollowScore = { notes: Array.from({ length: 32 }, (_, i) => ({ id: `n${i}`, beat: i, duration: 1, midi: 60 + (i * 7) % 12 })),
    bars: Array.from({ length: 8 }, (_, i) => ({ from: i * 4, to: i * 4 + 4 })), end: 32, tempo: [{ beat: 0, scale: 1 }] };
  it('has a follower say again exactly what it said', () => {
    const start = { score, from: 0, bpm: 90 }, recorder = new PerformanceRecorder({ piece: 'p' }, '2026-12-31T00:00:00.000Z', 0.02);
    recorder.start(start, 0);
    recorder.sound(0, 100);
    const follower = new TrackingFollower(start), said = [];
    let next = 0;
    for (let until = 0.04; until < 18; until = exact(until + 0.04 + random() * 0.003)) {
      const heard: HeardNote[] = [];
      while (next < 24 && 0.5 + next / 1.5 < until) { heard.push({ midi: score.notes[next]!.midi, time: exact(0.5 + next / 1.5 + random() * 0.03) }); next++; }
      recorder.hear(100.1, until, heard);
      recorder.sounded(0.1, until, heard);
      said.push(follower.hear(until, heard));
    }
    // The same score again is written once.
    recorder.start({ ...start, from: 8 }, 18);
    expect(recorder.played).toBeGreaterThan(14);
    const log = JSON.parse(recorder.finish([[101.234, 1.234]])) as PerformanceLog;
    expect(log.scores).toHaveLength(1);
    expect(log.starts.map(s => [s.score, s.from, s.at, s.zero])).toEqual([[0, 0, 0, 0.1], [0, 8, 18, null]]);
    expect(log.shown).toEqual([[1.23, 1.23]]);
    expect(said.at(-1)!.places[0]!.beat).toBeGreaterThan(20);
    expect(hearAgain(log, log.starts[0]!, s => new TrackingFollower(s))).toEqual(said);
  });
  it('notes where the two clocks moved, and only there', () => {
    const recorder = new PerformanceRecorder({}, '', 0);
    for (let i = 0; i < 100; i++) recorder.sound(i * 0.01, 50 + (i < 60 ? 0 : 0.004));
    const log = JSON.parse(recorder.finish([])) as PerformanceLog;
    expect(log.clock).toEqual([[0, 0], [0.6, 0.604]]);
    expect([inFile(log, 0.5), inFile(log, 0.704)].map(exact)).toEqual([0.5, 0.7]);
  });
});

describe('the library', () => {
  const fresh = useLibraryRuntime({ migrated: true }), sound = new TextEncoder().encode('fLaC and so on'), day = 86400000;
  const sha = async (bytes: Uint8Array<ArrayBuffer>) => Buffer.from(await crypto.subtle.digest('SHA-256', bytes)).toString('hex');
  async function setUp() {
    const bindings = await libraryBindings(await fresh()), native = bindings.LIBRARY_BUCKET;
    // Miniflare's Node side loses a stream's length (recording-management.test.ts).
    const bucket = new Proxy(native, { get(target, key) {
      if (key === 'put') return async (at: string, value: Parameters<typeof native.put>[1], options: Parameters<typeof native.put>[2]) => native.put(at, value instanceof ReadableStream ? await new Response(value as unknown as BodyInit).arrayBuffer() : value, options);
      const v = Reflect.get(target, key); return typeof v === 'function' ? v.bind(target) : v;
    } });
    const db = bindings.LIBRARY_DB, library = new Library(db, bucket), identity = await testIdentity(), env = { ...identity.config, LIBRARY_DB: db, LIBRARY_BUCKET: bucket, LIBRARY_WRITE_TOKEN: 'write' };
    for (const [id, email] of [['operator', 'owner@example.test'], ['bob', 'bob@example.test']]) await db.prepare('INSERT INTO users (id,email,active,created_at) VALUES (?,?,1,?)').bind(id, email, '').run();
    await library.writePiece('operator', { id: 'piece', expected_revision: null });
    const jwt = await identity.sign(), other = await identity.sign({ email: 'bob@example.test' });
    const ask = (path: string, init: RequestInit = {}, as = jwt) => realApp.request(`/api/library${path}`, { ...init, headers: { 'Cf-Access-Jwt-Assertion': as, ...(init.method && init.method !== 'PUT' ? { 'Content-Type': 'application/json' } : {}), ...init.headers as Record<string, string> } }, env);
    const send = async (id: string, played = Date.now(), as = jwt, bytes = sound) => ask(`/pieces/piece/performances/${id}`, { method: 'PUT', body: bytes, headers: { 'Content-Type': 'application/octet-stream', 'Content-Length': String(bytes.length),
      'X-Performance': JSON.stringify({ sha256: await sha(bytes), played_at: new Date(played).toISOString(), duration_s: 12.5, rendition_id: 'unknown' }) } }, as);
    const list = async () => (await (await ask('/pieces/piece/performances')).json() as { performances: { id: string; expires_at: string | null; rendition_id: string | null }[] }).performances;
    return { db, bucket, ask, send, list, other, machine: await identity.sign({}, true), library };
  }
  it('keeps one for its owner, once, and plays it back in parts', async () => {
    const { ask, send, list, other, machine, bucket } = await setUp(), id = crypto.randomUUID();
    expect((await send(id)).status).toBe(200);
    expect((await send(id)).status).toBe(200);
    expect((await send(id, Date.now(), undefined, new TextEncoder().encode('other sound'))).status).toBe(409);
    expect(await list()).toMatchObject([{ id, rendition_id: null }]);
    const part = await ask(`/performances/${id}/audio`, { headers: { Range: 'bytes=0-3' } });
    expect([part.status, part.headers.get('content-type'), await part.text()]).toEqual([206, 'audio/flac', 'fLaC']);
    // Nobody else's to hear, find, pin or delete; and not theirs to add to.
    for (const [path, init] of [[`/performances/${id}/audio`, {}], [`/performances/${id}`, { method: 'PATCH', body: '{"pinned":true}' }], [`/performances/${id}`, { method: 'DELETE', body: '{}' }]] as const) expect((await ask(path, init, other)).status).toBe(404);
    expect((await send(crypto.randomUUID(), Date.now(), other)).status).toBe(404);
    expect((await ask(`/performances/${id}/audio`, {}, 'nobody')).status).toBe(401);
    const operator = { headers: { Authorization: 'Bearer write' } };
    expect(await (await ask('/ingest/studio/performances', operator, machine)).json()).toMatchObject({ performances: [{ id, piece_id: 'piece' }] });
    expect(await (await ask(`/ingest/studio/performances/${id}`, operator, machine)).text()).toBe('fLaC and so on');
    expect((await ask(`/performances/${id}`, { method: 'DELETE', body: '{}' })).status).toBe(204);
    expect([await list(), (await bucket.list()).objects]).toEqual([[], []]);
  });
  it('remembers what was heard in a recording, for its owner, as long as it has the recording', async () => {
    const { db, ask, other, machine } = await setUp(), json = { 'Content-Type': 'application/json' };
    await db.prepare("INSERT INTO recordings (id,piece_id,kind,syncpoints,provenance,created_at,updated_at) VALUES ('r','piece','youtube','[[0,0],[1,2]]','{\"tuningCents\":52}','','')").run();
    const put = (body: unknown, as?: string) => ask('/recordings/r/notes', { method: 'PUT', body: JSON.stringify(body), headers: json }, as);
    const read = async () => (await (await ask('/recordings/r/notes')).json() as { heard: unknown }).heard;
    expect(await read()).toBeNull();
    const operator = { headers: { Authorization: 'Bearer write' } };
    expect(await (await ask('/ingest/studio/originals', operator, machine)).json()).toMatchObject({ originals: [{ id: 'r', ears: null, cents: 52 }] });
    expect((await ask('/ingest/studio/originals/r', { method: 'PUT', body: '{"ears":"1+52","notes":[0,60]}', headers: { ...operator.headers, ...json } }, machine)).status).toBe(200);
    expect(await read()).toEqual({ ears: '1+52', notes: [0, 60] });
    expect((await put({ ears: '2', notes: [10, 61, 20, 62] })).status).toBe(200);
    expect(await read()).toEqual({ ears: '2', notes: [10, 61, 20, 62] });
    for (const bad of [{ ears: '1', notes: [1] }, { ears: '1', notes: [1.5, 60] }, { ears: 'x', notes: [] }]) expect((await put(bad)).status).toBe(400);
    expect([(await put({ ears: '1', notes: [] }, other)).status, (await ask('/recordings/r/notes', {}, other)).status]).toEqual([404, 404]);
    await db.prepare("DELETE FROM recordings WHERE id='r'").run();
    expect(await db.prepare('SELECT COUNT(*) AS n FROM recording_notes').first('n')).toBe(0);
  });
  it('refuses what is not a performance', async () => {
    const { ask, send } = await setUp();
    expect((await send('not-an-id')).status).toBe(415);
    expect((await send(crypto.randomUUID(), Date.now() - 31 * day)).status).toBe(400);
    expect((await ask(`/pieces/piece/performances/${crypto.randomUUID()}`, { method: 'PUT', body: sound, headers: { 'Content-Type': 'application/octet-stream', 'X-Performance': 'nonsense' } })).status).toBe(400);
  });
  it('lets one go after 30 days, sound and all, unless it is pinned', async () => {
    const { db, bucket, ask, send, list, library } = await setUp(), [old, pinned] = [crypto.randomUUID(), crypto.randomUUID()];
    for (const id of [old, pinned]) expect((await send(id, Date.now() - 29 * day)).status).toBe(200);
    expect((await ask(`/performances/${pinned}`, { method: 'PATCH', body: '{"pinned":true}' })).status).toBe(200);
    await db.prepare('UPDATE performances SET expires_at=? WHERE id=?').bind(new Date(Date.now() - 1000).toISOString(), old).run();
    // Out of reach at once, though nothing has cleared it away yet.
    expect((await ask(`/performances/${old}/audio`)).status).toBe(404);
    expect((await list()).map(p => [p.id, p.expires_at])).toEqual([[pinned, null]]);
    expect((await bucket.list()).objects.map(o => o.key)).toEqual([`performances/operator/${pinned}`]);
    // Unpinned, it has 30 days again.
    await new Performances(db, bucket).pin('operator', pinned, false);
    expect(Date.parse((await list())[0]!.expires_at!)).toBeGreaterThan(Date.now() + 29 * day);
    await library.deletePiece('operator', 'piece', 0);
    expect((await ask(`/performances/${pinned}/audio`)).status).toBe(404);
  });
});

describe('the way there', () => {
  const waiting = (id: string, playedAt = new Date().toISOString()): WaitingPerformance => ({ id, pieceId: 'p', renditionId: null, playedAt, seconds: 20, file: new Blob(['x']) });
  it('waits in the browser until the library has it', async () => {
    const held = new Map<string, WaitingPerformance>(), sent: string[] = [];
    let up = false;
    const outbox = new PerformanceOutbox({ addPerformance: async (_piece, id) => { if (!up) throw new LibraryRequestError(0); sent.push(id); }, deletePerformance: async id => { if (!up) throw new LibraryRequestError(0); if (!sent.includes(id)) throw new LibraryRequestError(404); sent.splice(sent.indexOf(id), 1); } },
      { all: async () => [...held.values()], put: async p => { held.set(p.id, p); }, remove: async id => { held.delete(id); } });
    expect(await outbox.keep(waiting('a'))).toBe('waiting');
    await outbox.sendWaiting();
    expect([...held.keys()]).toEqual(['a']);
    up = true;
    expect(await outbox.keep(waiting('b'))).toBe('saved');
    held.set('old', waiting('old', '2020-01-01T00:00:00Z'));
    await outbox.sendWaiting();
    expect([sent, held.size]).toEqual([['b', 'a'], 0]);
  });
  it('is still sent from a browser that stores nothing, and says so when it cannot be', async () => {
    const store = { all: async () => [], put: async () => { throw new Error('blocked'); }, remove: async () => {} };
    expect(await new PerformanceOutbox({ addPerformance: async () => {}, deletePerformance: async () => {} }, store).keep(waiting('a'))).toBe('saved');
    await expect(new PerformanceOutbox({ addPerformance: async () => { throw new LibraryRequestError(0); }, deletePerformance: async () => {} }, store).keep(waiting('a'))).rejects.toThrow();
  });
});
