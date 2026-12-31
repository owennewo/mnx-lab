/**
 * An absolute beginner, followed: the song goes at 100 bpm, the follower has been told 100, and they
 * play at 5 to 50, slow then fast then slow. What the follower tracks and what it does not.
 *
 *   npx vite-node --config vitest.config.ts experiments/performance-follower/beginner.ts -- run steady|swing|fumble <told bpm> <passage id or score.mnx.json> > runs.jsonl
 *   … -- table runs.jsonl …
 *   … -- audio <passage id>      the same player on the synth, through the real note detector
 *
 * The follower and the cursor are the page's own (ScoreFollower, CursorMotion). The player and
 * the listener are made up.
 */
import { readFileSync } from 'node:fs';
import { compilePerformance } from '../../src/audio/performance.ts';
import type { Estimate, HeardNote } from '../../src/follow/contract.ts';
import type { FollowerOptions } from '../../src/follow/follower.ts';
import { ScoreFollower } from '../../src/follow/scoreFollower.ts';
import type { MnxStructure } from '../../src/model/mnx.ts';
import { CursorMotion } from '../../src/playalong/motion.ts';
import { PASSAGES } from '../../src/playalong/passages.ts';
import { makeTimeline, type Timeline } from '../../src/playalong/timeline.ts';
import { random } from './scenarios.ts';

const SONG = 100, DELAY = 0.4, LEAD = 1.5;
/** As much of each score as fits: beats, and seconds. */
const LENGTH = 48, SECONDS = 120;
export interface Piece { name: string; timeline: Timeline; document: MnxStructure }
export interface Strike { time: number; beat: number; notes: readonly { midi: number; id: string }[]; /** Where the player will be next. */ next: number; /** Not what is written. */ wrong?: boolean }
type Pace = (beat: number) => number;
type Random = () => number;

function piece(name: string, document: MnxStructure): Piece {
  const compiled = compilePerformance(document);
  if (!compiled.ok) throw new Error(`${name}: no performance`);
  const made = makeTimeline(document, compiled.performance);
  if (!made.ok) throw new Error(`${name}: ${made.message}`);
  return { name, timeline: made.timeline, document };
}

/** One tempo for each place: how a beginner's speed comes and goes. All between 5 and 50. */
const between = (r: Random, a: number, b: number) => a * (b / a) ** r();
const PACES: Record<string, (r: Random) => Pace> = {
  // A few beats that come easily, a few that do not.
  'slow and fast stretches': r => { const ends: number[] = [], bpm: number[] = []; let at = 0, fast = r() < 0.5; while (at < 400) { at += 2 + Math.floor(r() * 5); ends.push(at); bpm.push(fast ? between(r, 30, 50) : between(r, 5, 15)); fast = !fast; } return b => bpm[ends.findIndex(e => e > b)]!; },
  'drifting up and down': r => { const phase = r() * 6.28; return b => Math.sqrt(250) * Math.sqrt(10) ** Math.sin(phase + b * 2 * Math.PI / 16); },
  'every gap different': r => { const memo = new Map<number, number>(); return b => { if (!memo.has(b)) memo.set(b, between(r, 5, 50)); return memo.get(b)!; }; },
  '50, but stuck before each bar': () => b => b % 4 >= 3 ? 7 : 50,
};

function perform({ timeline }: Piece, pace: Pace, rand: Random, fumbles: boolean): Strike[] {
  const onsets: { beat: number; notes: { midi: number; id: string }[] }[] = [];
  for (const n of timeline.notes) { if (n.faint) continue; const last = onsets.at(-1); if (last && n.beat - last.beat < 0.02) last.notes.push(n); else onsets.push({ beat: n.beat, notes: [n] }); }
  const out: Strike[] = []; let time = LEAD, replays = 0;
  for (let i = 0; i < onsets.length && onsets[i]!.beat < LENGTH && time < SECONDS; i++) {
    const { beat, notes } = onsets[i]!, next = onsets[i + 1]?.beat ?? timeline.end, gap = (next - beat) * 60 / pace(beat);
    // A wrong fret, noticed and put right.
    if (fumbles && rand() < 0.08) { out.push({ time, beat, next: beat, wrong: true, notes: notes.map(n => ({ midi: n.midi + (rand() < 0.5 ? 1 : 2), id: '' })) }); time += 0.6 + rand() * 1.5; }
    out.push({ time, beat, next, notes });
    time += gap;
    // Goes back to the start of the bar to have another go.
    const bar = timeline.bars.findLast(b => b.from <= beat + 0.01)!;
    if (fumbles && beat > bar.from + 0.9 && replays < 6 && rand() < 0.05) { replays++; const to = onsets.findIndex(o => o.beat >= bar.from - 0.01); out.at(-1)!.next = onsets[to]!.beat; time += 1; i = to - 1; }
  }
  return out;
}
/** What the listener makes of it: one note in ten unheard, times out by a few hundredths, and a note nobody played now and then. */
function listen(strikes: Strike[], rand: Random, perfect = false): HeardNote[] {
  const heard: HeardNote[] = [], end = strikes.at(-1)!.time + 3, pitches = strikes.flatMap(s => s.notes.map(n => n.midi));
  for (const s of strikes) for (const n of s.notes) if (perfect || rand() >= 0.1) heard.push({ time: s.time + (perfect ? 0 : (rand() - 0.5) * 0.06), midi: n.midi });
  if (!perfect) for (let t = -Math.log(1 - rand()) * 15; t < end; t -= Math.log(1 - rand()) * 15) heard.push({ time: t, midi: pitches[Math.floor(rand() * pitches.length)]! });
  return heard.sort((a, b) => a.time - b.time);
}

export interface Result { right: number; /** Within a beat of there. */ near: number; ahead: number; behind: number; lost: number; jumps: number; stopped: number; sureWrong: number; heard: number; missed: number; firstLost: number; minutes: number; /** Median beats ahead (+) or behind, while off the note. */ off: number; }
interface Trace { time: number; from: number; to: number; cursor: number; best: number; stopped: number }

/** The page's follower and cursor, told `told` bpm. */
export function run({ timeline }: Piece, strikes: Strike[], heard: HeardNote[], told: number, options?: Partial<FollowerOptions>, trace?: Trace[]): Result {
  const follower = new ScoreFollower({ score: timeline, from: 0, bpm: told }, options), cursor = new CursorMotion(0);
  const dt = 1 / 30, end = strikes.at(-1)!.time + 1, marks = new Map<string, string>();
  let given = 0, at = -1, n = 0, right = 0, near = 0, ahead = 0, behind = 0, lost = 0, jumps = 0, stopped = 0, sureWrong = 0, firstLost = Infinity, lostFor = 0, told_ = 0; const offs: number[] = [];
  let estimate: Estimate | null = null;
  for (let k = 1; k * dt < end; k++) {
    const now = k * dt, until = now - DELAY;
    if (until > told_ + 0.04) {
      told_ = until; const fresh: HeardNote[] = [];
      while (given < heard.length && heard[given]!.time < until) fresh.push(heard[given++]!);
      estimate = follower.hear(until, fresh); cursor.receive(estimate);
      for (const m of estimate.notes) marks.set(m.id, m.result);
    }
    cursor.frame(now, dt); cursor.beat = Math.min(timeline.end, Math.max(0, cursor.beat));
    while (at + 1 < strikes.length && strikes[at + 1]!.time <= now) at++;
    if (at < 0 || !estimate) continue;
    // Between the note played last and the one they are looking for, give or take a third of a beat; the note just played may not have been heard yet.
    const s = strikes[at]!, from = Math.min(s.beat, s.next), to = Math.max(s.beat, s.next), b = cursor.beat;
    const settling = now - s.time < 1 && at > 0 ? strikes[at - 1]!.beat : from;
    const low = Math.min(from, settling) - 0.35, high = to + 0.35, off = b > high ? b - to : b < low ? b - from : 0;
    n++; if (cursor.jumped) jumps++; if (cursor.stopped > 0.5) stopped++;
    if (off === 0) right++; else { offs.push(off); if (off > 0) ahead++; else behind++; }
    if (Math.abs(off) <= 0.65) near++;
    if (Math.abs(off) > 4) { lost++; lostFor += dt; if (lostFor > 2 && firstLost === Infinity) firstLost = now - 2 - LEAD; } else lostFor = 0;
    const p = estimate.places[0]; if (p && p.probability > 0.6 && p.to - p.from < 2 && (p.beat > to + 1 || p.beat < low - 1)) sureWrong++;
    if (trace && k % 3 === 0) trace.push({ time: now - LEAD, from: s.beat, to: s.next, cursor: b, best: p?.beat ?? 0, stopped: estimate.stopped });
  }
  const ids = new Set(strikes.filter(s => !s.wrong).flatMap(s => s.notes.map(x => x.id))), share = (r: string) => [...ids].filter(i => marks.get(i) === r).length / ids.size;
  offs.sort((a, b) => a - b); const minutes = (end - LEAD) / 60;
  return { right: right / n, near: near / n, ahead: ahead / n, behind: behind / n, lost: lost / n, jumps: jumps / minutes, stopped: stopped / n, sureWrong: sureWrong / n, heard: share('heard'), missed: share('missed'), firstLost, minutes, off: offs[offs.length >> 1] ?? 0 };
}

const mean = (a: number[]) => a.reduce((x, y) => x + y, 0) / a.length, middle = (a: number[]) => [...a].sort((x, y) => x - y)[a.length >> 1]!;
const pc = (x: number) => `${Math.round(100 * x)}%`.padStart(5);
const head = 'on note  in a beat  ahead behind  >bar off  sure+wrong  jumps/min  "stopped"  heard missed  first lost   usual error';
const line = (r: Result[]) => { const m = (f: (x: Result) => number) => mean(r.map(f)), never = r.filter(x => x.firstLost === Infinity).length, first = middle(r.map(x => x.firstLost));
  return `${pc(m(x => x.right))}      ${pc(m(x => x.near))}   ${pc(m(x => x.ahead))} ${pc(m(x => x.behind))}   ${pc(m(x => x.lost))}     ${pc(m(x => x.sureWrong))}      ${m(x => x.jumps).toFixed(1).padStart(5)}      ${pc(m(x => x.stopped))}    ${pc(m(x => x.heard))} ${pc(m(x => x.missed))}   ${first === Infinity ? 'never' : `${first.toFixed(0)} s`} (${never}/${r.length} never)   ${m(x => x.off).toFixed(1)}`; };
const SEEDS = [1, 2, 3];

// One process per score and test keeps this to about a minute: each prints its runs, and `table` adds them up.
const args = process.argv.slice(2).filter(a => a !== '--');
/** To see whether the range of tempos is the cause: the same follower, believing in any from 1/20 of the one it was told to 20 times it. */
const WIDE: Partial<FollowerOptions> = { tempi: 41, tempoStep: 0.15, startSpread: 1 };
const STEADY = [5, 10, 15, 20, 25, 30, 35, 40, 50, 60, 70, 80, 100];
async function load(name: string): Promise<Piece> {
  const passage = PASSAGES.find(x => x.id === name);
  return passage ? piece(name, await passage.load()) : piece(name.split('/').at(-1)!.replace('.mnx.json', ''), JSON.parse(readFileSync(name, 'utf8')));
}
if (args[0] === 'run') {
  const [, test, told, score, wide] = args as [string, string, string, string, string?], p = await load(score);
  const cases: [string, (r: Random) => Pace, boolean, boolean][] = test === 'steady' ? STEADY.filter(b => told === '100' || b <= 50).map(b => [String(b), () => () => b, false, false])
    : test === 'fumble' ? Object.entries(PACES).map(([n, f]) => [n, f, true, false])
    : [...Object.entries(PACES).map(([n, f]): [string, (r: Random) => Pace, boolean, boolean] => [n, f, false, false]), ['  the first, heard perfectly', Object.values(PACES)[0]!, false, true]];
  for (const [name, pace, fumbles, perfect] of cases) for (const seed of SEEDS) {
    const r = random(seed), strikes = perform(p, pace(r), r, fumbles);
    console.log(JSON.stringify({ test: test + (wide ? ', any tempo from a twentieth' : ''), told, name, score: p.name, ...run(p, strikes, listen(strikes, r, perfect), +told, wide ? WIDE : undefined) }));
  }
} else if (args[0] === 'trace') {
  const [, told, score, seed] = args as [string, string, string, string], p = await load(score), r = random(+seed), strikes = perform(p, Object.values(PACES)[0]!(r), r, false), trace: Trace[] = [];
  run(p, strikes, listen(strikes, r), +told, undefined, trace); console.log(JSON.stringify(trace));
} else if (args[0] === 'audio') {
  // The same player on mnx-lab's synth, through the page's note detector: how much is heard, and how the following compares with the made-up listener's.
  const { createChain, NoteSpectrogram } = await import('@effetune/dsp'), { OnsetDetector } = await import('../../src/audio/noteOnsets.ts'), { performanceToStream } = await import('../../src/audio/contractStream.ts'), { hostSetup } = await import('../../src/audio/hostSetup.ts'), { render } = await import('../../synth/web/host/node.js');
  const p = await load(args[1]!), compiled = compilePerformance(p.document); if (!compiled.ok) throw new Error('no performance');
  const routed = hostSetup(compiled.performance, p.document), written = performanceToStream(compiled.performance, { partOf: routed.partOf, document: p.document }).notes, RATE = 48000;
  const chain = await createChain([new NoteSpectrogram({ minimumMidi: 33, maximumMidi: 90 })]);
  for (const [name, pace] of [['20', () => () => 20], ['swinging', Object.values(PACES)[0]!]] as [string, (r: Random) => Pace][]) {
    const r = random(1), strikes = perform(p, pace(r), r, false).filter(s => s.time < 60), seconds = 62;
    const notes = strikes.flatMap(s => written.filter(n => Math.abs(n.at * p.timeline.bpm / 60 - s.beat) < 0.02).map(n => ({ ...n, id: `${n.id}`, at: s.time, duration: Math.min(8, n.duration * p.timeline.bpm / pace(random(1))(s.beat)) })));
    const { audio: [left, right] } = render({ setup: routed.setup, notes, seconds, rate: RATE }), onsets = new OnsetDetector(), heard: HeardNote[] = [];
    await chain.process([Float32Array.from(left, (v, i) => (v + right[i]!) * 0.5)], { sampleRate: RATE, onTelemetry: frame => { if (frame.kind === 'noteSpectrogram') heard.push(...onsets.push({ time: frame.timeSeconds, levels: frame.levels, volumeDb: frame.volumeDb })); } });
    const played = strikes.flatMap(s => s.notes.map(n => ({ time: s.time, midi: n.midi }))), near = (a: HeardNote, b: HeardNote) => a.midi === b.midi && Math.abs(a.time - b.time) < 0.08;
    console.log(`${p.name}, ${name}: ${played.length} played, ${pc(played.filter(a => heard.some(b => near(a, b))).length / played.length)} heard, ${heard.filter(b => !played.some(a => near(a, b))).length} heard that were not played, in 60 s`);
    for (const told of [100, 25]) { console.log(`  told ${told}   ${head}`); console.log(`  synth      ${line([run(p, strikes, heard, told)])}`); console.log(`  made up    ${line([run(p, strikes, listen(strikes, random(9)), told)])}`); }
  }
  chain.close();
} else if (args[0] === 'table') {
  const rows = args.slice(1).flatMap(f => readFileSync(f, 'utf8').split('\n').filter(l => l.startsWith('{')).map(l => JSON.parse(l, (k, v) => (k === 'firstLost' && v === null ? Infinity : v)))) as (Result & { test: string; told: string; name: string; score: string })[];
  for (const key of new Set(rows.map(r => `${r.test}, told ${r.told}`))) {
    const mine = rows.filter(r => `${r.test}, told ${r.told}` === key);
    console.log(`\n${key.toUpperCase()}\n${''.padEnd(32)}${head}`);
    for (const name of new Set(mine.map(r => r.name))) console.log(`${name.padEnd(32)}${line(mine.filter(r => r.name === name))}`);
    for (const score of new Set(mine.map(r => r.score))) console.log(`${`  all, ${score}`.slice(0, 31).padEnd(32)}${line(mine.filter(r => r.score === score))}`);
  }
}
