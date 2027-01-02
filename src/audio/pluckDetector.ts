/**
 * When something was struck, whatever it was: a muffled string, a dead note or a wrong one as much as a note that the
 * listener makes out (./noteOnsets.ts). A string that rings on is not struck again, so somebody who has stopped is
 * quiet here even while the last chord sounds (docs/play-along.md, The target beat). Pure.
 *
 * The sound is split into an octave or so each, because a soft note over ringing strings is louder only in some of them. A
 * pluck is a sudden rise in two at once, over what was there just before and over the room.
 */
export const PLUCK = {
  /** The middle of each part, in Hz. */
  parts: [160, 320, 640, 1280, 2560, 5120],
  /** Seconds in a slice. */
  slice: 0.01,
  /** A part rises by this many dB over the loudest of `before` slices, those before the last, and stands this far over the room. */
  rise: 5, room: 8, before: 4,
  /** This many parts at once, */
  together: 2,
  /** and this long before another can be told from it. */
  rest: 0.08,
  /** The room is the quietest it has been, over this many seconds, forgotten at this many dB a second. */
  quiet: 0.1, forget: 0.5,
};

/** One part of the sound: a band-pass filter, and how loud it has been. */
class Part {
  private x1 = 0; private x2 = 0; private y1 = 0; private y2 = 0;
  private readonly b: number; private readonly a1: number; private readonly a2: number;
  private power = 0;
  private readonly recent: number[] = [];
  private smooth = NaN;
  private room = Infinity;
  constructor(hz: number, sampleRate: number) {
    const w = 2 * Math.PI * hz / sampleRate, alpha = Math.sin(w) / (2 * 1.2), a0 = 1 + alpha;
    this.b = alpha / a0; this.a1 = -2 * Math.cos(w) / a0; this.a2 = (1 - alpha) / a0;
  }
  add(x: number) {
    const y = this.b * (x - this.x2) - this.a1 * this.y1 - this.a2 * this.y2;
    this.x2 = this.x1; this.x1 = x; this.y2 = this.y1; this.y1 = y;
    this.power += y * y;
  }
  /** The end of a slice: whether it rose in it. */
  close(samples: number, settled: boolean): boolean {
    const { recent } = this, level = 10 * Math.log10(this.power / samples + 1e-12);
    this.power = 0;
    this.smooth = Number.isNaN(this.smooth) ? level : this.smooth + (level - this.smooth) * PLUCK.slice / PLUCK.quiet;
    if (settled) this.room = Math.min(this.room + PLUCK.forget * PLUCK.slice, this.smooth);
    // The slice before may hold the beginning of it, so it is left out.
    const rose = recent.length > PLUCK.before && level > Math.max(...recent.slice(0, PLUCK.before)) + PLUCK.rise && level > this.room + PLUCK.room;
    recent.push(level);
    if (recent.length > PLUCK.before + 1) recent.shift();
    return rose;
  }
}

export class PluckDetector {
  private readonly parts: Part[];
  private readonly size: number;
  private filled = 0;
  private done = 0;
  private last = -Infinity;
  constructor(private readonly sampleRate: number) {
    this.size = Math.max(1, Math.round(PLUCK.slice * sampleRate));
    this.parts = PLUCK.parts.filter(hz => hz < 0.4 * sampleRate).map(hz => new Part(hz, sampleRate));
  }
  /** Samples that follow on from the last; the seconds, from the first sample of all, at which something was struck in them. */
  push(samples: Float32Array): number[] {
    const struck: number[] = [];
    for (const x of samples) {
      for (const part of this.parts) part.add(x);
      if (++this.filled < this.size) continue;
      const at = this.done++ * this.size / this.sampleRate;
      this.filled = 0;
      let rising = 0;
      // The first moments are not yet the room.
      for (const part of this.parts) if (part.close(this.size, at > PLUCK.quiet)) rising++;
      if (rising >= PLUCK.together && at - this.last >= PLUCK.rest) { struck.push(at); this.last = at; }
    }
    return struck;
  }
}
