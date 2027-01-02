// The target beat of a take (docs/play-along.md): it leads, holds, goes quiet and comes back at a bar line. The player and the
// follower are played here by hand, so what is judged is the beat and not the listening.
import { describe, expect, it } from 'vitest';
import type { FollowScore, HeardNote } from '../../src/follow/contract.ts';
import { Following } from '../../src/playalong/following.ts';
import { TargetBeat, targetWord } from '../../src/playalong/targetBeat.ts';

const DT = 1 / 30, LATE = 0.3;
interface Options { bars?: number; length?: number; pulse?: number; step?: number; tempo?: FollowScore['tempo']; loop?: boolean; bpm?: number; begin?: number | null }
function setUp({ bars = 8, length = 4, pulse = 1, step = 1, tempo = [], loop = false, bpm = 60, begin = 0 }: Options = {}) {
  const end = bars * length;
  const notes = Array.from({ length: Math.round(end / step) }, (_, i) => ({ id: `n${i}`, beat: i * step, duration: step, midi: 50 + (i * 5) % 23 }));
  const score: FollowScore = { notes, bars: Array.from({ length: bars }, (_, i) => ({ from: i * length, to: (i + 1) * length })), end, tempo };
  const pulses = Array.from({ length: Math.round(end / pulse) }, (_, i) => ({ from: i * pulse, to: (i + 1) * pulse }));
  const target = new TargetBeat(score, pulses, 0, bpm, loop);
  if (begin !== null) target.begin(begin);
  return { score, target, notes };
}
/** Note `i` is played at `times[i]`; null is never heard, as it is when it is played too softly. */
function play(made: ReturnType<typeof setUp>, times: readonly (number | null)[], until: number, from = 0, plucks?: readonly number[]) {
  const { target, notes } = made, seen: { at: number; mood: string; line: number | null; you: number | null; gap: number; since: number | null; due: number | null; alpha: number; pace: number | null; word: string | null }[] = [], ticks: number[] = [];
  const order = times.flatMap((time, i) => (time === null ? [] : [{ time, note: notes[i % notes.length]! }]));
  let sent = from;
  for (let k = 1, next = 0; from + k * DT < until; k++) {
    const now = from + k * DT, heard: HeardNote[] = [], told = [];
    for (; next < order.length && order[next]!.time < now - LATE; next++) {
      const { time, note } = order[next]!;
      heard.push({ time, midi: note.midi, confidence: 1 } as HeardNote);
      told.push({ id: note.id, result: 'heard' as const, at: time });
    }
    target.hear({ audioTime: now - LATE, phase: 'playing', stopped: 0, places: [], notes: told } as never, heard, plucks?.filter(t => t < now - LATE && t >= now - LATE - DT));
    target.frame(now, DT);
    ticks.push(...target.ticks(sent, now + 0.3).filter(t => t > (ticks.at(-1) ?? -1) + 0.3));
    sent = Math.max(sent, now + 0.3);
    seen.push({ at: now, ...target.picture, word: targetWord(target.picture) });
  }
  return { seen, ticks, at: (time: number) => seen.find(s => s.at >= time)! };
}
const steady = (count: number, each = 1, from = 0) => Array.from({ length: count }, (_, i) => from + i * each);

describe('the target beat', () => {
  it('leads at the tempo chosen, with whoever plays at it', () => {
    const { seen, ticks } = play(setUp(), steady(20), 18);
    expect(seen.every(s => s.mood === 'on' && Math.abs(s.line! - s.at) < 1e-6 && Math.abs(s.you! - s.at) < 0.05)).toBe(true);
    expect(ticks.slice(0, 17).map(t => Math.round(t * 1000) / 1000)).toEqual(steady(17));
  });
  it('goes on through notes that were not heard, saying how far back the last one was', () => {
    const { seen, at } = play(setUp(), steady(20).map(t => (t === 6 ? null : t)), 15);
    expect(seen.every(s => s.mood === 'on')).toBe(true);
    expect(at(7.1).since).toBeCloseTo(5, 1);
    expect(at(9).since).toBeNull();
  });
  it('keeps its tempo while they fall behind, and shows by how much', () => {
    const { at } = play(setUp(), steady(20).map(t => (t < 6 ? t : t + 0.8)), 9.5);
    expect(at(9.4)).toMatchObject({ mood: 'off' });
    expect(at(9.4).line).toBeCloseTo(9.4, 1);
    expect(at(9.4).you!).toBeLessThan(8.8);
    expect(at(9.4).gap).toBeGreaterThan(0.4);
  });
  it('gives way at a bar line to somebody who stays behind it at the tempo', () => {
    const { at } = play(setUp(), steady(20).map(t => (t < 6 ? t : t + 0.8)), 16);
    expect(at(15)).toMatchObject({ mood: 'on' });
    expect(at(15).line).toBeCloseTo(14.2, 1);
  });
  it('is not believed to be off for one stray note', () => {
    const made = setUp(), times = steady(20);
    times[7] = 7.9;
    times[8] = 8;
    expect(play(made, times, 12).seen.every(s => s.mood === 'on')).toBe(true);
  });
  it('goes quiet when they stop, and comes back at a bar line, where they are', () => {
    // Beat 10 comes at 18 rather than 10.
    const { seen, ticks, at } = play(setUp(), steady(28).map(t => (t < 10 ? t : t + 8)), 30);
    expect(at(11).mood).toBe('on');
    expect(at(14)).toMatchObject({ mood: 'quiet', line: null, you: null });
    expect(ticks.some(t => t > 13 && t < 20)).toBe(false);
    const back = seen.find(s => s.at > 14 && s.mood === 'on')!;
    expect(back.line! % 4).toBeCloseTo(0, 1);
    expect(back.at - 8).toBeCloseTo(back.line!, 1);
    expect(back.at).toBeLessThan(26);
    // It said where beforehand, and the tick is there from its first beat.
    expect(seen.some(s => s.at < back.at - 0.3 && s.due === Math.round(back.line!))).toBe(true);
    expect(ticks.some(t => Math.abs(t - back.at) < 0.06)).toBe(true);
  });
  it('waits for somebody who plays on but slower', () => {
    const { seen } = play(setUp({ bars: 12 }), steady(30).map(t => (t < 4 ? t : 4 + (t - 4) * 1.4)), 30);
    const quiet = seen.findIndex(s => s.mood === 'quiet');
    expect(quiet).toBeGreaterThan(0);
    expect(seen.slice(quiet).every(s => s.mood === 'quiet')).toBe(true);
  });
  it('waits for the tempo where there was no count', () => {
    const { seen, ticks } = play(setUp({ begin: null }), steady(16, 1, 3), 14);
    expect(seen.find(s => s.at > 3)!.mood).toBe('quiet');
    const back = seen.find(s => s.mood === 'on')!;
    expect(back.line).toBeCloseTo(4, 1);
    expect(Math.min(...ticks)).toBeCloseTo(7, 1);
  });
  it('comes round with a loop', () => {
    const { seen, at } = play(setUp({ bars: 2, loop: true }), steady(30), 26);
    expect(seen.every(s => s.mood === 'on')).toBe(true);
    expect(at(21).line).toBeCloseTo(5, 1);
  });
  it('counts a dotted quarter in six eight', () => {
    // 60 quarters a minute: a dotted quarter every second and a half.
    const { seen, ticks } = play(setUp({ length: 3, pulse: 1.5, step: 0.5 }), steady(40, 0.5), 15);
    expect(seen.every(s => s.mood === 'on')).toBe(true);
    expect(ticks.slice(0, 5).map(t => Math.round(t * 100) / 100)).toEqual([0, 1.5, 3, 4.5, 6]);
  });
  it('goes with the score where its tempo changes', () => {
    // Twice as fast from beat 8.
    const { seen, at, ticks } = play(setUp({ tempo: [{ beat: 8, scale: 2 }] }), steady(24).map(b => (b < 8 ? b : 8 + (b - 8) / 2)), 14);
    expect(seen.every(s => s.mood === 'on')).toBe(true);
    expect(at(10).line).toBeCloseTo(12, 0);
    expect(ticks.filter(t => t >= 8 && t < 10).length).toBe(4);
  });
  it('is over when the music is', () => {
    const { at, ticks } = play(setUp({ bars: 2 }), steady(8), 11);
    expect(at(9)).toMatchObject({ mood: 'quiet', line: null });
    expect(Math.max(...ticks)).toBeCloseTo(7, 1);
  });
});

describe('the target beat, told of every pluck', () => {
  const struck = (times: readonly (number | null)[]) => times.filter(t => t !== null);
  it('goes quiet sooner when nothing at all is struck', () => {
    const times = steady(28, 0.5).map((t, i) => (i < 20 ? t : t + 8)), quiet = (plucks?: readonly number[]) => play(setUp({ step: 0.5 }), times, 18, 0, plucks).seen.find(s => s.mood === 'quiet')!.at;
    // The last is struck at 9.5, and another is due at 10.
    expect(quiet(struck(times))).toBeLessThan(11.5);
    expect(quiet()).toBeGreaterThan(12.2);
  });
  it('goes on with somebody whose notes are not made out, but are struck', () => {
    const played = steady(40, 0.5), heard = played.map(t => (t > 6 && t < 9.4 ? null : t));
    expect(play(setUp({ step: 0.5 }), heard, 18, 0, played).seen.every(s => s.mood === 'on')).toBe(true);
    expect(play(setUp({ step: 0.5 }), heard, 18).seen.some(s => s.mood === 'quiet')).toBe(true);
  });
  it('is not stopped by one note nobody could hear', () => {
    const times = steady(20).map(t => (t === 6 ? null : t));
    expect(play(setUp(), times, 18, 0, struck(times)).seen.every(s => s.mood === 'on')).toBe(true);
  });
  it('is waited for by somebody ahead of it, and is with them when it gets there', () => {
    // A beat and a half ahead by beat 10, where they hold on until it comes.
    const times = steady(20).map(t => (t <= 10 ? t * 0.85 : t)), { seen, at } = play(setUp(), times, 18, 0, struck(times));
    expect(at(8.9)).toMatchObject({ mood: 'off', word: 'ahead' });
    expect(seen.every(s => s.mood !== 'quiet')).toBe(true);
    expect(at(12)).toMatchObject({ mood: 'on', word: null });
  });
  it('says that they play too fast, until they do not', () => {
    const times = steady(40).map(t => (t < 24 ? t / 1.3 : 24 / 1.3 + t - 24)), { seen } = play(setUp({ bars: 12 }), times, 36, 0, struck(times));
    const quiet = seen.filter(s => s.mood === 'quiet'), said = quiet.filter(s => s.word === 'too fast');
    expect(said[0]!.pace).toBeCloseTo(1.3, 1);
    expect(said.length).toBeGreaterThan(quiet.length / 2);
    expect(seen.at(-1)).toMatchObject({ mood: 'on', word: null });
  });
});

describe('the cursor of a take', () => {
  it('goes with the beat while it leads, and back to where the follower has them when it stops', () => {
    const made = setUp(), following = new Following();
    following.place(0, made.target);
    const estimate = (time: number) => ({ audioTime: time, phase: 'waiting', stopped: 0, places: [{ beat: 0, beatsPerSecond: 0, probability: 1, back: 0, ahead: 0 }], notes: [] }) as never;
    const at: number[] = [];
    for (let k = 1; k * DT < 6; k++) { following.receive(estimate(k * DT - LATE)); following.frame({ end: 32, notes: [] }, k * DT, DT); at.push(following.cursor.beat); }
    // Nobody played: the beat was given its two beats, and the cursor is back at the start.
    expect(Math.max(...at)).toBeGreaterThan(1.5);
    expect(at.at(-1)).toBeCloseTo(0, 1);
  });
});
