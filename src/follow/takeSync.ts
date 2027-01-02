// Where a take went in the score, out of its log, as the sync a recording has.
import type { SoundsliceSyncpoint } from '../model/recordingSync.ts';
import type { FollowBar } from './contract.ts';
import { inFile, type PerformanceLog } from './performanceLog.ts';

const lastWhere = <T>(list: readonly T[], is: (item: T) => boolean) => { let i = list.length - 1; while (i >= 0 && !is(list[i]!)) i--; return i; };
/** Going back by about a bar, as a share of it, is going back to play something again; less is the cursor settling, as when the beat had gone on without somebody who stopped. */
const BACK = 0.95;
/**
 * Where the cursor was while it was played, as a sync: an anchor for each beat. A sync only goes forward, so of a take
 * that went back (a loop, a passage again) it is the longest stretch without that. Null when it was played from other
 * bars than these, or hardly at all. `seconds`: how long the sound is. On a busy computer the cursor was still told
 * of after that, and a sync that outlasts its sound is not used at all.
 */
export function takeSync(log: PerformanceLog, bars: readonly FollowBar[], seconds = Infinity): SoundsliceSyncpoint[] | null {
  const same = (a: number, b: number) => Math.abs(a - b) < 1e-3;
  if (!bars.length || !log.scores.every(s => s.bars.every(b => bars.some(x => same(x.from, b.from) && same(x.to, b.to))))) return null;
  const runs: [number, number][][] = [[]];
  for (const [when, beat] of log.shown) {
    const at = inFile(log, when), run = runs.at(-1)!, last = run.at(-1);
    if (at < 0 || at > seconds || (last && at <= last[0])) continue;
    const bar = bars[Math.max(0, lastWhere(bars, b => b.from <= beat + 1e-6))]!;
    if (last && beat < last[1] - BACK * (bar.to - bar.from)) { runs.push([[at, beat]]); continue; }
    // It stood where it came back to from when it first got there.
    while (run.length && run.at(-1)![1] > beat) run.pop();
    run.push([at, beat]);
  }
  const reach = (run: readonly [number, number][]) => run.length ? run.at(-1)![1] - run[0]![1] : 0;
  const run = runs.reduce((a, b) => (reach(b) > reach(a) ? b : a));
  if (reach(run) < 1) return null;
  // It stood at the first note until that was played, and at the last one after it.
  const from = lastWhere(run, ([, beat]) => beat <= run[0]![1] + 0.02), to = run.findIndex(([, beat]) => beat >= run.at(-1)![1] - 0.02);
  const points: SoundsliceSyncpoint[] = [];
  const put = (at: number, beat: number) => {
    let bar = lastWhere(bars, b => b.from <= beat + 1e-6);
    if (bar < 0) return;
    const { from: start, to: end } = bars[bar]!;
    let offset = Math.max(0, Math.min(480, 480 * (beat - start) / (end - start)));
    if (offset === 480) { bar++; offset = 0; }
    const last = points.at(-1);
    if (last && (at - last[1] < 1e-3 || bar < last[0] || (bar === last[0] && offset - (last[2] ?? 0) < 1e-3))) return;
    points.push([bar, at, offset]);
  };
  put(...run[from]!);
  for (let i = from + 1; i <= to; i++) {
    const [at, beat] = run[i]!, [was, before] = run[i - 1]!;
    for (let next = Math.floor(before + 1e-6) + 1; next <= beat + 1e-6; next++) put(was + (at - was) * (next - before) / (beat - before), next);
  }
  put(...run[to]!);
  return points.length > 1 ? points : null;
}
