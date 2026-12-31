/**
 * Followers against each other, over players of every ability (players.ts), in a song at 100 bpm.
 *
 *   npx vite-node --config vitest.config.ts experiments/performance-follower/compare.ts -- run <follower> <told bpm> <passage id or score.mnx.json> [seeds] [poor] > runs.jsonl
 *   … -- table runs.jsonl …
 */
import { readFileSync } from 'node:fs';
import { PASSAGES } from '../../src/playalong/passages.ts';
import { CANDIDATES } from './candidates.ts';
import { ABILITIES, HEARING, listen, perform, piece, run, type Piece, type Result, type Trace } from './players.ts';
import { random } from './scenarios.ts';

async function load(name: string): Promise<Piece> {
  const passage = PASSAGES.find(x => x.id === name);
  return passage ? piece(name, await passage.load()) : piece(name.split('/').at(-1)!.replace('.mnx.json', ''), JSON.parse(readFileSync(name, 'utf8')));
}
const args = process.argv.slice(2).filter(a => a !== '--'), pc = (x: number) => `${Math.round(100 * x)}%`.padStart(5);
const mean = (a: number[]) => a.reduce((x, y) => x + y, 0) / a.length;
if (args[0] === 'run') {
  const [, follower, told, score, seeds, hearing] = args as [string, string, string, string, string?, ('fair' | 'poor')?], p = await load(score);
  for (const [ability, a] of Object.entries(ABILITIES)) for (const seed of (seeds ?? '1,2,3').split(',').map(Number)) {
    const r = random(seed * 7919), strikes = perform(p, a, r);
    console.log(JSON.stringify({ follower, told, ability, score: p.name, ...run(p, strikes, listen(strikes, r, HEARING[hearing ?? 'fair']), +told, CANDIDATES[follower]!) }));
  }
} else if (args[0] === 'trace') {
  const [, follower, told, score, ability, seed] = args as [string, string, string, string, string, string], p = await load(score), r = random(+seed * 7919), strikes = perform(p, Object.values(ABILITIES)[+ability]!, r), trace: Trace[] = [];
  run(p, strikes, listen(strikes, r), +told, CANDIDATES[follower]!, trace); console.log(JSON.stringify(trace));
} else if (args[0] === 'table') {
  const rows = args.slice(1).flatMap(f => readFileSync(f, 'utf8').split('\n').filter(l => l.startsWith('{')).map(l => JSON.parse(l))) as (Result & { follower: string; told: string; ability: string; score: string })[];
  const say = (name: string, r: typeof rows) => {
    const m = (f: (x: Result) => number) => mean(r.map(f)), ms = r.filter(x => x.measured), out = [0, 1, 2].map(i => mean(ms.map(x => Math.abs(Math.log(x.measured![i]! / x.truth[i]!))))).map(x => pc(Math.exp(x) - 1));
    console.log(`${name.padEnd(26)}${pc(m(x => x.right))} ${pc(m(x => x.near))} ${pc(m(x => x.lost))} ${pc(m(x => x.sureWrong))}   ${m(x => x.apart).toFixed(2).padStart(6)}  ${m(x => x.jumps).toFixed(1).padStart(4)}   ${pc(m(x => x.heard))} ${pc(m(x => x.missed))}   ${out.join(' ')}  ${pc(m(x => x.speedOff))}  ${m(x => x.cost).toFixed(1).padStart(5)}`);
  };
  for (const told of new Set(rows.map(r => r.told))) for (const by of ['ability', 'score'] as const) {
    const mine = rows.filter(r => r.told === told);
    for (const group of new Set(mine.map(r => r[by]))) {
      console.log(`\n${`${group}, ${told}`.padEnd(26)}right  near  lost  sure✗  apart  bad↷   heard  miss   bpm out: 10%, mean, 90%, own  ms/s`);
      for (const f of new Set(mine.map(r => r.follower))) say(f, mine.filter(r => r.follower === f && r[by] === group));
    }
  }
}
