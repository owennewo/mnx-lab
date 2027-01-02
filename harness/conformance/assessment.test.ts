// Stars for a take (src/follow/assessment.ts; docs/play-along.md, Stars), on a made-up tune whose player and listener are known.
import { describe, expect, it } from 'vitest';
import { assess, NOTE_STARS, stretchesOf, syncLines, type Original, type Stretch } from '../../src/follow/assessment.ts';
import type { FollowScore, HeardNote, NoteResult } from '../../src/follow/contract.ts';
import { earsFor, packNotes, unpackNotes } from '../../src/follow/ears.ts';
import { PerformanceRecorder, type PerformanceLog } from '../../src/follow/performanceLog.ts';

const BARS = 24, score: FollowScore = { notes: Array.from({ length: BARS * 4 }, (_, i) => ({ id: `n${i}`, beat: i, duration: 1, midi: 50 + (i * 5) % 12 })),
  bars: Array.from({ length: BARS }, (_, i) => ({ from: i * 4, to: i * 4 + 4 })), end: BARS * 4, tempo: [{ beat: 0, scale: 1 }] };
/** When each beat is played, by how long each bar's beats are. */
const clock = (pace: (bar: number) => number) => { const at = [1]; for (let i = 0; i < BARS * 4; i++) at.push(at[i]! + pace(i >> 2)); return at; };
const steady: (bar: number) => number = () => 0.5;
/** A take in which the listener heard only these, and these strangers too. */
function take(heard: (i: number) => boolean, pace = steady, strangers: HeardNote[] = [], notes = score.notes.length): Stretch {
  const at = clock(pace), mine = score.notes.slice(0, notes), results: NoteResult[] = mine.map((n, i) => heard(i) ? { id: n.id, result: 'heard', at: at[i]! } : { id: n.id, result: 'missed' });
  return { score, bpm: 100, results, heard: [...mine.flatMap((n, i) => heard(i) ? [{ midi: n.midi, time: at[i]! }] : []), ...strangers].sort((a, b) => a.time - b.time) };
}
function original(heard: (i: number) => boolean, pace = steady): Original {
  const at = clock(pace);
  return { lines: [...score.bars.map((b): [number, number] => [at[b.from]!, b.from]), [at[BARS * 4]!, BARS * 4]], heard: score.notes.flatMap((n, i) => heard(i) ? [{ midi: n.midi, time: at[i]! + 0.03 }] : []) };
}
const stars = (stretch: Stretch, by: Original | null) => { const { flow, notes } = assess([stretch], by); return [notes?.stars, flow?.stars]; };
const all = () => true, most = (i: number) => i % 5 < 3;

describe('stars for notes', () => {
  it('do not count what the listener cannot hear in the original either', () => {
    expect(assess([take(most)], original(most)).notes).toMatchObject({ stars: 5, approximate: false });
    // Without the original nobody can say, and with one it hears well they left notes out.
    expect(assess([take(most)], null).notes).toMatchObject({ stars: 3, approximate: true });
    expect(assess([take(most)], original(all)).notes).toMatchObject({ stars: 2.5, approximate: false });
  });
  it('are approximate where the original is another arrangement', () => {
    expect(assess([take(all)], original(i => i % 4 === 0)).notes).toMatchObject({ stars: 5, approximate: true });
  });
  it('are fewer for wrong notes, but not for overtones or a note heard twice', () => {
    const at = clock(steady), beside = (up: number, every: number) => score.notes.flatMap((n, i) => i % every ? [] : [{ midi: n.midi + up, time: at[i]! + 0.05 }]);
    expect(assess([take(all, steady, beside(12, 2))], original(all)).notes!.score).toBe(1);
    expect(assess([take(all, steady, beside(0, 2))], original(all)).notes!.score).toBe(1);
    const wrong = assess([take(all, steady, beside(-20, 3))], original(all));
    expect(wrong.measures!.wrong).toBeCloseTo(0.25, 2);
    expect(wrong.notes!.stars).toBe(3);
  });
  it('count a passage each time it is played', () => {
    const { measures, notes } = assess([take(all), take(i => i % 2 === 0)], original(all));
    expect([measures!.due, measures!.found, notes!.stars]).toEqual([192, 144, 3]);
  });
  it('go down by halves, and never below one', () => {
    const given = (percent: number) => assess([take(i => i * 37 % 100 < percent)], original(all)).notes!;
    const each = [99, 94, 90, 84, 75, 65, 55, 42].map(given);
    for (const { stars, score } of each) expect(stars, `${score}`).toBe(5 - NOTE_STARS.findIndex(s => score >= s) / 2);
    expect(each.map(n => n.stars)).toEqual([5, 4.5, 4, 3.5, 3, 2.5, 2, 1.5]);
  });
  it('are three to three and a half for 70% where 80% is usual', () => {
    const notes = assess([take(i => i * 37 % 100 < 70)], null).notes!;
    expect(notes.score).toBeCloseTo(0.7 / 0.8, 1);
    expect(notes.stars).toBe(3.5);
  });
  it('are capped where they stopped again and again, however many were right', () => {
    const halting = take(all, steady), late = (i: number) => 3 * Math.floor(i / 20), at = clock(steady);
    const stops = { ...halting, results: halting.results.map((r, i) => ({ ...r, at: at[i]! + late(i) })), heard: score.notes.map((n, i) => ({ midi: n.midi, time: at[i]! + late(i) })) };
    const { notes, flow, measures } = assess([stops], original(all));
    expect([notes!.score, notes!.stars, measures!.stops, measures!.capped]).toEqual([1, 3.5, 4, { stars: 3.5, why: 'stops' }]);
    expect(flow!.score).toBeCloseTo(20 / 24, 5);
  });
  it('count what the follower passed over while it was unsure, but not bars that were skipped', () => {
    const played = take(all), without = (from: number, to: number) => ({ ...played, results: played.results.filter((_, i) => i < from || i >= to) });
    expect([without(40, 50), without(40, 56), without(20, 60)].map(s => assess([s], original(all)).measures!.due)).toEqual([96, 96, 56]);
  });
  it('are not given for too little, or for another piece', () => {
    expect(assess([take(all, steady, [], 12)], original(all))).toMatchObject({ flow: null, notes: null, advice: null, problem: 'little' });
    const at = clock(steady), strangers = score.notes.flatMap((n, i) => [20, 21].map(down => ({ midi: n.midi - down, time: at[i]! + 0.1 })));
    expect(assess([take(all, steady, strangers)], original(all))).toMatchObject({ notes: null, problem: 'another' });
  });
});
describe('flow', () => {
  const waver = (bar: number) => bar % 2 ? 0.5 : 0.65;
  it('does not ask for the tempo aimed for, only an even one', () => {
    expect(stars(take(all, () => 1.4), original(all))).toEqual([5, 5]);
    const { measures, advice } = assess([take(all, () => 1.2)], null);
    expect([measures!.bpm, measures!.target]).toEqual([expect.closeTo(50, 3), 100]);
    expect(advice).toMatchObject({ bars: null, why: 'well', bpm: expect.closeTo(50 / 0.9, 3) });
  });
  it('asks for the one aimed for where it was not even: rushing half of it is not in time', () => {
    const { flow, advice, measures } = assess([take(all, bar => bar < 10 ? 0.6 : 0.4)], null);
    expect(flow!.score).toBeCloseTo(10 / 24, 1);
    expect(measures!.longest).toMatchObject({ bars: 10, from: 0, to: 36 });
    expect(advice).toMatchObject({ why: 'fast', bpm: 100, played: expect.closeTo(150, 0) });
  });
  it('names the bars that slowed down, and has the worst of them practised slower', () => {
    const { measures, flow, advice } = assess([take(all, bar => bar === 5 || bar === 9 || bar === 10 ? 0.8 : 0.6)], original(all));
    expect(measures!.bars.filter(b => b.flow !== 'time').map(b => b.beat)).toEqual([20, 36, 40]);
    expect([measures!.stops, flow!.stars, measures!.longest!.bars]).toEqual([0, 4.5, 13]);
    expect(advice).toMatchObject({ bars: { from: 36, to: 40 }, why: 'slow', played: expect.closeTo(77, -1) });
  });
  it('counts a bar they went back from, and a passage gone round each time', () => {
    const { measures, advice } = assess([take(all, steady, [], 40), take(all)], null);
    expect(measures!.timed).toBe(34);
    expect(measures!.longest!.bars).toBe(24);
    expect(advice!.why).toBe('fast');
  });
  it('allows the time to be stretched where the original stretches it, and nowhere else', () => {
    expect(stars(take(all, waver), original(all))[1]).toBeLessThan(5);
    expect(stars(take(all, waver), original(all, waver))[1]).toBe(5);
    expect(stars(take(all), original(all, waver))[1]).toBe(5);
    expect(stars(take(all, bar => waver(bar + 1)), original(all, waver))[1]).toBeLessThan(5);
  });
});
it('judges a saved take by the sound\'s own clock, not the page\'s, which slips when the computer is busy', () => {
  const at = clock(steady), log = new PerformanceRecorder({}, '', 0), slipped = (t: number) => t + 3 * Math.sin(t / 8);
  log.start({ score, from: 0, bpm: 120 }, 0);
  for (let i = 0, until = 0.05; until < at.at(-1)!; until += 0.05) {
    const heard: HeardNote[] = [];
    while (at[i]! < until && i < score.notes.length) heard.push({ midi: score.notes[i]!.midi, time: at[i++]! });
    log.hear(50, slipped(until), heard.map(n => ({ ...n, time: slipped(n.time) })));
    log.sounded(0, until, heard);
  }
  const saved = JSON.parse(log.finish([])) as PerformanceLog, older = { ...saved, starts: saved.starts.map(({ sounded: _, ...s }) => s) };
  const given = (l: PerformanceLog) => { const { flow, notes } = assess(stretchesOf(l), original(all)); return [notes?.stars, flow?.stars]; };
  expect(given(saved)).toEqual([5, 5]);
  expect(given(older)[1]).toBeLessThan(4);
});
it('puts a sync on the beats, and passes over what goes backwards', () => {
  const point = (bar: number, seconds: number, offset = 0) => ({ bar, seconds, offset });
  expect(syncLines([point(0, 1), point(0, 2, 240), point(1, 3), point(1, 2.5, 100), point(BARS, 99), point(BARS + 1, 100)], score.bars)).toEqual([[1, 0], [2, 2], [3, 4], [99, BARS * 4]]);
});
it('keeps what was heard as numbers, with who heard it', () => {
  expect(unpackNotes(packNotes([{ time: 1.2344, midi: 60 }]))).toEqual([{ time: 1.234, midi: 60 }]);
  expect([earsFor(0), earsFor(52), earsFor(-30)]).toEqual(['1', '1+52', '1-30']);
});
