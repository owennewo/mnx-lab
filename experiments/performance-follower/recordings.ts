/**
 * The followers compared (candidates.ts) on the library recordings, with the stops and replays of `evaluate.ts`, judged by the page's own cursor.
 *
 *   V='npx vite-node --config vitest.config.ts experiments/performance-follower/recordings.ts --'
 *   $V <piece> > runs.jsonl      one JSON line per follower and test
 *   $V table runs.jsonl …
 */
import { readFileSync } from 'node:fs';
import type { Estimate, Start } from '../../src/follow/contract.ts';
import { CursorMotion } from '../../src/playalong/motion.ts';
import { CANDIDATES } from './candidates.ts';
import { interrupted, loadHeard, loadPiece, sloppy, straight, type Take } from './scenarios.ts';

const args = process.argv.slice(2).filter(a => a !== '--');
const DELAY = 0.4, middle = (a: number[]) => a.length ? [...a].sort((x, y) => x - y)[a.length >> 1]! : NaN, mean = (a: number[]) => a.reduce((x, y) => x + y, 0) / a.length;
interface Row { follower: string; piece: string; test: string; near: number; lost: number; apart: number; jumps: number; found: number[]; stops: number[]; speed: number; cost: number }

if (args[0] !== 'table') {
  const name = args[0]!, p = loadPiece(name), heard = loadHeard(name, 'jit-mpe'), { bars, notes } = p.score, end = bars.at(-1)!;
  const score: Start['score'] = { notes: notes.map((n, i) => ({ id: String(i), beat: n.beat, midi: n.midi, duration: 0.5 })), bars: bars.slice(1).map((to, i) => ({ from: bars[i]!, to })), end, tempo: [{ beat: 0, scale: 1 }] };
  const tests: [string, number, Take][] = [
    ['straight through', p.marked, straight(p, heard)], ['told half the speed', p.played / 2, straight(p, heard)], ['told twice the speed', p.played * 2, straight(p, heard)], ['told four times the speed', p.played * 4, straight(p, heard)],
    ['stop 4 s', p.marked, interrupted(p, heard, null, 4, 7)], ['replay this bar', p.marked, interrupted(p, heard, 0, 1.5, 12)], ['replay from previous bar', p.marked, interrupted(p, heard, 1, 1.5, 8)],
    ['replay from 3 bars back', p.marked, interrupted(p, heard, 3, 1.5, 13)], ['15% missed, 10% wrong', p.marked, straight(p, sloppy(heard, 0.15, 0.1, 15))],
  ];
  for (const [test, bpm, take] of tests) for (const [follower, make] of Object.entries(CANDIDATES)) {
    const f = make({ score, from: 0, bpm }), cursor = new CursorMotion(0), off: { time: number; by: number }[] = [], stops: number[] = [], speed: number[] = []; let next = 0, told = 0, jumps = 0, cost = 0, e: Estimate | null = null; const thought: { time: number; stopped: number }[] = [];
    for (let k = 1; k / 30 < take.end; k++) {
      const now = k / 30, until = now - DELAY;
      if (until > told + 0.04) { told = until; const fresh = []; while (next < take.heard.length && take.heard[next]!.time < until) fresh.push(take.heard[next++]!); const t0 = performance.now(); e = f.hear(until, fresh); cost += performance.now() - t0; cursor.receive(e); }
      const before = cursor.beat; cursor.frame(now, 1 / 30); cursor.beat = Math.min(end, Math.max(0, cursor.beat));
      const t = take.truth(now); if (!t || !e) continue;
      const by = cursor.beat - t.beat; off.push({ time: now, by }); thought.push({ time: now, stopped: e.stopped });
      if (cursor.jumped && Math.abs(by) > 1 && Math.abs(by) > Math.abs(before - t.beat)) jumps++;
      const was = take.truth(now - 1); if (t.playing && was?.playing && t.beat > was.beat && e.places[0]) speed.push(Math.abs(Math.log(Math.max(0.01, e.places[0].beatsPerSecond) / (t.beat - was.beat))));
    }
    for (const x of take.events) if (x.to - x.from >= 3) { const seen = thought.find(s => s.time >= x.from && s.time < x.to && s.stopped > 0.5); stops.push(seen ? seen.time - x.from : 99); }
    const found = take.events.map(x => { const i = off.findIndex((s, i) => s.time >= x.to && [0, 15, 30].every(j => Math.abs(off[i + j]?.by ?? 9) <= 1)); return i < 0 ? 99 : off[i]!.time - x.to; });
    const share = (ok: (x: number) => boolean) => off.filter(x => ok(Math.abs(x.by))).length / off.length;
    console.log(JSON.stringify({ follower, piece: name, test, near: share(x => x <= 1), lost: share(x => x > 4), apart: middle(off.map(x => Math.abs(x.by))), jumps: jumps / take.end * 60, found, stops, speed: Math.exp(middle(speed)) - 1, cost: cost / take.end } satisfies Row));
  }
} else {
  const rows = args.slice(1).flatMap(f => readFileSync(f, 'utf8').trim().split('\n').map(l => JSON.parse(l) as Row)), pc = (x: number) => `${(100 * x).toFixed(1)}%`.padStart(7);
  for (const by of ['test', 'piece'] as const) for (const group of new Set(rows.map(r => r[by]))) {
    console.log(`\n${group.padEnd(26)}in a beat  >bar  apart  bad jumps/min  found again (worst tenth)  stop seen  speed out  ms/s`);
    for (const f of new Set(rows.map(r => r.follower))) {
      const r = rows.filter(x => x[by] === group && x.follower === f), found = r.flatMap(x => x.found).sort((a, b) => a - b), stops = r.flatMap(x => x.stops);
      console.log(`${f.padEnd(26)}${pc(mean(r.map(x => x.near)))} ${pc(mean(r.map(x => x.lost)))}  ${mean(r.map(x => x.apart)).toFixed(2)}   ${mean(r.map(x => x.jumps)).toFixed(2)}   ${middle(found).toFixed(1)} s (${(found[Math.floor(found.length * 0.9)] ?? NaN).toFixed(1)} s)   ${middle(stops).toFixed(1)} s  ${pc(mean(r.map(x => x.speed)))}  ${mean(r.map(x => x.cost)).toFixed(0)}`);
    }
  }
}
