/**
 * What a take could be scored on, and what a good one scores through today's listener and follower: raw metrics, before any stars.
 *
 *   V='npx vite-node --config vitest.config.ts experiments/performance-follower/scoring.ts --'
 *   $V recordings <piece> …            library recordings: as played, spoilt by known amounts, another piece's sound
 *   $V players <passage or .mnx.json> …   made-up players of every ability (players.ts)
 *   $V performance <log.json> …        what was saved from Follow (npm run performances)
 */
import { readFileSync } from 'node:fs';
import { barAt, type FollowScore, type HeardNote } from '../../src/follow/contract.ts';
import { hearAgain, type PerformanceLog } from '../../src/follow/performanceLog.ts';
import { TrackingFollower } from '../../src/follow/trackingFollower.ts';
import { PASSAGES } from '../../src/playalong/passages.ts';
import { ABILITIES, HEARING, listen, perform, piece } from './players.ts';
import { PIECES, interrupted, loadHeard, loadPiece, random, sloppy, straight, type Piece } from './scenarios.ts';

const middle = (a: number[], share = 0.5) => a.length ? [...a].sort((x, y) => x - y)[Math.min(a.length - 1, Math.floor(a.length * share))]! : NaN;
interface Pair { id: string; at: number }
interface Raw {
  /** Written notes from the first heard to the last; the share heard; the share of heard ones that were written; the same for chords (half their notes). */
  notes: number; recall: number; precision: number; f1: number; chords: number;
  /** Of notes heard and not written there: an overtone or octave of one that was, the same one again, a fret or two off, anything else. */
  ghosts: number; again: number; near: number; other: number;
  /** Share of the piece between the first bar and the last. */
  reached: number;
  /** Usual and 90th percentile distance, in ms, from where their own tempo around it puts a chord; share within 0.1 of a beat. */
  late: number; late90: number; onBeat: number;
  /** Their own tempo; how far a bar usually is from it, and one in ten; share of bars within 10%. */
  bpm: number; sway: number; sway90: number; even: number;
  /** A minute: waits, and goings back. */
  stops: number; backs: number;
  /** Shares of bars with fewer than half, and four fifths, of their notes heard. */
  bars50: number; bars80: number;
}

export function rawMetrics(score: FollowScore, heard: readonly HeardNote[], pairs: readonly Pair[]): Raw | null {
  const written = new Map(score.notes.map(n => [n.id, n])), got = new Set(pairs.map(p => p.id)), beats = pairs.map(p => written.get(p.id)!.beat);
  if (pairs.length < 8) return null;
  const from = Math.min(...beats), to = Math.max(...beats), due = score.notes.filter(n => !n.faint && n.beat >= from - 0.01 && n.beat <= to + 0.01);
  const first = Math.min(...pairs.map(p => p.at)), last = Math.max(...pairs.map(p => p.at)), used = new Set(pairs.map(p => `${p.at}:${written.get(p.id)!.midi}`));
  const mine = heard.filter(n => n.time >= first - 0.1 && n.time <= last + 0.1), extra = mine.filter(n => !used.has(`${n.time}:${n.midi}`));
  const struck = [...new Map(pairs.map(p => [`${p.at}:${written.get(p.id)!.midi}`, { at: p.at, midi: written.get(p.id)!.midi }])).values()];
  const kind = { ghosts: 0, again: 0, near: 0, other: 0 };
  for (const n of extra) {
    const by = struck.filter(s => s.at > n.time - 1.5 && s.at < n.time + 0.15).map(s => n.midi - s.midi);
    kind[by.includes(0) ? 'again' : by.some(d => [12, 19, 24, 28, 31, -12].includes(d)) ? 'ghosts' : struck.some(s => Math.abs(s.at - n.time) < 0.3 && Math.abs(s.midi - n.midi) <= 2) ? 'near' : 'other']++;
  }
  // Chords in the order played, each at the middle of its notes' times.
  const seq: { beat: number; at: number; times: number[] }[] = [];
  for (const p of [...pairs].sort((a, b) => a.at - b.at)) {
    const beat = written.get(p.id)!.beat, l = seq.findLast(s => Math.abs(s.beat - beat) < 0.02 && p.at - s.at < 0.4);
    if (l) { l.times.push(p.at); l.at = middle(l.times); } else seq.push({ beat, at: p.at, times: [p.at] });
  }
  const runs: (typeof seq)[] = [[]]; let stops = 0, backs = 0;
  const pace = middle(seq.slice(1).flatMap((s, i) => { const d = s.beat - seq[i]!.beat, t = s.at - seq[i]!.at; return d > 0.2 && t > 0 ? [t / d] : []; }));
  seq.forEach((s, i) => {
    const p = seq[i - 1];
    if (p) { const gap = s.at - p.at, back = s.beat < p.beat - 0.6, wait = gap > 1.2 + 2 * Math.max(0, s.beat - p.beat) * pace; if (back) backs++; else if (wait) stops++; if (back || wait) runs.push([]); }
    runs.at(-1)!.push(s);
  });
  const fit = (pts: typeof seq) => { const n = pts.length, mb = pts.reduce((a, p) => a + p.beat, 0) / n, mt = pts.reduce((a, p) => a + p.at, 0) / n, sxx = pts.reduce((a, p) => a + (p.beat - mb) ** 2, 0); if (n < 3 || sxx < 0.2) return null; const slope = pts.reduce((a, p) => a + (p.beat - mb) * (p.at - mt), 0) / sxx; return { slope, at: (b: number) => mt + slope * (b - mb) }; };
  const late: number[] = [], share: number[] = [];
  for (const r of runs) for (const s of r) { const f = fit(r.filter(x => x !== s && Math.abs(x.beat - s.beat) <= 2)); if (f && f.slope > 0) { late.push(1000 * Math.abs(s.at - f.at(s.beat))); share.push(Math.abs(s.at - f.at(s.beat)) / f.slope); } }
  const tempi: number[] = [];
  for (const r of runs) for (const b of score.bars) { const pts = r.filter(x => x.beat >= b.from - 0.01 && x.beat <= b.to + 0.01), f = pts.length > 2 && pts.at(-1)!.beat - pts[0]!.beat >= 0.5 * (b.to - b.from) ? fit(pts) : null; if (f && f.slope > 0) tempi.push(60 / f.slope); }
  const bpm = middle(tempi), sway = tempi.map(t => Math.abs(Math.log(t / bpm)));
  const chords = new Map<number, boolean[]>(), bars = new Map<number, boolean[]>();
  for (const n of due) { const c = Math.round(n.beat * 48), b = barAt(score.bars, n.beat); (chords.get(c) ?? chords.set(c, []).get(c)!).push(got.has(n.id)); (bars.get(b) ?? bars.set(b, []).get(b)!).push(got.has(n.id)); }
  const part = (a: boolean[]) => a.filter(Boolean).length / a.length, of = <T>(a: readonly T[], ok: (x: T) => boolean) => a.filter(ok).length / a.length;
  const recall = of(due, n => got.has(n.id)), precision = 1 - extra.length / mine.length, minutes = (last - first) / 60;
  return { notes: due.length, recall, precision, f1: 2 * recall * precision / (recall + precision), chords: of([...chords.values()], c => part(c) >= 0.5),
    ghosts: kind.ghosts / mine.length, again: kind.again / mine.length, near: kind.near / mine.length, other: kind.other / mine.length,
    reached: (to - from) / score.end, late: middle(late), late90: middle(late, 0.9), onBeat: of(share, x => x <= 0.1), bpm, sway: Math.exp(middle(sway)) - 1, sway90: Math.exp(middle(sway, 0.9)) - 1, even: of(sway, x => x <= Math.log(1.1)),
    stops: stops / minutes, backs: backs / minutes, bars50: of([...bars.values()], b => part(b) < 0.5), bars80: of([...bars.values()], b => part(b) < 0.8) };
}
/** Every time a note was marked heard by the page's follower: a note played twice is here twice. */
function followed(score: FollowScore, heard: readonly HeardNote[], bpm: number, end: number): Pair[] {
  const f = new TrackingFollower({ score, from: 0, bpm }), pairs: Pair[] = []; let next = 0;
  for (let until = 0.05; until < end; until += 0.05) { const fresh: HeardNote[] = []; while (next < heard.length && heard[next]!.time < until) fresh.push(heard[next++]!); for (const n of f.hear(until, fresh).notes) if (n.at !== undefined) pairs.push({ id: n.id, at: n.at }); }
  return pairs;
}
/** The most hindsight could do: each written note against the nearest of its pitch to where the piece's sync puts it, within `near` seconds. */
function known(p: Piece, score: FollowScore, heard: readonly HeardNote[], near = 0.2): Pair[] {
  const free = new Set(heard), pairs: Pair[] = [];
  for (const n of score.notes) {
    const i = p.lines.findLastIndex(l => l[1] <= n.beat + 1e-6), a = p.lines[i], b = p.lines[i + 1]; if (!a || !b) continue;
    const at = a[0] + (b[0] - a[0]) * (n.beat - a[1]) / (b[1] - a[1]); let best: HeardNote | null = null;
    for (const h of free) if (h.midi === n.midi && Math.abs(h.time - at) <= (best ? Math.abs(best.time - at) : near)) best = h;
    if (best) { free.delete(best); pairs.push({ id: n.id, at: best.time }); }
  }
  return pairs;
}
const pc = (x: number) => (Number.isFinite(x) ? `${Math.round(100 * x)}%` : '-').padStart(5), num = (x: number, d = 0) => (Number.isFinite(x) ? x.toFixed(d) : '-').padStart(5);
const HEAD = `${''.padEnd(46)}notes recal preci    f1 chord |ghost again  near other | reach | ms   ms90 onbt | bpm   sway sw90  even | stop  back /min | b<50 b<80`;
const say = (name: string, r: Raw | null) => console.log(name.padEnd(46) + (r ? `${num(r.notes)} ${pc(r.recall)} ${pc(r.precision)} ${pc(r.f1)} ${pc(r.chords)} |${pc(r.ghosts)} ${pc(r.again)} ${pc(r.near)} ${pc(r.other)} | ${pc(r.reached)} |${num(r.late)} ${num(r.late90)} ${pc(r.onBeat)} |${num(r.bpm)} ${pc(r.sway)} ${pc(r.sway90)} ${pc(r.even)} |${num(r.stops, 1)} ${num(r.backs, 1)}     | ${pc(r.bars50)} ${pc(r.bars80)}` : ' too little was heard'));

const [mode, ...names] = process.argv.slice(2).filter(a => a !== '--');
if (mode) console.log(HEAD);
if (mode === 'recordings') for (const name of names) {
  const p = loadPiece(name), heard = loadHeard(name, 'jit-mpe'), { bars, notes } = p.score, end = bars.at(-1)!, over = p.lines.at(-1)![0];
  const score: FollowScore = { notes: notes.map((n, i) => ({ id: String(i), beat: n.beat, midi: n.midi, duration: 0.5 })), bars: bars.slice(1).map((to, i) => ({ from: bars[i]!, to })), end, tempo: [{ beat: 0, scale: 1 }] };
  const as = straight(p, heard).heard, one = (test: string, h: HeardNote[], bpm = p.marked, until = over) => say(`${name}: ${test}`, rawMetrics(score, h, followed(score, h, bpm, until)));
  say(`${name}: as played, by its sync`, rawMetrics(score, as, known(p, score, as)));
  one('as played', as); one('told half the speed', as, p.played / 2);
  for (const [missed, wrong] of [[0.1, 0], [0.2, 0], [0.4, 0], [0, 0.1], [0, 0.2], [0, 0.4], [0.2, 0.2]] as const) one(`${100 * missed}% left out, ${100 * wrong}% wrong`, sloppy(as, missed, wrong, 15));
  for (const [test, back, pause, seed] of [['stops of 4 s', null, 4, 7], ['replays from a bar back', 1, 1.5, 8]] as const) { const t = interrupted(p, heard, back, pause, seed); one(test, t.heard, p.marked, t.end); }
  const other = PIECES[(PIECES.indexOf(name as typeof PIECES[number]) + 1) % PIECES.length]!;
  one(`the sound of ${other}`, loadHeard(other, 'jit-mpe').filter(n => n.time < over));
}
if (mode === 'players') for (const name of names) {
  const passage = PASSAGES.find(x => x.id === name), p = piece(name.split('/').at(-1)!, passage ? await passage.load() : JSON.parse(readFileSync(name, 'utf8')));
  for (const [ability, a] of Object.entries(ABILITIES)) for (const hearing of ['fair', 'poor'] as const) {
    const r = random(7919), strikes = perform(p, a, r), heard = listen(strikes, r, HEARING[hearing]);
    say(`${p.name}: ${ability} (${hearing})`, rawMetrics(p.timeline, heard, followed(p.timeline, heard, 100, strikes.at(-1)!.time + 3)));
  }
}
if (mode === 'performance') for (const file of names) {
  const log = JSON.parse(readFileSync(file, 'utf8')) as PerformanceLog;
  log.starts.forEach((start, i) => {
    const heard = start.steps.flatMap(([, ...n]) => Array.from({ length: n.length / 2 }, (_, k) => ({ midi: n[2 * k]!, time: n[2 * k + 1]! })));
    const pairs = hearAgain(log, start, s => new TrackingFollower(s)).flatMap(e => e.notes.filter(n => n.at !== undefined).map(n => ({ id: n.id, at: n.at! })));
    say(`${file.split('/').at(-1)!.slice(0, 12)} start ${i + 1}, told ${start.bpm}`, rawMetrics(log.scores[start.score]!, heard, pairs));
  });
}
