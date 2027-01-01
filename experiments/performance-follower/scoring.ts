/**
 * The stars a take would get (src/follow/assessment.ts), and what is behind them, through today's listener and follower.
 *
 *   V='npx vite-node --config vitest.config.ts experiments/performance-follower/scoring.ts --'
 *   $V recordings <piece> …            library recordings: as played, spoilt by known amounts, another piece's sound
 *   $V players <passage or .mnx.json> …   made-up players of every ability (players.ts)
 *   $V performance <log.json> …        what was saved from Follow (npm run performances)
 */
import { readFileSync } from 'node:fs';
import { assess, stretchesOf, type Assessment, type Original, type Stretch } from '../../src/follow/assessment.ts';
import type { FollowScore, HeardNote, NoteResult } from '../../src/follow/contract.ts';
import { TrackingFollower } from '../../src/follow/trackingFollower.ts';
import { PASSAGES } from '../../src/playalong/passages.ts';
import { ABILITIES, HEARING, listen, perform, piece } from './players.ts';
import { PIECES, interrupted, loadHeard, loadPiece, random, sloppy, straight } from './scenarios.ts';

function followed(score: FollowScore, heard: readonly HeardNote[], bpm: number, end: number): Stretch[] {
  const f = new TrackingFollower({ score, from: 0, bpm }), results: NoteResult[] = []; let next = 0;
  for (let until = 0.05; until < end; until += 0.05) { const fresh: HeardNote[] = []; while (next < heard.length && heard[next]!.time < until) fresh.push(heard[next++]!); results.push(...f.hear(until, fresh).notes); }
  return [{ score, bpm, heard, results }];
}
const pc = (x: number | null) => (x === null || !Number.isFinite(x) ? '-' : `${Math.round(100 * x)}%`).padStart(5), num = (x: number | null, d = 0) => (x === null ? '-' : x.toFixed(d)).padStart(5);
const stars = (r: Assessment['notes']) => r ? `${r.stars}${r.approximate ? '~' : ' '} ${r.score.toFixed(2)}` : '-     ';
const HEAD = `${''.padEnd(46)}NOTES  STEADY | due  found  hope | wrong preci | ms   bpm  bars steady stops`;
const say = (name: string, { notes, steadiness, measures: m, problem }: Assessment) => console.log(`${name.padEnd(46)}${stars(notes)} ${stars(steadiness)}|${m ? `${num(m.due)} ${pc(m.found / m.due)} ${pc(m.expected)} | ${pc(m.wrong)} ${pc(m.precision)} |${num(m.timing && m.timing * 1000)} ${num(m.bpm)} ${num(m.timed)} ${pc(m.steady)} ${num(m.stops)}` : ''} ${problem ?? ''}`);

const [mode, ...names] = process.argv.slice(2).filter(a => a !== '--');
if (mode) console.log(HEAD);
if (mode === 'recordings') for (const name of names) {
  const p = loadPiece(name), { bars, notes } = p.score, end = bars.at(-1)!, over = p.lines.at(-1)![0];
  const score: FollowScore = { notes: notes.map((n, i) => ({ id: String(i), beat: n.beat, midi: n.midi, duration: 0.5 })), bars: bars.slice(1).map((to, i) => ({ from: bars[i]!, to })), end, tempo: [{ beat: 0, scale: 1 }] };
  const as = straight(p, loadHeard(name, 'jit-mpe')).heard, original: Original = { lines: p.lines, heard: as };
  const one = (test: string, h: HeardNote[], bpm = p.marked, until = over) => { const take = followed(score, h, bpm, until); say(`${name}: ${test}`, assess(take, original)); return take; };
  const take = one('as played', as);
  say(`${name}: with no original`, assess(take, null));
  say(`${name}: with its sync alone`, assess(take, { lines: p.lines, heard: null }));
  for (const [missed, wrong] of [[0.1, 0], [0.2, 0], [0.4, 0], [0, 0.1], [0, 0.2], [0, 0.4], [0.2, 0.2], [0.5, 0.5]] as const) one(`${100 * missed}% left out, ${100 * wrong}% wrong`, sloppy(as, missed, wrong, 15));
  const back = interrupted(p, as, 1, 1.5, 8);
  one('replays from a bar back', back.heard, p.marked, back.end);
  const other = PIECES[(PIECES.indexOf(name as typeof PIECES[number]) + 1) % PIECES.length]!;
  one(`the sound of ${other}`, loadHeard(other, 'jit-mpe').filter(n => n.time < over));
}
if (mode === 'players') for (const name of names) {
  const passage = PASSAGES.find(x => x.id === name), p = piece(name.split('/').at(-1)!, passage ? await passage.load() : JSON.parse(readFileSync(name, 'utf8')));
  for (const [ability, a] of Object.entries(ABILITIES)) for (const hearing of ['fair', 'poor'] as const) {
    const r = random(7919), strikes = perform(p, a, r), heard = listen(strikes, r, HEARING[hearing]);
    say(`${p.name}: ${ability} (${hearing})`, assess(followed(p.timeline, heard, 100, strikes.at(-1)!.time + 3), null));
  }
}
if (mode === 'performance') for (const file of names) say(file.split('/').at(-1)!.slice(0, 40), assess(stretchesOf(JSON.parse(readFileSync(file, 'utf8'))), null));
