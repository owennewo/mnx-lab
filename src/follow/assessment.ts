/**
 * How well a take was played: what can be measured, and stars for two of it (docs/play-along.md, Stars). Pure.
 *
 * The listener misses notes and hears some that nobody played, more on some pieces than on others. So a take is
 * judged against what the same listener hears in the piece's original recording, taken to be played perfectly, and
 * where that is not to be had, against what it usually hears.
 */
import { barAt, tempoScaleAt, type Beat, type FollowBar, type FollowNote, type FollowScore, type HeardNote, type NoteResult } from './contract.ts';
import { hearAgain, type PerformanceLog } from './performanceLog.ts';
import { TrackingFollower } from './trackingFollower.ts';

/** Raise it when the same take would get other stars. */
export const ASSESSMENT = 3;
/** Scores from which five stars are given, four and a half, and so on down to one and a half. The whole stars were set on six fluent recordings, as played and spoilt (experiments/performance-follower/); the halves are midway between. */
export const STARS = [0.8, 0.725, 0.65, 0.575, 0.5, 0.425, 0.35, 0.275] as const;
/** The share of written notes the listener usually hears in fluent playing. */
const USUAL = 0.8;
/** An original with less than this of the score in it is another arrangement, or its sync is out. */
const SAME = 0.5;
/** However little was heard of the original in these bars, no less is expected of them. */
const LEAST = 0.4;
/** Seconds from where the sync puts a note of the original that it may be heard. */
const NEAR = 0.25;
/** A bar is steady this close to their usual tempo. */
const STEADY = Math.log(1.1);
/** Notes, and bars, without which there is nothing to say; the share of wrong ones beyond which this is not the piece. */
const ENOUGH = { notes: 24, bars: 4 }, ANOTHER = 0.6;
/** Bars in a row with nothing heard in them, beyond which they were skipped and not left out. */
const SKIPPED = 4;
/** Semitones above a note that its overtones are heard, and the octave below. */
const OVERTONES = [12, 19, 24, 28, 31, -12];

/** One stretch of playing: from one start of the follower to the next. */
export interface Stretch { readonly score: FollowScore; readonly bpm: number; readonly heard: readonly HeardNote[]; /** Everything the follower decided, in order: a note played twice is here twice. */ readonly results: readonly NoteResult[] }
/** The piece's own recording. */
export interface Original {
  /** Seconds and beats, where its sync has them. */
  readonly lines: readonly (readonly [number, Beat])[];
  /** What the listener heard in it; null: nobody has listened. */
  readonly heard: readonly HeardNote[] | null;
}
export interface Rating { /** From 1 to 5, in halves. */ readonly stars: number; readonly score: number; /** There was no original to judge it by. */ readonly approximate: boolean }
export interface Measures {
  /** Written notes that were due, and how many of them were heard. */
  readonly due: number; readonly found: number;
  /** The share of written notes that is heard when these bars are played well, and whether the original says so. */
  readonly expected: number;
  /** Notes heard, the share of them that were written there, and the share that was really something else, not an overtone or a note heard twice. */
  readonly heard: number; readonly precision: number; readonly wrong: number;
  /** Usual seconds from where their own tempo puts a chord; null: too few to say. */
  readonly timing: number | null;
  /** Quarter notes a minute at the opening tempo: what they usually played at, and what they set out to. */
  readonly bpm: number | null; readonly target: number;
  /** Bars timed, the share of them that was steady, and the ones that were slower and faster (by index). */
  readonly timed: number; readonly steady: number | null; readonly slower: readonly Beat[]; readonly faster: readonly Beat[];
  readonly stops: number;
  /** Where the first and last bars heard begin. */
  readonly from: Beat; readonly to: Beat;
}
export interface Assessment { readonly notes: Rating | null; readonly steadiness: Rating | null; readonly measures: Measures | null; /** Why there are no stars. */ readonly problem: 'little' | 'another' | null }

const middle = (a: readonly number[]) => a.length ? [...a].sort((x, y) => x - y)[a.length >> 1]! : NaN;
const key = (n: Pick<FollowNote, 'beat' | 'midi'>) => `${Math.round(n.beat * 48)}/${n.midi}`;

/** A recording's sync as times of beats; `offset` is out of 480 in the bar. */
export function syncLines(points: readonly { readonly bar: number; readonly seconds: number; readonly offset: number }[], bars: readonly FollowBar[]): [number, Beat][] {
  const lines: [number, Beat][] = [];
  for (const { bar, seconds, offset } of points) {
    const at = bars[bar], beat = at ? at.from + (at.to - at.from) * offset / 480 : bar === bars.length && !offset ? bars.at(-1)?.to : undefined, last = lines.at(-1);
    if (beat !== undefined && (!last || (seconds > last[0] && beat > last[1]))) lines.push([seconds, beat]);
  }
  return lines;
}
/** When the original plays a beat; null where the sync does not reach. */
function timeOf(lines: Original['lines'], beat: Beat): number | null {
  let i = lines.length - 1;
  while (i >= 0 && lines[i]![1] > beat + 1e-6) i--;
  const a = lines[i], b = lines[i + 1];
  if (!a) return null;
  return b ? a[0] + (b[0] - a[0]) * (beat - a[1]) / (b[1] - a[1]) : Math.abs(beat - a[1]) < 1e-3 ? a[0] : null;
}
/** Which notes the listener hears in the original, of those its sync reaches. */
function heardIn({ lines, heard }: Original, notes: readonly FollowNote[]): Map<string, boolean> | null {
  if (!heard) return null;
  const free = new Map<number, number[]>(), result = new Map<string, boolean>();
  for (const n of heard) (free.get(n.midi) ?? free.set(n.midi, []).get(n.midi)!).push(n.time);
  for (const n of notes) {
    const at = timeOf(lines, n.beat);
    if (at === null || n.faint || result.has(key(n))) continue;
    const times = free.get(n.midi) ?? [];
    let best = -1;
    times.forEach((t, i) => { if (Math.abs(t - at) <= (best < 0 ? NEAR : Math.abs(times[best]! - at))) best = i; });
    result.set(key(n), best >= 0);
    if (best >= 0) times.splice(best, 1);
  }
  const found = [...result.values()].filter(Boolean).length;
  return found && found / result.size >= SAME ? result : null;
}

interface Struck { readonly beat: Beat; readonly at: number }
interface Line { readonly pace: number; at(beat: Beat): number }
/** The straight line through some chords: seconds a beat, and when it puts a beat. */
function through(chords: readonly Struck[]): Line | null {
  const n = chords.length, b = chords.reduce((a, c) => a + c.beat, 0) / n, t = chords.reduce((a, c) => a + c.at, 0) / n, spread = chords.reduce((a, c) => a + (c.beat - b) ** 2, 0);
  if (n < 3 || spread < 0.2) return null;
  const pace = chords.reduce((a, c) => a + (c.beat - b) * (c.at - t), 0) / spread;
  return pace > 0 ? { pace, at: beat => t + pace * (beat - b) } : null;
}
/** What was played, as runs of chords without a stop or a going back between them. */
function runsOf(pairs: readonly { beat: Beat; at: number }[]): { runs: Struck[][]; stops: number } {
  const chords: { beat: Beat; at: number; times: number[] }[] = [];
  for (const p of [...pairs].sort((a, b) => a.at - b.at)) {
    const same = chords.find(c => p.at - c.at < 0.4 && Math.abs(c.beat - p.beat) < 0.02);
    if (same) { same.times.push(p.at); same.at = middle(same.times); } else chords.push({ ...p, times: [p.at] });
  }
  const pace = middle(chords.slice(1).flatMap((c, i) => { const by = c.beat - chords[i]!.beat, took = c.at - chords[i]!.at; return by > 0.2 && took > 0 ? [took / by] : []; })) || 0;
  const runs: Struck[][] = [];
  let stops = 0;
  chords.forEach((c, i) => {
    const before = chords[i - 1], back = before && c.beat < before.beat - 0.6, wait = before && c.at - before.at > 1.2 + 2 * Math.max(0, c.beat - before.beat) * pace;
    if (wait && !back) stops++;
    if (!before || back || wait) runs.push([]);
    runs.at(-1)!.push(c);
  });
  return { runs, stops };
}
/** Notes heard that are not the written ones, and not the sound of those either. */
function strangers(heard: readonly HeardNote[], struck: readonly HeardNote[]): { extra: number; wrong: number } {
  const known = new Set(struck.map(n => `${n.time}/${n.midi}`));
  let extra = 0, wrong = 0, from = 0;
  for (const n of heard) {
    if (known.has(`${n.time}/${n.midi}`)) continue;
    extra++;
    while (from < struck.length && struck[from]!.time < n.time - 1.5) from++;
    let sound = false;
    for (let i = from; i < struck.length && struck[i]!.time < n.time + 0.15; i++) { const up = n.midi - struck[i]!.midi; sound ||= up === 0 || OVERTONES.includes(up); }
    if (!sound) wrong++;
  }
  return { extra, wrong };
}
/** What the follower decided, and as missed the notes it passed over while it was unsure: between the first heard and the last, unless they skipped there. */
function decided(score: FollowScore, results: readonly NoteResult[]): readonly NoteResult[] {
  const said = new Set(results.map(r => r.id)), heard = new Set(results.filter(r => r.at !== undefined).map(r => r.id)), at = score.notes.flatMap((n, i) => heard.has(n.id) ? [i] : []);
  const between = score.notes.slice(at[0] ?? 0, (at.at(-1) ?? -1) + 1), bars = new Map<number, FollowNote[]>();
  for (const n of between) { const bar = barAt(score.bars, n.beat); (bars.get(bar) ?? bars.set(bar, []).get(bar)!).push(n); }
  const silent: FollowNote[][] = [], missed: FollowNote[] = [];
  const settle = () => { if (silent.length <= SKIPPED) missed.push(...silent.flat()); silent.length = 0; };
  for (const notes of bars.values()) {
    const left = notes.filter(n => !said.has(n.id));
    if (left.length === notes.length) { silent.push(left); continue; }
    settle();
    missed.push(...left);
  }
  return [...results, ...missed.map(n => ({ id: n.id, result: 'missed' as const }))];
}
const rate = (score: number, approximate: boolean): Rating => {
  const at = STARS.findIndex(s => score >= s);
  return { stars: at < 0 ? 1 : 5 - at / 2, score, approximate };
};

export function assess(stretches: readonly Stretch[], original: Original | null): Assessment {
  let due = 0, found = 0, covered = 0, hoped = 0, heard = 0, extra = 0, wrong = 0, stops = 0, from = Infinity, to = -Infinity;
  const late: number[] = [], bars: { beat: Beat; bpm: number; own: number | null }[] = [];
  const known = new Map<FollowScore, Map<string, boolean> | null>();
  for (const { score, heard: all, results } of stretches) {
    const written = new Map(score.notes.map(n => [n.id, n]));
    if (!known.has(score)) known.set(score, original && heardIn(original, score.notes));
    const before = known.get(score);
    const pairs: { beat: Beat; at: number }[] = [], struck = new Map<string, HeardNote>();
    for (const r of decided(score, results)) {
      const n = written.get(r.id);
      if (!n) continue;
      if (r.at !== undefined) { pairs.push({ beat: n.beat, at: r.at }); struck.set(`${r.at}/${n.midi}`, { time: r.at, midi: n.midi }); const bar = score.bars[barAt(score.bars, n.beat)]!.from; from = Math.min(from, bar); to = Math.max(to, bar); }
      if (n.faint) continue;
      due++;
      if (r.result === 'heard') found++;
      const was = before?.get(key(n));
      if (was !== undefined) { covered++; if (was) hoped++; }
    }
    if (!pairs.length) continue;
    const first = Math.min(...pairs.map(p => p.at)), last = pairs.reduce((a, p) => Math.max(a, p.at), 0), mine = all.filter(n => n.time >= first - 0.1 && n.time <= last + 0.1);
    const others = strangers(mine, [...struck.values()].sort((a, b) => a.time - b.time)), played = runsOf(pairs);
    heard += mine.length; extra += others.extra; wrong += others.wrong; stops += played.stops;
    for (const run of played.runs) {
      run.forEach((c, i) => {
        const near = run.slice(Math.max(0, i - 16), i + 17).filter(x => x !== c && Math.abs(x.beat - c.beat) <= 2), line = through(near);
        if (line) late.push(Math.abs(c.at - line.at(c.beat)));
      });
      for (const bar of score.bars) {
        const inside = run.filter(c => c.beat >= bar.from - 0.01 && c.beat <= bar.to + 0.01);
        if (inside.length < 3 || inside.at(-1)!.beat - inside[0]!.beat < (bar.to - bar.from) / 2) continue;
        const line = through(inside), scale = tempoScaleAt(score, bar.from), a = original && timeOf(original.lines, bar.from), b = original && timeOf(original.lines, bar.to);
        if (line) bars.push({ beat: bar.from, bpm: 60 / line.pace / scale, own: typeof a === 'number' && typeof b === 'number' ? 60 * (bar.to - bar.from) / (b - a) / scale : null });
      }
    }
  }
  if (due < ENOUGH.notes || found < ENOUGH.notes / 4) return { notes: null, steadiness: null, measures: null, problem: 'little' };
  // The original may stretch the time, and then so may they: in the same bars, by as much.
  const bpm = middle(bars.map(b => b.bpm)), own = middle(bars.flatMap(b => b.own ?? [])), slower: Beat[] = [], faster: Beat[] = [];
  let steady = 0;
  for (const b of bars) {
    const off = Math.log(b.bpm / bpm), theirs = b.own === null ? 0 : Math.log(b.own / own);
    if (Math.abs(off) <= STEADY || Math.abs(off - theirs) <= STEADY || (off > 0) === (theirs > 0) && Math.abs(off) < Math.abs(theirs)) steady++;
    else (off < 0 ? slower : faster).push(b.beat);
  }
  const sure = covered >= due / 2, expected = sure ? Math.max(LEAST, hoped / covered) : USUAL, share = wrong / heard, timed = bars.length;
  const once = (a: Beat[]) => [...new Set(a)].sort((x, y) => x - y);
  const measures: Measures = { due, found, expected, heard, precision: 1 - extra / heard, wrong: share, timing: late.length >= 8 ? middle(late) : null, bpm: timed ? bpm : null, target: stretches.at(-1)!.bpm,
    timed, steady: timed ? steady / timed : null, slower: once(slower), faster: once(faster), stops, from, to };
  if (share > ANOTHER) return { notes: null, steadiness: null, measures, problem: 'another' };
  return { notes: rate(Math.min(1, found / due / expected) * (1 - share), !sure), steadiness: timed >= ENOUGH.bars ? rate(steady / timed, bars.filter(b => b.own !== null).length < timed / 2) : null, measures, problem: null };
}
/** A take as saved, followed again by today's follower, by the sound's own clock: a busy computer is not uneven playing. It takes a while: `progress` is told how much of it is done, from 0 to 1. */
export function stretchesOf(log: PerformanceLog, progress: (done: number) => void = () => {}): Stretch[] {
  const starts = log.starts.map(s => ({ ...s, steps: s.sounded ?? s.steps })).filter(s => s.steps.length), all = starts.reduce((a, s) => a + s.steps.length, 0);
  let done = 0;
  const step = () => { if (++done % 100 === 0) progress(done / all); };
  return starts.map(start => ({
    score: log.scores[start.score]!, bpm: start.bpm,
    heard: start.steps.flatMap(([, ...n]) => Array.from({ length: n.length / 2 }, (_, i) => ({ midi: n[2 * i]!, time: n[2 * i + 1]! }))),
    results: hearAgain(log, start, s => new TrackingFollower(s), step).flatMap(e => e.notes),
  }));
}
