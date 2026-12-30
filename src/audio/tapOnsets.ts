/** Finds taps and knocks in the microphone's samples: a sudden sharp sound, whatever its pitch (docs/play-along.md, Calibration). Pure. */

/** Samples in a slice: about a millisecond. */
const SLICE = 64;
/** A tap is this many times the power of what came before it (15 dB), and louder than this (-70 dB). */
const SUDDEN = 30, AUDIBLE = 1e-7;
/** Seconds after one before the next can begin: its own echoes, and the key coming up. */
const REST = 0.12;
/** Seconds over which what came before is averaged. */
const BEFORE = 0.05;

export class TapDetector {
  private background = 0;
  private last = 0;
  private seen = 0;
  private quietUntil = 0;
  constructor(private readonly sampleRate: number) {}
  /** `end`: the time just after the last sample. Returns when each tap in the block began. */
  push(samples: Float32Array, end: number): number[] {
    const found: number[] = [], ease = SLICE / this.sampleRate / BEFORE;
    for (let from = 0; from + SLICE <= samples.length; from += SLICE) {
      let power = 0;
      for (let i = from; i < from + SLICE; i++) {
        // The difference between neighbours: a tap is sharp, and hum and rumble are not.
        const sharp = samples[i]! - this.last;
        this.last = samples[i]!;
        power += sharp * sharp / SLICE;
      }
      const at = end - (samples.length - from) / this.sampleRate;
      if (this.seen > BEFORE && at >= this.quietUntil && power > AUDIBLE && power > this.background * SUDDEN) {
        found.push(at);
        this.quietUntil = at + REST;
      }
      this.seen += SLICE / this.sampleRate;
      this.background += (power - this.background) * Math.min(1, ease);
    }
    return found;
  }
}
