// The score half of recording alignment (.claude/skills/sync-recording): everything that
// must speak studio's own language — the piece as the library stores it, the score as the
// player performs it, the sync as the sync bar edits it — through studio's own modules.
// The audio half is align.py. Personal operator tool, like tools/library-ingest.mjs: it
// reads the local library with this checkout's signed session and writes only when told.
//
//   npx vite-node --config vitest.config.ts tools/recording-align/align.ts -- <command> --out <dir> [options]
//
//   pieces [--query <words>]                  the library's pieces whose title or artist hold every word: id, title,
//                                             artist, revision — whether a piece exists yet, and its id (no --out)
//   fetch  --piece <id> [--recording <id>]   the piece, its stored score and the recording to align (or none yet)
//   score                                     the performed score: bar order, notes, structural starts,
//                                             and the recording's existing sync as bar-line seconds
//   audio  [--video <url>]                    the recording's audio as mono 22.05 kHz WAV (yt-dlp / the library)
//   sync   [--write] [--replace [--shorter]]  the sync from structure.json, checked as the player would play it
//          [--misfit] [--unverified]          (verify); written only with --write, and not then if bars misfit
//                                             their time signature, or it fails verify, or it reaches fewer bars
//                                             than the sync it replaces, each unless its flag says so
//   verify                                    the recording's stored sync against the piece as it is now, with
//                                             this run's notes.json: exit 2 if the player would play it wrong
//   checkpoint --edited <file.mnx.json> --bars 1,5-8|none --name <text> [--write] [--resize] [--settings]
//                                             an edit of this run's score.mnx.json as a named version: checked
//                                             that only those bars change, drawn; saved only with --write
//   tuning --cents <c> | --clear [--write]    how far the recording sounds from the score's pitch (the synth
//                                             following it plays that far off)
//   segments [--onsets <from>-<to>]           the recording's stored sync, segment by segment: where each starts;
//                                             --onsets: the heard chords in that window of seconds, for resegment
//   resegment --segments 58-59 --pieces 1@117.56,1@118.32,3@119.08 [--write]
//                                             redraw part of the stored sync by hand: those segments become
//                                             pieces of so many beats from heard times (resegment.ts)
//   lyrics [--fix <fixes.json>]              lyrics.py's heard words on the notes, through this recording's
//                                             sync: lyrics.txt (the lyric panel's text) and lyrics.mnx.json,
//                                             checked by studio's parser, saved with the `checkpoint` it prints
//
// A piece that does not exist yet — written as tab text (tabText.ts), say read off a video:
//
//   pdf    --pdf <file>                      a tab PDF's frets, string by string and bar by bar, as a draft
//                                            pdf.draft.tab.txt (pdfTab.ts), with its grace notes, harmonics,
//                                            repeats, section labels and tempo — the rhythm is left to read; with a
//                                            score.built.mnx.json here, every bar whose frets differ from it
//   build  [--text <file>] [--width <sp>]    tab text → checked score: score.gp as studio would store it,
//                                             score.mnx.json read back from it, preview.png to compare
//   create [--write]                          make the piece from score.gp (writes piece.json)
//   attach --video <url> [--write]            put a YouTube recording on that piece
//
// Every command reads and writes files in --out, so each step can be inspected and rerun.
import { chromeBin, TEST_BROWSER_FLAGS } from '../../harness/verify/chromeBin.mjs';
import { readFileSync, writeFileSync, mkdirSync, existsSync, unlinkSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { execFileSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { importGuitarProCleanRoom } from '../../converters/guitarpro-mnx/src/cleanRoom.ts';
import { upgradeTabExtension } from '../../src/model/upgradeTabExtension.ts';
import { linearizePasses } from '../../src/model/passes.ts';
import { compilePerformance } from '../../src/audio/performance.ts';
import { segmentsFromBarStarts, syncpointsFromSegments, staleSegmentBars, decodeSyncSegments, playingSyncpoints, SYNC_SEGMENTS_FORMAT, type SyncSegments } from '../../src/model/syncSegments.ts';
import { lyricSlotsByBarPlayed, parseLyricText, planLyricEdits, lyricPlanOps } from '../../src/edit/lyricText.ts';
import { applyOp } from '../../src/edit/ops.ts';
import { placeWords } from './lyricsPlace.ts';
import { chordOnsets, describeSegments, parsePieces, parseSpan, pitchName, resegment } from './resegment.ts';
import { decodeRecordingSync } from '../../src/model/recordingSync.ts';
import { storedSyncSegments, storedTuningCents } from '../../src/model/recordingAttachment.ts';
import { heardInScorePitch, verifySync, verdictLines, wavSeconds } from './verifySync.ts';
import { audibleSounding, deadNoteIds, misfitBars, parseBars, piecesMatching, syncRefusal, type LibraryPiece } from './decisions.ts';
import { barsAlone, checkpointBody, prepareCheckpoint } from './checkpoint.ts';
import { bboxPages, cleanTitle, compareFrets, draftBars, draftTabText, pageTempo, staffTuning, svgLines, visibleWords } from './pdfTab.ts';
import { createRecordingSync, performedBarBeats } from '../../src/audio/recordingSync.ts';
import { ZERO } from '../../src/audio/time.ts';
import { checkStorage } from '../../src/importers/storageCheckCore.ts';
import { derivedLibraryTags } from '../../src/model/libraryTags.ts';
import { computeBothSystem } from '../../src/engine/headless.ts';
import { initSmufl } from '../../harness/helpers/corpusPrimitives.ts';
import { renderSvgToString } from '../../harness/helpers/svgString.ts';
import { validateConversion } from '../library-ingest.mjs';
import { buildTabText } from './tabText.ts';
import type { MnxStructure } from '../../src/model/mnx.ts';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const args = process.argv.slice(2).filter(a => a !== '--');
const command = args[0];
const flag = (name: string) => args.includes(`--${name}`);
const option = (name: string, fallback?: string) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 && args[i + 1] && !args[i + 1].startsWith('--') ? args[i + 1] : fallback;
};
// `pieces` only reads the library; every other command works in a run directory.
const out = command === 'pieces' ? '' : resolve(option('out') ?? fail('--out <dir> is required'));
if (out) mkdirSync(out, { recursive: true });
/**
 * Which library: --origin and --secrets when given; otherwise this checkout's dev server and the
 * session `npm run dev` signed for it; and from a worktree with no session of its own, the primary
 * checkout's — where the owner's library lives (CLAUDE.md: the tools are run against it from
 * worktrees, which once meant passing both flags on every command).
 */
function library(): { origin: string; secrets: string; note?: string } {
  const port = (root: string) => execFileSync('node', [join(root, 'tools/dev-port.mjs')], { cwd: root, encoding: 'utf8' }).trim() || '5173';
  const session = (root: string) => join(root, '.secrets/local-library-session.json');
  let root = ROOT;
  if (!option('secrets') && !existsSync(session(ROOT))) {
    try {
      const common = execFileSync('git', ['rev-parse', '--path-format=absolute', '--git-common-dir'], { cwd: ROOT, encoding: 'utf8' }).trim();
      const primary = resolve(common, '..');
      if (primary !== resolve(ROOT) && existsSync(session(primary))) root = primary;
    } catch { /* not a git checkout: this one's, and the error names it */ }
  }
  return {
    origin: option('origin') ?? `http://localhost:${port(root)}`,
    secrets: option('secrets') ?? session(root),
    note: root === ROOT ? undefined : `the primary checkout's library (${root})`,
  };
}
const LIBRARY = library();
const origin = LIBRARY.origin;
const readJson = (name: string) => JSON.parse(readFileSync(join(out, name), 'utf8'));
const writeJson = (name: string, value: unknown) => writeFileSync(join(out, name), JSON.stringify(value, null, 1));
const n = (x: { num: bigint; den: bigint }) => Number(x.num) / Number(x.den);

function fail(message: string): never { console.error(`align: ${message}`); process.exit(2); }

let noted = false;
/** The library's signed browser session — what `npm run dev` / `npm run dev:login` writes. */
function token(): string {
  const path = LIBRARY.secrets;
  if (LIBRARY.note && !noted) { console.error(`align: using ${LIBRARY.note} at ${origin}`); noted = true; }
  if (!existsSync(path)) fail(`no local session at ${path}: run \`npm run dev:login\` in the checkout whose dev server holds the library`);
  return JSON.parse(readFileSync(path, 'utf8')).browser;
}
async function api(path: string, init: RequestInit = {}): Promise<Response> {
  const response = await fetch(`${origin}/api/library${path}`, { ...init, headers: { 'Cf-Access-Jwt-Assertion': token(), 'Content-Type': 'application/json', ...init.headers } });
  if (response.status === 401 || response.status === 403) fail(`the library refused the session (${response.status}): run \`npm run dev:login\`, or pass --origin for another dev server`);
  return response;
}

async function fetchPiece() {
  const pieceId = option('piece') ?? fail('--piece <id> is required');
  const response = await api(`/pieces/${encodeURIComponent(pieceId)}`);
  if (!response.ok) fail(`piece ${pieceId}: ${response.status}`);
  const { snapshot } = await response.json();
  const rendition = snapshot.renditions.find((r: { id: string }) => r.id === snapshot.piece.canonical_rendition_id);
  if (!rendition || !/^gp[x345]?$/.test(rendition.format)) fail(`the canonical rendition is ${rendition?.format ?? 'missing'}; only Guitar Pro files are read`);
  const bytes = new Uint8Array(await (await api(`/renditions/${encodeURIComponent(rendition.id)}`)).arrayBuffer());
  const document = upgradeTabExtension(importGuitarProCleanRoom(bytes) as unknown as MnxStructure);
  const recordings = snapshot.recordings as { id: string; kind: string; name: string | null; external_id: string | null; syncpoints: string | null; provenance: string | null }[];
  const wanted = option('recording');
  const candidates = wanted ? recordings.filter(r => r.id === wanted) : recordings;
  // A piece with no recording yet (made by `create`, say) is fetched all the same, so the run
  // starts from what the library holds; `attach` then puts the recording on it (run 14).
  const none = !wanted && !recordings.length;
  if (!none && candidates.length !== 1) fail(`${candidates.length} recordings match; pass --recording <id> from: ${recordings.map(r => `${r.id} (${r.kind} "${r.name ?? ''}")`).join(', ') || 'none'}`);
  const recording = none ? null : candidates[0];
  writeJson('piece.json', { pieceId, revision: snapshot.piece.revision, canonical: rendition.id, recording, origin });
  writeJson('score.mnx.json', document);
  console.log(`piece ${pieceId} r${snapshot.piece.revision}: ${document.global.measures.length} bars; ${recording
    ? `recording ${recording.id} (${recording.kind}${recording.external_id ? ` ${recording.external_id}` : ''})${recording.syncpoints ? ' — ALREADY SYNCED' : ''}`
    : 'no recording yet — `audio --video <url>` reads one, `attach --video <url>` puts it on the piece'}`);
}

/** The score as the player performs it: what every later step aligns against. */
function score() {
  const document = readJson('score.mnx.json') as MnxStructure;
  const passes = linearizePasses(document);
  const compiled = compilePerformance(document, passes);
  if (!compiled.ok) fail(`the score does not compile: ${JSON.stringify(compiled.diagnostics)}`);
  const p = compiled.performance;
  const measures = p.measures.map(m => ({ ordinal: m.ordinal, bar: m.measureIndex + 1, position: n(m.position), duration: n(m.duration), metricDuration: n(m.metricDuration) }));
  const audible = audibleSounding(p.sounding, p.written, deadNoteIds(document));
  if (audible.length < p.sounding.length) console.log(`${p.sounding.length - audible.length} dead-note attacks left out of the search: they have no pitch to hear`);
  const sounding = audible.map(s => ({ position: n(s.position), duration: n(s.duration), midi: s.midi }));
  // What each bar's time signature holds, in whole notes: an unfinished score's placeholder rests
  // rarely fill it exactly, so an empty bar is measured by this instead (align.py).
  const signatures: number[] = [];
  let time: { count: number; unit: number } | undefined;
  for (const g of document.global.measures) { time = g.time ?? time; signatures.push(time ? time.count / time.unit : NaN); }
  // Each written bar's notes, from its first visit, as offsets in whole notes.
  const written: Record<number, { duration: number; signature: number | null; notes: [number, number][] }> = {};
  for (const m of measures) {
    if (written[m.bar]) continue;
    const signature = signatures[m.bar - 1];
    written[m.bar] = { duration: m.metricDuration, signature: Number.isFinite(signature) ? signature : null, notes: sounding.filter(s => s.position >= m.position - 1e-9 && s.position < m.position + m.duration - 1e-9).map(s => [s.position - m.position, s.midi]) };
  }
  const misfits = Object.entries(written).filter(([, w]) => w.signature !== null && Math.abs(w.duration - w.signature) > 1e-9);
  // Where the score itself jumps: the bars a performance can plausibly restart at.
  const order = measures.map(m => m.bar);
  const edges = new Set<string>();
  const starts = new Set<number>([order[0]]);
  for (let i = 1; i < order.length; i++) {
    edges.add(`${order[i - 1]}>${order[i]}`);
    if (order[i] !== order[i - 1] + 1) starts.add(order[i]);
  }
  // The recording's sync as it stands, as seconds at each performed bar line (and the end):
  // what `structure --fixed-order --near-sync` tightens. A sync the sync bar edits, one segment a
  // performed bar, keeps its bar lines as cuts, and those stay true when a bar's length changes —
  // the beats each segment counts do not, and the player reads the sync by its beats, so a stale
  // count is reported (run 9: copied bars of 12 eighths over segments of 8 played 1.5× fast).
  // Any other sync is read through the player's own map.
  const piece = existsSync(join(out, 'piece.json')) ? readJson('piece.json') : null;
  let existingSync: (number | null)[] | null = null;
  let provenance: { format?: string; raw?: unknown } | null = null;
  try { provenance = JSON.parse(piece?.recording?.provenance ?? 'null'); } catch { /* not ours */ }
  const segments = provenance?.format === SYNC_SEGMENTS_FORMAT ? decodeSyncSegments(provenance.raw) : null;
  if (segments?.ok && segments.value.segments.length === order.length && segments.value.cuts.length === order.length + 1) {
    existingSync = [...segments.value.cuts];
    const stale = staleSegmentBars(segments.value, performedBarBeats(p, compiled.writtenBarDurations, segments.value));
    if (stale.length) console.log(`STALE SYNC: ${stale.length} performed bars are not as long as the sync's segments count (${stale.map(i => i + 1).join(' ')}) — the player runs them at the wrong speed; write the sync again`);
  } else if (piece?.recording?.syncpoints) {
    const map = createRecordingSync(JSON.parse(piece.recording.syncpoints), compiled, passes);
    if (map.ok) {
      existingSync = Array.from({ length: order.length + 1 }, (_, ordinal) => {
        const at = map.value.secondsAt({ ordinal, metricOffset: ZERO });
        return at.ok ? at.value : null;
      });
    } else console.log(`  the existing sync does not read against this score: ${map.diagnostic.message}`);
  }
  const value = {
    order, measures, sounding, written, existingSync,
    edges: [...edges].map(e => e.split('>').map(Number)),
    structuralStarts: [...starts].sort((a, b) => a - b),
    capo: document.parts.map(part => part._x?.mnxLab?.capo ?? 0),
    tempo: p.tempo.map(t => ({ position: n(t.position), bpm: n(t.quarterBpm) })),
    passDiagnostics: passes.diagnostics,
  };
  writeJson('score.json', value);
  const span = measures.at(-1)!.position + measures.at(-1)!.duration;
  console.log(`performed: ${order.length} bars (${Object.keys(written).length} written), order ${order.join(' ')}`);
  console.log(`capo ${value.capo.join('/')}; marked ${value.tempo[0]?.bpm ?? '?'} bpm (${(span * 4 * 60 / (value.tempo[0]?.bpm ?? 120)).toFixed(0)} s at that tempo); structural starts ${value.structuralStarts.join(' ')}`);
  for (const d of passes.diagnostics) console.log(`  pass diagnostic: bar ${d.measureIndex + 1} — ${d.message}`);
  if (existingSync) console.log(`existing sync: ${existingSync.filter(x => x !== null).length} of ${existingSync.length} bar lines placed`);
  if (misfits.length) console.log(`bars that hold more or less than their time signature: ${misfits.map(([bar, w]) => `${bar} (${w.duration} of ${w.signature}${w.notes.length ? '' : ', empty'})`).join(', ')}`);
}

/** The recording's audio, in a directory of its own (downloaded data stays apart from code). */
async function audio() {
  // --video: a video not (yet) on a piece — a candidate, or the source of a piece still to be made.
  const video = option('video');
  const { recording } = video ? { recording: { kind: 'youtube', external_id: null } } : readJson('piece.json');
  if (!recording) fail('the piece has no recording: pass --video <url>, or `attach` one first');
  const dir = join(out, 'audio');
  mkdirSync(dir, { recursive: true });
  const raw = join(dir, 'source.wav');
  if (recording.kind === 'youtube') {
    const url = video ?? `https://www.youtube.com/watch?v=${recording.external_id}`;
    const meta = execFileSync('yt-dlp', ['-q', '--no-playlist', '-x', '--audio-format', 'wav', '--print', '%(title)s | %(duration)s s | %(uploader)s', '--no-simulate',
      '-o', join(dir, 'source.%(ext)s'), url], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
    console.log(`youtube ${url}: ${meta.trim()}`);
  } else {
    const response = await api(`/recordings/${encodeURIComponent(recording.id)}/audio`);
    if (!response.ok) fail(`recording audio: ${response.status}`);
    const source = join(dir, 'source.media');
    writeFileSync(source, new Uint8Array(await response.arrayBuffer()));
    execFileSync('ffmpeg', ['-loglevel', 'error', '-y', '-i', source, raw]);
    console.log(`audio recording ${recording.id}`);
  }
  execFileSync('ffmpeg', ['-loglevel', 'error', '-y', '-i', raw, '-ac', '1', '-ar', '22050', join(dir, 'mono.wav')]);
  console.log(`→ ${join(dir, 'mono.wav')}`);
}

/** structure.json's bar starts → the sync the sync bar edits, checked; written only when asked. */
async function sync() {
  const s = readJson('score.json'), structure = readJson('structure.json'), heard = heardNotes(readJson('piece.json').recording?.provenance);
  const rows = structure.rows as { bar: number; start: number; end: number }[];
  // A sync follows the score's performed order from its first bar: the found bars must BE that order.
  const departs = rows.findIndex((r, i) => s.order[i] !== r.bar);
  if (departs >= 0) fail(`the recording departs from the score's performed order at row ${departs} (heard bar ${rows[departs].bar}, score plays ${s.order[departs] ?? 'nothing more'}); a sync cannot say that — see the skill's "structure departs" step`);
  let snapped = 0;
  const cuts = rows.map((r, i) => {
    const m = s.measures[i];
    const pcs = new Set(s.sounding.filter((x: { position: number }) => Math.abs(x.position - m.position) < 1e-9).map((x: { midi: number }) => x.midi % 12));
    const near = heard.filter(h => pcs.has(h.pitch % 12) && Math.abs(h.start - r.start) <= 0.04).sort((a, b) => Math.abs(a.start - r.start) - Math.abs(b.start - r.start));
    if (near.length) { snapped++; return near[0].start; }
    return r.start;
  });
  cuts.push(rows.at(-1)!.end);
  const passes = new Map<number, number>();
  const names = rows.map(r => { const k = (passes.get(r.bar) ?? 0) + 1; passes.set(r.bar, k); return `Bar ${r.bar}${k > 1 ? ` (pass ${k})` : ''}`; });
  const segments = segmentsFromBarStarts(cuts, rows.map((_, i) => s.measures[i].metricDuration), names) ?? fail('the bar starts do not make a sync (cuts out of order, or a bar no beat divides)');
  const unit = segments.beat[0] / segments.beat[1];
  const syncpoints = syncpointsFromSegments(segments, s.measures.map((m: { metricDuration: number }) => m.metricDuration / unit));
  if (!syncpoints || !decodeRecordingSync(syncpoints).ok) fail('the derived sync points do not decode');
  const payload = { format: SYNC_SEGMENTS_FORMAT, segments, syncpoints };
  writeJson('sync-payload.json', payload);
  const verdict = verifySync({ document: readJson('score.mnx.json'), sync: { syncpoints, syncSegments: segments }, heard, mediaSeconds: mediaSeconds() });
  writeJson('verify.json', verdict);
  verdictLines(verdict).forEach(line => console.log(line));
  const gaps = cuts.slice(1).map((c, i) => c - cuts[i]);
  console.log(`${segments.segments.length} segments over ordinals 0–${rows.length - 1} of ${s.order.length}; ${cuts.length} cuts (${snapped} snapped to a heard downbeat), ${cuts[0].toFixed(2)}–${cuts.at(-1)!.toFixed(2)} s; bars ${Math.min(...gaps).toFixed(2)}–${Math.max(...gaps).toFixed(2)} s; beat 1/${segments.beat[1]}`);
  // Decided against the library as it is now, dry run or not: the write would meet that.
  const { pieceId, recording, canonical } = readJson('piece.json');
  const live = await (await api(`/pieces/${encodeURIComponent(pieceId)}`)).json();
  const row = live.snapshot.recordings.find((r: { id: string }) => r.id === recording.id) ?? fail('the recording is no longer on the piece');
  const refusal = syncRefusal({ misfits: misfitBars(s.written), verified: verdict.ok, bars: rows.length, stored: row.syncpoints,
    scoreMoved: live.snapshot.piece.canonical_rendition_id !== canonical,
    allow: { misfit: flag('misfit'), unverified: flag('unverified'), replace: flag('replace'), shorter: flag('shorter') } });
  if (!flag('write')) {
    console.log(refusal ? `dry run; --write would REFUSE: ${refusal}` : 'dry run: nothing written (pass --write)');
    return;
  }
  if (refusal) fail(refusal);
  const response = await api(`/pieces/${encodeURIComponent(pieceId)}/recordings/${encodeURIComponent(row.id)}`, { method: 'PUT',
    body: JSON.stringify({ expected_revision: live.snapshot.piece.revision, name: row.name || 'Recording', rawSync: payload }) });
  const body = await response.json();
  if (!response.ok) fail(`write refused (${response.status}): ${JSON.stringify(body)}`);
  const stored = body.snapshot.recordings.find((r: { id: string }) => r.id === row.id);
  console.log(`written: piece revision ${body.snapshot.piece.revision}; ${JSON.parse(stored.syncpoints).length} tuples; ${JSON.parse(stored.provenance).format}`);
  // What was stored, read back as the player will read it.
  const after = verifySync({ document: readJson('score.mnx.json'), sync: { syncpoints: JSON.parse(stored.syncpoints), syncSegments: storedSyncSegments(stored.provenance) }, heard, mediaSeconds: mediaSeconds() });
  verdictLines(after).forEach(line => console.log(line));
  if (!after.ok && !flag('unverified')) fail('what was stored does not verify; the sync above is written, and wants looking at now');
}

/**
 * How long the recording is: the run's own WAV, or — in a sibling directory made to place bar lines
 * by hand, which carries no audio — what `structure` measured of it into structure.json. Not where
 * the transcription's last note ends: MuScriptor's run on past the file (161.38 s on a 160.33 s one).
 */
function mediaSeconds(): number | undefined {
  const wav = join(out, 'audio/mono.wav');
  if (existsSync(wav)) return wavSeconds(readFileSync(wav));
  const measured = existsSync(join(out, 'structure.json')) ? readJson('structure.json')?.summary?.mediaSeconds : undefined;
  return typeof measured === 'number' ? measured : undefined;
}

/** The recording's stored sync against the piece as it is now, with this run's notes. */
/** notes.json in the score's pitch, by the recording's stored tuning (verifySync's heardInScorePitch). */
function heardNotes(provenance: unknown): { start: number; pitch: number }[] {
  const transcription = existsSync(join(out, 'transcription.json')) ? readJson('transcription.json') : null;
  const cents = storedTuningCents(provenance);
  const { heard, semitones } = heardInScorePitch(readJson('notes.json') as { start: number; pitch: number }[], cents, transcription?.retune?.semitones ?? 0);
  if (semitones) console.log(`heard notes taken ${Math.abs(semitones)} semitone${Math.abs(semitones) > 1 ? 's' : ''} ${semitones > 0 ? 'down' : 'up'}: the recording's tuning is ${cents! > 0 ? '+' : ''}${cents} cents`);
  return heard;
}

async function verify() {
  const { pieceId, recording } = readJson('piece.json');
  if (!recording) fail('piece.json names no recording');
  const { snapshot } = await (await api(`/pieces/${encodeURIComponent(pieceId)}`)).json();
  const row = snapshot.recordings.find((r: { id: string }) => r.id === recording.id) ?? fail('the recording is no longer on the piece');
  const bytes = new Uint8Array(await (await api(`/renditions/${encodeURIComponent(snapshot.piece.canonical_rendition_id)}`)).arrayBuffer());
  const document = upgradeTabExtension(importGuitarProCleanRoom(bytes) as unknown as MnxStructure);
  const verdict = verifySync({ document, sync: { syncpoints: row.syncpoints ? JSON.parse(row.syncpoints) : null, syncSegments: storedSyncSegments(row.provenance) }, heard: heardNotes(row.provenance), mediaSeconds: mediaSeconds() });
  writeJson('verify.json', verdict);
  verdictLines(verdict).forEach(line => console.log(line));
  if (!verdict.ok) process.exitCode = 2;
}

/** Tab text → the score studio would store, checked every way a piece is checked, and a
 *  picture of it to hold against the source. Writes nothing to the library. */
function build() {
  const source = option('text') ?? join(out, 'score.tab.txt');
  let built: ReturnType<typeof buildTabText>;
  try { built = buildTabText(readFileSync(source, 'utf8')); } catch (e) { fail(`${source}: ${e instanceof Error ? e.message : e}`); }
  const { document, warnings } = built;
  warnings.forEach(w => console.log(`  warning: ${w}`));
  const errors = validateConversion(document) as string[];
  if (errors.length) fail(`the document does not validate:\n  ${errors.join('\n  ')}`);
  const passes = linearizePasses(document);
  for (const d of passes.diagnostics) console.log(`  pass diagnostic: bar ${d.measureIndex + 1} — ${d.message}`);
  // What studio will read is the stored .gp, so everything downstream reads that back.
  const stored = checkStorage(document);
  writeFileSync(join(out, 'score.gp'), stored.bytes);
  writeJson('score.built.mnx.json', document);
  const reread = upgradeTabExtension(importGuitarProCleanRoom(stored.bytes) as unknown as MnxStructure);
  writeJson('score.mnx.json', reread);
  writeJson('score.storage.json', { options: stored.options, check: stored.check, losses: stored.losses });
  const order = linearizePasses(reread).entries.map(e => e.measureIndex + 1);
  console.log(`${document.global.measures.length} bars written, ${order.length} performed: ${order.join(' ')}`);
  // One line per kind of difference, with its count — a hundred notes that differ the same
  // way are one finding, and listing them each buried the one barline that was lost.
  console.log(`storage check: ${stored.check.verdict}`);
  for (const d of stored.check.differences) {
    const bars = [...new Set(stored.losses.filter(l => l.kind === d.kind && l.path.replace(/\/\d+(?=\/|$)/g, '/[]') === d.path)
      .map(l => /measures\/(\d+)/.exec(l.path)?.[1]).filter(Boolean).map(m => Number(m) + 1))];
    console.log(`  ${d.kind} ${d.path} ×${d.count}${bars.length ? ` (bar ${bars.slice(0, 8).join(' ')}${bars.length > 8 ? ' …' : ''})` : ''}`);
  }
  stored.check.warnings.forEach(w => console.log(`  export warning: ${w}`));
  initSmufl();
  const widthSp = Number(option('width', '200'));
  const system = computeBothSystem(document, widthSp) ?? fail('the score has no tab view to preview');
  const drawn = draw(system, 10, 'preview');
  console.log(`→ score.gp, score.mnx.json, preview.png (${drawn})`);
}

/** A laid-out system as <name>.png in the run directory; its size. */
function draw(system: NonNullable<ReturnType<typeof computeBothSystem>>, pxPerSp: number, name: string) {
  const svg = renderSvgToString({ ...system, pxPerSp });
  const font = readFileSync(join(ROOT, 'public/smufl/Bravura.woff2')).toString('base64');
  const html = join(out, `${name}.html`);
  writeFileSync(html, `<!doctype html><meta charset="utf-8"><style>@font-face { font-family: 'Bravura'; src: url(data:font/woff2;base64,${font}) format('woff2'); }
html,body { margin:0; background:#fff; } :root { --font-family-sans: Georgia, serif; } svg { display:block; margin:12px; }</style>${svg}`);
  const size = (attr: string) => Math.ceil(Number(new RegExp(`\\b${attr}="([\\d.]+)"`).exec(svg)?.[1] ?? 0)) + 24;
  execFileSync(chromeBin(), [...TEST_BROWSER_FLAGS, '--headless', '--disable-gpu', '--no-sandbox', '--hide-scrollbars', '--default-background-color=ffffff',
    `--window-size=${size('width')},${size('height')}`, `--screenshot=${join(out, `${name}.png`)}`, html], { stdio: 'ignore' });
  unlinkSync(html);
  return `${size('width')}×${size('height')}`;
}

/** An edit of this run's score as a named version: only what it says it changes, or nothing is saved. */
async function checkpoint() {
  const editedPath = option('edited') ?? fail('--edited <file.mnx.json> is required');
  const name = option('name') ?? fail('--name <text> is required');
  // `none`: an edit outside the bars (a title), with --settings.
  const bars = option('bars') === 'none' ? [] : parseBars(option('bars')) ?? fail('--bars takes bars like 1,5-8, or none');
  const { pieceId, canonical } = readJson('piece.json');
  const { snapshot } = await (await api(`/pieces/${encodeURIComponent(pieceId)}`)).json();
  if (snapshot.piece.canonical_rendition_id !== canonical) fail('the score was saved since this run fetched it: fetch, and make the edit again on what is there now');
  const prepared = prepareCheckpoint({ before: readJson('score.mnx.json'), edited: JSON.parse(readFileSync(resolve(editedPath), 'utf8')), bars, name,
    recordings: snapshot.recordings, allow: { resize: flag('resize'), settings: flag('settings') } });
  writeFileSync(join(out, 'checkpoint.gp'), prepared.bytes);
  console.log(`changed bars: ${prepared.changed.join(' ') || 'none'}; storage check: ${prepared.check.verdict}`);
  prepared.problems.forEach(problem => console.log(`  ✗ ${problem}`));
  for (const { recording, bars: off } of prepared.stale) console.log(`STALE SYNC: "${recording}": performed bars ${off.join(' ')} no longer match it; write it again when the edits are done`);
  const shown = prepared.changed.length ? prepared.changed : bars;
  initSmufl();
  const system = shown.length ? computeBothSystem(barsAlone(prepared.document, shown.slice(0, 6)), 60 * Math.min(shown.length, 6)) : null;
  if (system) console.log(`→ checkpoint.png (bars ${shown.slice(0, 6).join(' ')}; ${draw(system, 9, 'checkpoint')})`);
  if (prepared.problems.length) fail('nothing saved: the checks above failed');
  if (!flag('write')) { console.log('dry run: nothing written (pass --write)'); return; }
  const filename = snapshot.renditions.find((r: { id: string }) => r.id === canonical)?.filename ?? 'score.gp';
  const body = checkpointBody(prepared, { revision: snapshot.piece.revision, derivedFrom: canonical, filename, name, sha256: createHash('sha256').update(prepared.bytes).digest('hex') });
  const response = await api(`/pieces/${encodeURIComponent(pieceId)}/renditions`, { method: 'POST', body: JSON.stringify(body) });
  const saved = await response.json();
  if (!response.ok) fail(`save refused (${response.status}): ${JSON.stringify(saved)}`);
  // Not carried into this run's files: score.json and any structure were made from the old bars, so the next step starts from a fetch.
  console.log(`saved "${name}": piece revision ${saved.snapshot.piece.revision}${saved.unchanged ? ' (unchanged)' : ''}. Fetch again before the next edit or sync.`);
}

/** A tab PDF read as drawn: its frets as a draft tab text, and — once a transcription is built
 *  here — every bar where that transcription's struck notes and the page's numbers differ. */
function pdf() {
  const file = resolve(option('pdf') ?? fail('--pdf <file> is required'));
  const run = (cmd: string, args: string[]) => {
    try { return execFileSync(cmd, args, { encoding: 'utf8', maxBuffer: 1 << 28 }); }
    catch (e) { fail(`${cmd} failed (poppler-utils): ${e instanceof Error ? e.message : e}`); }
  };
  const words = bboxPages(run('pdftotext', ['-bbox', file, '-']));
  const pages = words.map((w, i) => {
    const svg = run('pdftocairo', ['-svg', '-f', String(i + 1), '-l', String(i + 1), file, '-']);
    return { words: visibleWords(w, svg), lines: svgLines(svg) };
  });
  const bars = draftBars(pages);
  if (!bars.some(b => b.columns.length)) fail('no fret numbers found as text: a scanned PDF has none to read');
  const title = cleanTitle(/^Title:\s*(.+)$/m.exec(run('pdfinfo', [file]))?.[1]);
  writeFileSync(join(out, 'pdf.draft.tab.txt'), draftTabText(bars, { title, tuning: staffTuning(pages), tempo: pageTempo(pages) }));
  console.log(`${pages.length} pages, ${bars.length} bars, ${bars.reduce((n, b) => n + b.columns.length, 0)} fret columns → pdf.draft.tab.txt`);
  if (!existsSync(join(out, 'score.built.mnx.json'))) return;
  const built = readJson('score.built.mnx.json') as MnxStructure;
  if (built.global.measures.length !== bars.length) console.log(`  the transcription has ${built.global.measures.length} bars, the PDF ${bars.length}`);
  const differ = compareFrets(bars, built as never);
  console.log(`against score.built.mnx.json: ${bars.length - differ.length} of ${bars.length} bars strike the frets the page prints`);
  for (const d of differ) console.log(`  bar ${d.bar}: transcription only ${d.transcriptionOnly.join(' ') || '-'} · PDF only ${d.pdfOnly.join(' ') || '-'}`);
}

/** The piece, made from build's score.gp exactly as studio's New piece page makes one. */
async function create() {
  if (existsSync(join(out, 'piece.json'))) fail('piece.json exists: this run already has a piece');
  const bytes = readFileSync(join(out, 'score.gp'));
  const built = readJson('score.built.mnx.json') as MnxStructure;
  const { options } = readJson('score.storage.json');
  const title = built._x?.mnxLab?.work?.title ?? 'Untitled';
  const filename = `${title.replace(/[\\/\u0000-\u001f]/g, ' ').trim().slice(0, 240) || 'Untitled'}.gp`;
  console.log(`would create "${title}" from score.gp (${bytes.length} bytes) as ${filename}`);
  if (!flag('write')) { console.log('dry run: nothing written (pass --write)'); return; }
  const sha256 = createHash('sha256').update(bytes).digest('hex');
  const response = await api('/pieces', { method: 'POST', body: JSON.stringify({
    rendition: { filename, sha256, content: bytes.toString('base64'), producer_version: 'recording-align', producer_options: options },
    derived_tags: derivedLibraryTags(built) }) });
  const body = await response.json();
  if (!response.ok) fail(`create refused (${response.status}): ${JSON.stringify(body)}`);
  const pieceId = body.snapshot.piece.id;
  writeJson('piece.json', { pieceId, revision: body.snapshot.piece.revision, canonical: body.snapshot.piece.canonical_rendition_id, recording: null, origin });
  console.log(`created piece ${pieceId} r${body.snapshot.piece.revision}: ${origin}/studio/#/piece/${pieceId}`);
}

/** A YouTube recording on this run's piece; piece.json then names it, as `fetch` would. */
async function attach() {
  const piece = readJson('piece.json');
  const video = option('video') ?? fail('--video <YouTube url> is required');
  if (piece.recording) fail(`piece.json already names recording ${piece.recording.id}`);
  console.log(`would attach ${video} to piece ${piece.pieceId}`);
  if (!flag('write')) { console.log('dry run: nothing written (pass --write)'); return; }
  const live = await (await api(`/pieces/${encodeURIComponent(piece.pieceId)}`)).json();
  const id = `studio-${randomUUID()}`;
  const response = await api(`/pieces/${encodeURIComponent(piece.pieceId)}/recordings/${id}`, { method: 'PUT',
    body: JSON.stringify({ expected_revision: live.snapshot.piece.revision, name: option('name', 'Recording'), video, selectedId: null }) });
  const body = await response.json();
  if (!response.ok) fail(`attach refused (${response.status}): ${JSON.stringify(body)}`);
  const recording = body.snapshot.recordings.find((r: { id: string }) => r.id === id);
  writeJson('piece.json', { ...piece, revision: body.snapshot.piece.revision, recording });
  console.log(`attached recording ${id} (youtube ${recording.external_id}); piece revision ${body.snapshot.piece.revision}`);
}

/** The recording's tuning against the score's pitch, in cents: a player tuned off concert pitch (run 9:
 *  open E♭ at A=428, the score in open D — +52). The synth following the recording shifts by it. */
async function tuning() {
  const value = flag('clear') ? null : Number(option('cents') ?? fail('--cents <c> or --clear is required'));
  if (value !== null && !Number.isFinite(value)) fail('--cents takes a number of cents');
  const { pieceId, recording } = readJson('piece.json');
  if (!recording) fail('piece.json names no recording');
  // Not read from check.json: its tuning is the audio's against concert pitch, before any retune, and only
  // the nearest semitone's remainder — whether +52 or −48 is the score's question (its key fit), not the audio's.
  const stored = storedTuningCents(recording.provenance);
  console.log(`recording ${recording.id}: tuning ${stored === null ? 'unset' : `${stored} cents`} → ${value === null ? 'unset' : `${value} cents`}`);
  if (!flag('write')) { console.log('dry run: nothing written (pass --write)'); return; }
  const live = await (await api(`/pieces/${encodeURIComponent(pieceId)}`)).json();
  const row = live.snapshot.recordings.find((r: { id: string }) => r.id === recording.id) ?? fail('the recording is no longer on the piece');
  const response = await api(`/pieces/${encodeURIComponent(pieceId)}/recordings/${encodeURIComponent(row.id)}`, { method: 'PUT',
    body: JSON.stringify({ expected_revision: live.snapshot.piece.revision, name: row.name || 'Recording', tuningCents: value }) });
  const body = await response.json();
  if (!response.ok) fail(`write refused (${response.status}): ${JSON.stringify(body)}`);
  const saved = body.snapshot.recordings.find((r: { id: string }) => r.id === row.id);
  console.log(`written: piece revision ${body.snapshot.piece.revision}; tuning ${storedTuningCents(saved.provenance) ?? 'unset'}`);
}

/** The words lyrics.py heard, on the notes: each where the recording's sync says it is sung (lyricsPlace.ts).
 *  `--fix` takes {"<word number>": "replacement"} — hyphens split syllables, spaces make several words,
 *  "" drops one — for what the recogniser misheard. Writes nothing to the library: it prints the
 *  `checkpoint` that saves lyrics.mnx.json, which is the document read back from the .gp it would store. */
function lyrics() {
  const doc = readJson('score.mnx.json') as MnxStructure;
  const { recording } = readJson('piece.json');
  if (!recording?.syncpoints) fail('the recording has no sync: lyrics are placed by it, so sync it first');
  const heard = readJson('heard.json') as { words: { i: number; word: string; start: number; heardStart?: number; syllables: string[]; syllableStarts?: number[] }[] };
  if (heard.words.length && !heard.words[0].syllableStarts) fail('heard.json is from before syllable times: run lyrics.py hear again');
  const fixes: Record<string, string> = option('fix') ? JSON.parse(readFileSync(resolve(option('fix')!), 'utf8')) : {};
  const words = heard.words.flatMap(w => {
    if (!(String(w.i) in fixes)) return [{ start: w.start, syllables: w.syllables, starts: w.syllableStarts, label: w.syllables.join('-'), fixed: '' }];
    const replaced = fixes[String(w.i)].split(/\s+/).filter(Boolean);
    // A fix with as many syllables as were heard keeps their times ("out" → "hard"); otherwise they follow on.
    return replaced.map((text, k) => {
      const syllables = text.split('-');
      const starts = replaced.length === 1 && syllables.length === w.syllables.length ? w.syllableStarts : undefined;
      return { start: w.start + 0.12 * k, syllables, starts, label: text, fixed: w.word };
    });
  });
  for (const w of heard.words.filter(w => w.heardStart !== undefined && w.heardStart !== w.start))
    console.log(`  phrase start: "${w.word}" heard at ${w.heardStart!.toFixed(2)} s, the voice starts at ${w.start.toFixed(2)} s`);
  const passes = linearizePasses(doc), compiled = compilePerformance(doc, passes);
  if (!compiled.ok) fail(`the score does not compile: ${JSON.stringify(compiled.diagnostics)}`);
  const beatsOf = (segments: SyncSegments) => performedBarBeats(compiled.performance, compiled.writtenBarDurations, segments);
  const playing = playingSyncpoints({ syncpoints: JSON.parse(recording.syncpoints), syncSegments: storedSyncSegments(recording.provenance) }, beatsOf);
  const map = createRecordingSync(playing.syncpoints, compiled, passes);
  if (!map.ok) fail(`the sync does not read against this score: ${map.diagnostic.message}`);
  const bars = lyricSlotsByBarPlayed(doc, 0).map((onsets, ordinal) => onsets.map(onset => {
    const at = map.value.secondsAt({ ordinal, metricOffset: onset });
    return { ordinal, time: at.ok ? at.value : null };
  }));
  const placement = placeWords(words, bars);
  writeFileSync(join(out, 'lyrics.txt'), placement.text);
  const offsets = placement.placed.map(p => Math.abs(p.offset));
  console.log(`${placement.placed.length} of ${words.length} words placed; on their slot within ${(Math.max(0, ...offsets)).toFixed(2)} s (median ${(offsets.sort((a, b) => a - b)[offsets.length >> 1] ?? 0).toFixed(2)} s)`);
  for (const w of words.filter(w => w.fixed)) console.log(`  fixed: "${w.fixed}" → ${w.label}`);
  for (const p of placement.placed.filter(p => Math.abs(p.offset) > 0.25)) console.log(`  far from its note: ${words[p.word].label} at ${words[p.word].start.toFixed(2)} s, placed ${p.offset >= 0 ? '+' : ''}${p.offset.toFixed(2)} s`);
  for (const i of placement.unplaced) console.log(`  UNPLACED: ${words[i].label} at ${words[i].start.toFixed(2)} s (outside the synced music)`);
  const parsed = parseLyricText(doc, 0, placement.text);
  for (const d of parsed.diagnostics) console.log(`  ✗ bar played ${d.played ?? '?'}: ${d.message}`);
  if (parsed.diagnostics.length) fail('the lyric parser refuses lyrics.txt: nothing more written');
  let sung = doc;
  for (const op of lyricPlanOps(planLyricEdits(doc, 0, parsed))) sung = applyOp(sung, op);
  // Saved as the .gp reads back, so the check sees no gain it did not write (a syllable's place in its word).
  const stored = upgradeTabExtension(importGuitarProCleanRoom(checkStorage(sung).bytes) as unknown as MnxStructure);
  writeJson('lyrics.mnx.json', stored);
  const changed = stored.parts[0]!.measures!.flatMap((m, i) => JSON.stringify(m) !== JSON.stringify(doc.parts[0]!.measures![i]) ? [i + 1] : []);
  console.log(`rows: ${parsed.lines.map(l => `${l.lineId} (${l.syllables.size} syllables)`).join(', ')}; → lyrics.txt, lyrics.mnx.json`);
  console.log(`save with: checkpoint --edited ${join(out, 'lyrics.mnx.json')} --bars ${changed.join(',') || 'none'} --settings --name "Lyrics" [--write]`);
}

/** The stored segment sync as fetched, with each performed bar's beats and written number (score.json). */
function storedSegments() {
  const { recording } = readJson('piece.json');
  const doc = storedSyncSegments(recording?.provenance) ?? fail('the recording has no segment sync to redraw (an imported sync, or none): write one with `sync` first');
  const s = readJson('score.json'), unit = doc.beat[0] / doc.beat[1];
  return { doc, barBeats: s.measures.map((m: { metricDuration: number }) => m.metricDuration / unit) as number[], written: s.order as number[], recording };
}

function segmentsCommand() {
  const { doc, barBeats, written, recording } = storedSegments();
  const rows = describeSegments(doc, barBeats, written);
  const window = option('onsets');
  if (window !== undefined) {
    const m = /^(\d+(?:\.\d+)?)-(\d+(?:\.\d+)?)$/.exec(window) ?? fail('--onsets takes a window of seconds: 113.5-121');
    const from = Number(m[1]), to = Number(m[2]);
    if (!(from < to)) fail('--onsets: the window must run forwards');
    // Each heard chord with the stored segment it falls in, and where a line already sits on it.
    for (const chord of chordOnsets(heardNotes(recording.provenance), from, to)) {
      const row = rows.findLast(r => r.start <= chord.start + 1e-9);
      const line = rows.find(r => Math.abs(r.start - chord.start) <= 0.05);
      console.log(`${chord.start.toFixed(2).padStart(8)}  ${chord.pitches.map(pitchName).join(' ').padEnd(24)}  ${row ? `in ${row.index} "${row.name}"` : 'before the sync'}${line ? `  ← line ${line.index}` : ''}`);
    }
    return;
  }
  for (const row of rows)
    console.log(`${String(row.index).padStart(4)}  ${row.start.toFixed(2).padStart(7)}–${row.end === null ? '   open' : row.end.toFixed(2).padStart(7)}  ${String(row.beats ?? '?').padStart(2)} beats  played ${row.played}, bar ${row.bar} beat ${row.beat}  "${row.name}"`);
}

/** Segments --segments a-b replaced by --pieces beats@start,…: checked as the player would play it, and
 *  written with --write only if that passes, against the same score and sync the run fetched. */
async function resegmentCommand() {
  const span = parseSpan(option('segments')) ?? fail('--segments takes a segment number or range from `segments`: 58-59');
  const pieces = parsePieces(option('pieces')) ?? fail('--pieces takes beats@seconds, comma-separated: 1@117.56,1@118.32,3@119.08');
  const { doc, barBeats, written, recording } = storedSegments();
  const result = resegment(doc, barBeats, written, span[0], span[1], pieces);
  if (!result.ok) fail(result.message);
  const value = result.value;
  const syncpoints = syncpointsFromSegments(value, barBeats);
  if (!syncpoints || !decodeRecordingSync(syncpoints).ok) fail('the redrawn segments do not make sync points');
  const was = describeSegments(doc, barBeats, written).slice(span[0], span[1] + 1);
  console.log(`was: ${was.map(r => `"${r.name}" ${r.beats} from ${r.start.toFixed(2)}`).join(', ')}; ends ${doc.cuts[span[1] + 1].toFixed(2)}`);
  console.log(`now: ${result.names.map((name, i) => `"${name}" ${pieces[i].beats} from ${pieces[i].start.toFixed(2)}`).join(', ')}`);
  const heard = heardNotes(recording.provenance), document = readJson('score.mnx.json');
  const before = verifySync({ document, sync: { syncpoints: JSON.parse(recording.syncpoints), syncSegments: doc }, heard, mediaSeconds: mediaSeconds() });
  const after = verifySync({ document, sync: { syncpoints, syncSegments: value }, heard, mediaSeconds: mediaSeconds() });
  console.log(`before: ${verdictLines(before)[0]}`);
  verdictLines(after).forEach((line, i) => console.log(i ? line : `after:  ${line}`));
  writeJson('verify.json', after);
  if (!flag('write')) { console.log('dry run: nothing written (pass --write)'); return; }
  if (!after.ok) fail('not written: the redrawn sync does not verify');
  const { pieceId, canonical } = readJson('piece.json');
  const live = await (await api(`/pieces/${encodeURIComponent(pieceId)}`)).json();
  const row = live.snapshot.recordings.find((r: { id: string }) => r.id === recording.id) ?? fail('the recording is no longer on the piece');
  if (live.snapshot.piece.canonical_rendition_id !== canonical || row.syncpoints !== recording.syncpoints)
    fail('the score or this sync changed since the run fetched it: fetch, score, and redraw on what is there now');
  const response = await api(`/pieces/${encodeURIComponent(pieceId)}/recordings/${encodeURIComponent(row.id)}`, { method: 'PUT',
    body: JSON.stringify({ expected_revision: live.snapshot.piece.revision, name: row.name || 'Recording', rawSync: { format: SYNC_SEGMENTS_FORMAT, segments: value, syncpoints } }) });
  const body = await response.json();
  if (!response.ok) fail(`write refused (${response.status}): ${JSON.stringify(body)}`);
  const stored = body.snapshot.recordings.find((r: { id: string }) => r.id === row.id);
  console.log(`written: piece revision ${body.snapshot.piece.revision}; ${storedSyncSegments(stored.provenance)!.segments.length} segments. Fetch again before the next edit or sync.`);
  verdictLines(verifySync({ document, sync: { syncpoints: JSON.parse(stored.syncpoints), syncSegments: storedSyncSegments(stored.provenance) }, heard, mediaSeconds: mediaSeconds() })).forEach(line => console.log(`stored: ${line}`));
}

/** The library's pieces a query names, read page by page (the list's cursor is `after`). */
async function pieces() {
  const all: LibraryPiece[] = [];
  for (let after: string | null = ''; after !== null;) {
    const response = await api(`/pieces?sort=title${after ? `&after=${encodeURIComponent(after)}` : ''}`);
    if (!response.ok) fail(`the library's list: ${response.status}`);
    const page = await response.json() as { pieces: LibraryPiece[]; next: string | null };
    all.push(...page.pieces);
    if (page.next === after) fail('the library\'s list did not move on');
    after = page.next;
  }
  const query = option('query') ?? '';
  const found = piecesMatching(all, query);
  for (const p of found) console.log(`${p.id}  ${p.title ?? '(untitled)'}${p.artist ? ` — ${p.artist}` : ''}  r${p.revision ?? '?'}`);
  console.log(`${found.length} of ${all.length} pieces${query ? ` match "${query}"` : ''}`);
}

const commands: Record<string, () => unknown> = { pieces, fetch: fetchPiece, score, audio, sync, verify, checkpoint, build, create, attach, tuning, pdf, lyrics, segments: segmentsCommand, resegment: resegmentCommand };
if (!commands[command]) fail(`unknown command ${command ?? '(none)'}; one of ${Object.keys(commands).join(', ')}`);
await commands[command]();
