// The performance follower's behaviour on a made-up tune; its measurements on recordings are in experiments/performance-follower/.
import { describe, expect, it } from 'vitest';
import { Follower, type HeardNote } from '../../src/follow/follower.ts';

const BEAT = 0.6, bars = Array.from({ length: 13 }, (_, i) => i * 4);
const notes = Array.from({ length: 48 }, (_, i) => ({ beat: i, midi: 45 + (i * 7 + Math.floor(i / 4) * 3) % 23 }));
const play = (from: number, to: number, at: number): HeardNote[] => notes.slice(from, to).map((n, i) => ({ time: at + i * BEAT, midi: n.midi }));
const inside = (f: Follower, beat: number) => f.belief().zone.some(z => z.from <= beat + 0.1 && z.to >= beat - 0.1);

describe('performance follower', () => {
  it('waits for the first note', () => {
    const f = new Follower({ notes, bars }, 100); f.advance(3, []);
    expect(f.belief().best).toBeLessThan(0.5); expect(f.belief().paused).toBeGreaterThan(0.5);
  });
  it('narrows while playing, stretches over missing notes and narrows again', () => {
    const f = new Follower({ notes, bars }, 100), heard = [...play(0, 11, 1), ...play(13, 18, 1 + 13 * BEAT)];
    f.advance(1 + 10.5 * BEAT, heard.filter(n => n.time < 1 + 10.5 * BEAT)); const sure = f.belief().width;
    expect(sure).toBeLessThan(1.5); expect(inside(f, 10.5)).toBe(true);
    f.advance(1 + 12.8 * BEAT, []); expect(f.belief().width).toBeGreaterThan(sure * 1.8); expect(inside(f, 12.8)).toBe(true);
    f.advance(1 + 17.5 * BEAT, heard.filter(n => n.time > 1 + 12.8 * BEAT)); expect(f.belief().width).toBeLessThan(1.5); expect(inside(f, 17.5)).toBe(true);
  });
  it('settles on having stopped, then finds a restart from the previous bar', () => {
    const f = new Follower({ notes, bars }, 100), stopped = 1 + 14 * BEAT; f.advance(stopped, play(0, 14, 1));
    f.advance(stopped + 4, []); expect(f.belief().paused).toBeGreaterThan(0.5); expect(f.belief().best).toBeLessThan(15);
    const again = play(8, 14, stopped + 4); f.advance(stopped + 4 + 5.5 * BEAT, again);
    expect(Math.abs(f.belief().best - 13.5)).toBeLessThan(1);
  });
  it('follows a player who reaches the end and plays it again', () => {
    const f = new Follower({ notes, bars }, 100), again = 1 + 48 * BEAT + 1.5; f.advance(again, play(0, 48, 1));
    f.advance(again + 3.5 * BEAT, play(0, 4, again)); expect(Math.abs(f.belief().best - 3.5)).toBeLessThan(1);
  });
  it('does not wait at the end while notes from elsewhere are played', () => {
    // Half the speed, then nothing that is written: neither may send it to the last bar to stay.
    const slow = new Follower({ notes, bars }, 200), at = (i: number) => 1 + i * BEAT; let atEnd = 0;
    for (let i = 0; i < 30; i++) { slow.advance(at(i) + 0.5, [{ time: at(i), midi: notes[i]!.midi }]); if (slow.belief().best > 46) atEnd++; }
    expect(atEnd).toBeLessThan(4);
    const lost = new Follower({ notes, bars }, 100); lost.advance(at(24), play(0, 24, 1)); atEnd = 0;
    for (let i = 0; i < 24; i++) { lost.advance(at(24) + (i + 1) * 0.35, [{ time: at(24) + i * 0.35 + 0.1, midi: 45 + (i * 11) % 23 }]); if (lost.belief().best > 46) atEnd++; }
    expect(atEnd).toBeLessThan(4);
  });
  it('adapts to a player slower than the target', () => {
    const f = new Follower({ notes, bars }, 120); f.advance(1 + 23.5 * BEAT, play(0, 24, 1));
    expect(Math.abs(f.belief().best - 23.5)).toBeLessThan(1);
  });
});
