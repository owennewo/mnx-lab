/** Runs the follower over a take and measures the zone against where the player truly was. */
import { Follower, type FollowerOptions, type Interval } from '../../src/follow/follower.ts';
import type { Piece, Take } from './scenarios.ts';

export interface Sample { time: number; truth: number | null; playing: boolean; zone: readonly Interval[]; best: number; width: number; paused: number; view: number }
export interface Scores { samples: number; honest: number; width: number; wrong: number; rightBar: number; inView: number; badScrolls: number; stopSeen: number[]; recovered: number[]; lost: number; /** Zone width 2 s into a stop. */ stopWidth: number[]; /** Stops during which the view moved past the bar played. */ ranOn: number; narrow: number }
const EVERY = 0.1;
const median = (a: number[]) => a.length ? [...a].sort((x, y) => x - y)[a.length >> 1]! : NaN;

export function follow(piece: Piece, take: Take, bpm: number, delay: number, options?: Partial<FollowerOptions>): Sample[] {
  const f = new Follower(piece.score, bpm, options), out: Sample[] = [], bars = piece.score.bars; let next = 0, view = 0;
  const barOf = (beat: number) => { let b = 0; while (b + 2 < bars.length && bars[b + 1]! <= beat) b++; return b; };
  for (let k = 1; k * EVERY < take.end; k++) {
    const now = k * EVERY, heardTo = now - delay; if (heardTo <= 0) continue;
    const fresh = []; while (next < take.heard.length && take.heard[next]!.time < heardTo) fresh.push(take.heard[next++]!);
    f.advance(heardTo, fresh.filter(n => n.time >= f.time - 1e-9));
    const b = f.belief(delay), t = take.truth(now);
    // The view shows the bar before, this one and the next; it moves when belief has clearly left this one.
    let beyond = 0, before = 0; for (let i = 0; i < b.bars.length; i++) { if (i > view) beyond += b.bars[i]!; if (i < view - 1) before += b.bars[i]!; }
    if (beyond > 0.7 || before > 0.7) view = barOf(b.best);
    out.push({ time: now, truth: t?.beat ?? null, playing: t?.playing ?? false, zone: b.zone, best: b.best, width: b.width, paused: b.paused, view });
  }
  return out;
}

export function judge(piece: Piece, take: Take, samples: Sample[]): Scores {
  const bars = piece.score.bars, barOf = (beat: number) => { let b = 0; while (b + 2 < bars.length && bars[b + 1]! <= beat) b++; return b; };
  const known = samples.filter(s => s.truth !== null), inside = (s: Sample, slack = 0) => s.zone.some(z => s.truth! >= z.from - slack && s.truth! <= z.to + slack);
  const settled = known.filter(s => s.playing && !take.events.some(e => s.time >= e.from && s.time < e.to + 4));
  let badScrolls = 0, prev = samples[0];
  for (const s of samples) { if (prev && s.view !== prev.view && s.truth !== null) { const b = barOf(s.truth); if (Math.abs(s.view - b) > 1) badScrolls++; } prev = s; }
  const stopSeen: number[] = [], recovered: number[] = [], stopWidth: number[] = []; let lost = 0, ranOn = 0;
  for (const e of take.events) {
    if (e.to - e.from >= 2) { const seen = samples.find(s => s.time >= e.from && s.time < e.to && s.paused > 0.5); stopSeen.push(seen ? seen.time - e.from : Infinity);
      const two = samples.find(s => s.time >= e.from + 2); if (two) stopWidth.push(two.width);
      if (samples.some(s => s.time >= e.from && s.time < e.to && s.view > barOf(e.left) + 1)) ranOn++; }
    const back = samples.findIndex((s, i) => s.time >= e.to && [0, 5, 10].every(j => { const x = samples[i + j]; return x && x.truth !== null && Math.abs(x.best - x.truth) <= 1 && inside(x, 0.25); }));
    const after = back < 0 ? Infinity : samples[back]!.time - e.to; recovered.push(after); if (after > 10) lost++;
  }
  const share = (n: Sample[], ok: (s: Sample) => boolean) => n.length ? n.filter(ok).length / n.length : NaN;
  return {
    samples: known.length, honest: share(known, s => inside(s)), width: median(settled.map(s => s.width)),
    wrong: share(known, s => s.width <= 2 && !inside(s, 1)), rightBar: share(known, s => barOf(s.best) === barOf(s.truth!)),
    inView: share(known, s => Math.abs(barOf(s.truth!) - s.view) <= 1), badScrolls, stopSeen, recovered, lost, stopWidth, ranOn, narrow: share(samples, s => s.width <= 2),
  };
}
