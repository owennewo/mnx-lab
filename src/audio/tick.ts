/**
 * The tick a take is counted in with, and can be played along to (docs/play-along.md, Microphone). Pure.
 *
 * A few milliseconds of noise with the low end taken out. It has no pitch, so the listener finds no note in it, where the
 * click the mix plays (./native/click.ts) is a beep and is heard as one. harness/conformance/tick.test.ts holds it to that.
 */
const SECONDS = 0.02, DECAY = 300;

export function tickSamples(rate: number, loud = 1): Float32Array<ArrayBuffer> {
  const out = new Float32Array(Math.round(SECONDS * rate));
  let seed = 1, one = 0, two = 0;
  for (let i = 0; i < out.length; i++) {
    seed = (seed * 16807) % 2147483647;
    const noise = seed / 1073741823.5 - 1, at = i / rate;
    // The second difference: little is left below a few kHz, where the notes are.
    out[i] = loud * (noise - 2 * one + two) / 4 * (at < 0.001 ? at / 0.001 : Math.exp(-(at - 0.001) * DECAY));
    two = one;
    one = noise;
  }
  return out;
}
