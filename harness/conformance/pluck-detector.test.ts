// What was struck, whatever it was (src/audio/pluckDetector.ts): on made-up strings over the hiss of a room.
import { describe, expect, it } from 'vitest';
import { PluckDetector } from '../../src/audio/pluckDetector.ts';

const RATE = 48000;
let seed = 7;
const random = () => ((seed = seed * 16807 % 2147483647) / 2147483647) * 2 - 1;
/** `ring`: seconds it takes to fade; a muffled one is gone at once and has hardly a pitch. */
interface Pluck { at: number; hz: number; loud: number; ring: number }
function sound(seconds: number, plucks: readonly Pluck[]): Float32Array {
  const out = Float32Array.from({ length: seconds * RATE }, () => 0.002 * random());
  for (const { at, hz, loud, ring } of plucks) for (let i = Math.round(at * RATE), t = 0; i < out.length && t < 6 * ring; i++, t += 1 / RATE) {
    for (let k = 1; k < 25; k++) out[i]! += loud / k * Math.exp(-t * (1 + k / 2) / ring) * Math.sin(2 * Math.PI * hz * k * t);
    out[i]! += 0.3 * loud * Math.exp(-t / 0.01) * random();
  }
  return out;
}
const found = (samples: Float32Array, block = 512) => { const d = new PluckDetector(RATE), at: number[] = []; for (let i = 0; i < samples.length; i += block) at.push(...d.push(samples.subarray(i, i + block))); return at; };
const near = (at: readonly number[], t: number) => at.some(a => Math.abs(a - t) < 0.04);

describe('plucks', () => {
  it('are heard whether they ring or are muffled, over those still ringing', () => {
    const plucks = Array.from({ length: 16 }, (_, i) => ({ at: 1 + i * 0.4, hz: [110, 147, 196, 247, 330][i % 5]!, loud: i % 4 ? 0.12 : 0.09, ring: i % 4 ? 1.2 : 0.03 }));
    const at = found(sound(9, plucks));
    // One can hide under the same pitch still ringing, but never two in a row, which is what a stop is judged by.
    const missed = plucks.map(p => !near(at, p.at));
    expect(missed.filter(Boolean).length).toBeLessThan(3);
    expect(missed.some((m, i) => m && missed[i + 1])).toBe(false);
    expect(at.length).toBeLessThan(plucks.length + 4);
  });
  it('are not heard in the room, nor in strings left to ring', () => {
    const at = found(sound(12, [82, 123, 165, 208].map((hz, i) => ({ at: 2 + i * 0.01, hz, loud: 0.15, ring: 2.5 }))));
    expect(at.filter(t => t < 1.9 || t > 2.3)).toEqual([]);
    expect(near(at, 2)).toBe(true);
  });
  it('are the same however the sound arrives', () => {
    const s = sound(3, [{ at: 1, hz: 110, loud: 0.1, ring: 1 }, { at: 2, hz: 196, loud: 0.1, ring: 1 }]);
    expect(found(s, 128)).toEqual(found(s, 4096));
  });
});
