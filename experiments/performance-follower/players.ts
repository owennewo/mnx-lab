/**
 * Made-up players of real scores, what a listener makes of them, and how well the page's cursor keeps with them.
 * The follower is whichever is handed in; the cursor is the page's own. `compare.ts` uses it.
 */
import { compilePerformance } from '../../src/audio/performance.ts';
import type { Estimate, HeardNote, Start } from '../../src/follow/contract.ts';
import { PlayingTempo } from '../../src/follow/playingTempo.ts';
import type { MnxStructure } from '../../src/model/mnx.ts';
import { CursorMotion } from '../../src/playalong/motion.ts';
import { makeTimeline, type Timeline } from '../../src/playalong/timeline.ts';

const DELAY = 0.4, LEAD = 1.5;
/** As much of each score as fits: beats, and seconds. */
const LENGTH = 48, SECONDS = 120;
export interface Piece { name: string; timeline: Timeline; document: MnxStructure }
export interface Strike { time: number; beat: number; notes: readonly { midi: number; id: string }[]; /** Where the player will be next. */ next: number; /** Not what is written. */ wrong?: boolean; /** They stopped after it. */ paused?: boolean }
export type Pace = (beat: number) => number;
export type Random = () => number;

export function piece(name: string, document: MnxStructure): Piece {
  const compiled = compilePerformance(document);
  if (!compiled.ok) throw new Error(`${name}: no performance`);
  const made = makeTimeline(document, compiled.performance);
  if (!made.ok) throw new Error(`${name}: ${made.message}`);
  return { name, timeline: made.timeline, document };
}

const between = (r: Random, a: number, b: number) => a * (b / a) ** r();
/** Stretches of a few beats, each at a tempo of its own, from one of these ranges in turn. */
const stretches = (...ranges: [number, number][]) => (r: Random): Pace => {
  const ends: number[] = [], bpm: number[] = []; let at = 0, turn = Math.floor(r() * ranges.length);
  while (at < 400) { at += 2 + Math.floor(r() * 5); ends.push(at); bpm.push(between(r, ...ranges[turn++ % ranges.length]!)); }
  return b => bpm[ends.findIndex(e => e > b)]!;
};
/** `wrong`: share of notes got wrong first and put right. `again`: goes back to the start of the bar, or the one before, per note. `stops`: stops for 4 s, per note. `stuck`: two or three times as long finding a note. */
export interface Ability { pace(r: Random): Pace; wrong: number; again: number; stops: number; stuck: number }
/** In a song at 100 bpm, whatever the follower was told. */
export const ABILITIES: Record<string, Ability> = {
  'absolute beginner, 5-50': { pace: stretches([5, 15], [30, 50]), wrong: 0.08, again: 0.03, stops: 0, stuck: 0 },
  'beginner, 25-60': { pace: stretches([25, 40], [40, 60]), wrong: 0.06, again: 0.03, stops: 0.02, stuck: 0.06 },
  'improver, 50-85': { pace: stretches([50, 65], [65, 85]), wrong: 0.04, again: 0.02, stops: 0.02, stuck: 0.04 },
  'intermediate, 85-105': { pace: stretches([85, 95], [95, 105]), wrong: 0.02, again: 0.01, stops: 0.01, stuck: 0.01 },
  'fluent, 97-103': { pace: stretches([97, 103]), wrong: 0, again: 0, stops: 0, stuck: 0 },
  'showing off, 130-170': { pace: stretches([130, 150], [150, 170]), wrong: 0.02, again: 0.005, stops: 0.005, stuck: 0 },
};

export function perform({ timeline }: Piece, { pace, wrong, again, stops, stuck }: Ability, rand: Random): Strike[] {
  const onsets: { beat: number; notes: { midi: number; id: string }[] }[] = [], bpm = pace(rand);
  for (const n of timeline.notes) { if (n.faint) continue; const last = onsets.at(-1); if (last && n.beat - last.beat < 0.02) last.notes.push(n); else onsets.push({ beat: n.beat, notes: [n] }); }
  const out: Strike[] = []; let time = LEAD, replays = 0;
  for (let i = 0; i < onsets.length && onsets[i]!.beat < LENGTH && time < SECONDS; i++) {
    const { beat, notes } = onsets[i]!, next = onsets[i + 1]?.beat ?? timeline.end, tempo = bpm(beat);
    if (rand() < wrong) { out.push({ time, beat, next: beat, wrong: true, notes: notes.map(n => ({ midi: n.midi + (rand() < 0.5 ? 1 : 2), id: '' })) }); time += 40 / tempo + rand(); }
    out.push({ time, beat, next, notes });
    time += (next - beat) * 60 / tempo * (rand() < stuck ? 2 + rand() : 1);
    if (rand() < stops) { time += 4; out.at(-1)!.paused = true; }
    const bar = timeline.bars.findLastIndex(b => b.from <= beat + 0.01);
    if (beat > timeline.bars[bar]!.from + 0.9 && replays < 6 && rand() < again) { replays++; const to = onsets.findIndex(o => o.beat >= timeline.bars[Math.max(0, bar - (rand() < 0.3 ? 1 : 0))]!.from - 0.01); out.at(-1)!.next = onsets[to]!.beat; time += 0.8; i = to - 1; }
  }
  return out;
}
/** Shares and seconds: notes unheard, how far out times are, and how often a note nobody played is heard. */
export const HEARING = { fair: { unheard: 0.1, out: 0.06, stray: 15 }, poor: { unheard: 0.25, out: 0.1, stray: 4 } };
/** What the listener makes of it. */
export function listen(strikes: Strike[], rand: Random, { unheard, out, stray } = HEARING.fair): HeardNote[] {
  const heard: HeardNote[] = [], end = strikes.at(-1)!.time + 3, pitches = strikes.flatMap(s => s.notes.map(n => n.midi));
  for (const s of strikes) for (const n of s.notes) if (rand() >= unheard) heard.push({ time: s.time + (rand() - 0.5) * out, midi: n.midi });
  for (let t = -Math.log(1 - rand()) * stray; t < end; t -= Math.log(1 - rand()) * stray) heard.push({ time: t, midi: pitches[Math.floor(rand() * pitches.length)]! });
  return heard.sort((a, b) => a.time - b.time);
}

/** Anything that follows, made from what a follower is told. */
export interface Following { hear(until: number, notes: readonly HeardNote[]): Estimate }
export interface Result {
  /** Shares of the time: the cursor between the note played last and the next; within a beat of there; more than a bar out; surely in the wrong place. */
  right: number; near: number; lost: number; sureWrong: number;
  /** Usual distance from a player taken to move evenly between their notes, in beats. */
  apart: number;
  /** Bad jumps a minute: to somewhere further from the player than it was. */
  jumps: number;
  /** Of the notes played right, the shares marked heard and missed. */
  heard: number; missed: number;
  /** Quarter notes a minute, over the whole take: truly, and as measured from the notes marked heard. A tenth percentile, the mean, a ninetieth. */
  truth: [number, number, number]; measured: [number, number, number] | null;
  /** How far out the speed the follower itself believes in usually is, as a share; and what it costs, in ms per second of sound. */
  speedOff: number; cost: number;
}
export interface Trace { time: number; from: number; to: number; cursor: number; stopped: number; bpm: number; measured: number | null }
const middle = (a: number[]) => a.length ? [...a].sort((x, y) => x - y)[a.length >> 1]! : NaN;

/** The page's cursor, led by a follower that has been told `told` bpm. */
export function run({ timeline }: Piece, strikes: Strike[], heard: HeardNote[], told: number, make: (start: Start) => Following, trace?: Trace[]): Result {
  const follower = make({ score: timeline, from: 0, bpm: told }), cursor = new CursorMotion(0), measure = new PlayingTempo(), real = new PlayingTempo();
  const dt = 1 / 30, end = strikes.at(-1)!.time + 1, marks = new Map<string, string>(), note = new Map(timeline.notes.map(n => [n.id, n]));
  let given = 0, at = -1, n = 0, right = 0, near = 0, lost = 0, jumps = 0, sureWrong = 0, last = 0, cost = 0; const apart: number[] = [], speed: number[] = [];
  let estimate: Estimate | null = null;
  for (let k = 1; k * dt < end; k++) {
    const now = k * dt, until = now - DELAY;
    if (until > last + 0.04) {
      last = until; const fresh: HeardNote[] = [];
      while (given < heard.length && heard[given]!.time < until) fresh.push(heard[given++]!);
      const began = performance.now(); estimate = follower.hear(until, fresh); cost += performance.now() - began; cursor.receive(estimate);
      for (const m of estimate.notes) marks.set(m.id, m.result);
      for (const m of estimate.notes.filter(x => x.at !== undefined).sort((x, y) => x.at! - y.at!)) measure.add(note.get(m.id)!.beat, m.at!);
    }
    const before = cursor.beat;
    cursor.frame(now, dt); cursor.beat = Math.min(timeline.end, Math.max(0, cursor.beat));
    while (at + 1 < strikes.length && strikes[at + 1]!.time <= now) { at++; if (!strikes[at]!.wrong) real.add(strikes[at]!.beat, strikes[at]!.time); }
    if (at < 0 || !estimate) continue;
    // Give or take a third of a beat; the note just played may not have been heard yet.
    const s = strikes[at]!, then = strikes[at + 1], from = Math.min(s.beat, s.next), to = Math.max(s.beat, s.next), b = cursor.beat;
    const low = Math.min(from, now - s.time < 1 && at > 0 ? strikes[at - 1]!.beat : from) - 0.35, high = to + 0.35, off = b > high ? b - to : b < low ? b - from : 0;
    n++; if (off === 0) right++; if (Math.abs(off) <= 0.65) near++; if (Math.abs(off) > 4) lost++;
    if (cursor.jumped && Math.abs(off) > 1 && Math.abs(b - s.beat) > Math.abs(before - s.beat)) jumps++;
    const p = estimate.places[0]; if (p && p.probability > 0.6 && p.to - p.from < 2 && (p.beat > to + 1 || p.beat < low - 1)) sureWrong++;
    if (then && s.next > s.beat && !s.paused) { apart.push(Math.abs(b - s.beat - (s.next - s.beat) * (now - s.time) / (then.time - s.time))); if (p && !s.wrong && estimate.stopped < 0.5 && p.beatsPerSecond > 0) speed.push(Math.abs(Math.log(p.beatsPerSecond / ((s.next - s.beat) / (then.time - s.time))))); }
    if (trace && k % 3 === 0) trace.push({ time: now - LEAD, from: s.beat, to: s.next, cursor: b, stopped: estimate.stopped, bpm: real.spread?.now ?? 0, measured: measure.spread?.now ?? null });
  }
  const ids = new Set(strikes.filter(s => !s.wrong).flatMap(s => s.notes.map(x => x.id))), share = (r: string) => [...ids].filter(i => marks.get(i) === r).length / ids.size;
  const three = (t: PlayingTempo): [number, number, number] | null => { const x = t.spread; return x && [x.low, x.mean, x.high]; };
  return { right: right / n, near: near / n, lost: lost / n, sureWrong: sureWrong / n, apart: middle(apart), jumps: jumps / (end - LEAD) * 60, heard: share('heard'), missed: share('missed'), truth: three(real) ?? [0, 0, 0], measured: three(measure), speedOff: Math.exp(middle(speed)) - 1, cost: cost / (end - LEAD) };
}
