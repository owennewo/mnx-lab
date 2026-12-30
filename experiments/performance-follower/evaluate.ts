/** Every test over one piece and listener, one JSON line each: `node evaluate.ts <piece> <listener>`. `report.py` runs them all. FOLLOWER_OPTIONS='{"resume":0.7}' tries other settings. */
import { follow, judge } from './judge.ts';
import { PIECES, interrupted, loadHeard, loadPiece, sloppy, straight, type Take } from './scenarios.ts';

const [name, listener] = process.argv.slice(2) as [string, string], p = loadPiece(name), h = loadHeard(name, listener), DELAY = 0.4, OPTIONS = JSON.parse(process.env.FOLLOWER_OPTIONS ?? '{}');
const other = PIECES[(PIECES.indexOf(name as typeof PIECES[number]) + 1) % PIECES.length]!;
const wrongPiece = { ...straight(p, loadHeard(other, listener).filter(n => n.time < p.lines[p.lines.length - 1]![0])), truth: () => null };
const tests: [string, number, Take][] = [
  ['straight through', p.marked, straight(p, h)],
  ['target 20% slow', p.played * 0.8, straight(p, h)], ['target 10% slow', p.played * 0.9, straight(p, h)],
  ['target 10% fast', p.played * 1.1, straight(p, h)], ['target 20% fast', p.played * 1.2, straight(p, h)],
  ['stop 4 s, mid-bar', p.marked, interrupted(p, h, null, 4, 7)], ['stop 4 s, at a bar line', p.marked, interrupted(p, h, null, 4, 9, true)],
  ['stop 10 s, mid-bar', p.marked, interrupted(p, h, null, 10, 11)],
  ['replay this bar', p.marked, interrupted(p, h, 0, 1.5, 12)], ['replay from previous bar', p.marked, interrupted(p, h, 1, 1.5, 8)],
  ['replay from 3 bars back', p.marked, interrupted(p, h, 3, 1.5, 13)], ['replay previous, no pause', p.marked, interrupted(p, h, 1, 0, 14)],
  ['15% missed, 10% wrong', p.marked, straight(p, sloppy(h, 0.15, 0.1, 15))],
  ['the wrong piece', p.marked, wrongPiece],
];
for (const [test, bpm, take] of tests) {
  const t0 = performance.now(), samples = follow(p, take, bpm, DELAY, OPTIONS), cost = (performance.now() - t0) / take.end;
  console.log(JSON.stringify({ piece: name, listener, test, seconds: take.end, cost, events: take.events.length, ...judge(p, take, samples) }));
}
