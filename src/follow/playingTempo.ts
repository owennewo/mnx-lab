/**
 * How fast somebody has been playing, from the written notes they were heard to play and when. Pure.
 *
 * Measured over a beat at a time, or from one note to the next where that is longer, so that a few
 * hundredths of a second either way do not count for much. A stop is not slow playing, and is left out.
 */
import type { Beat } from './contract.ts';

export interface TempoSpread { /** Quarter notes a minute: a tenth of the music was slower than `low`, a tenth faster than `high`; `mean` is all of it over the time it took. */ readonly low: number; readonly mean: number; readonly high: number; /** Over the last few beats. */ readonly now: number; /** Beats measured. */ readonly beats: number }
/** Seconds between two notes that are a stop, when they are also this many times longer than usual. */
const STOP = { seconds: 8, times: 4 };

/** Nearer the tempo aimed for than this is on it. */
const ON = 0.03;
/** A tempo against the one aimed for, in words: "12% slow". */
export function pace(bpm: number, target: number): string {
  const off = bpm / target - 1;
  return Math.abs(off) < ON ? 'On tempo' : `${Math.round(Math.abs(off) * 100)}% ${off < 0 ? 'slow' : 'fast'}`;
}

export class PlayingTempo {
  private readonly spans: { beats: number; seconds: number }[] = [];
  private from: { beat: Beat; time: number } | null = null;
  private last: { beat: Beat; time: number } | null = null;
  /** A written note was played. `scale`: the written tempo there, relative to the opening one, which the tempos measured are counted at. */
  add(beat: Beat, time: number, scale = 1) {
    const { last } = this;
    if (last && Math.abs(beat - last.beat) < 0.02) return;
    const usual = this.spans.length ? this.total() : 0, gap = last ? time - last.time : 0;
    if (!last || beat < last.beat || beat > last.beat + 4 || gap <= 0 || (gap > STOP.seconds && usual > 0 && gap > STOP.times * (beat - last.beat) * 60 / usual)) { this.from = this.last = { beat, time }; return; }
    this.last = { beat, time };
    const beats = (beat - this.from!.beat) / scale, seconds = time - this.from!.time;
    if (beats < 0.99 && seconds < 1.5) return;
    this.spans.push({ beats, seconds });
    this.from = this.last;
  }
  private total() { let beats = 0, seconds = 0; for (const s of this.spans) { beats += s.beats; seconds += s.seconds; } return 60 * beats / seconds; }
  get spread(): TempoSpread | null {
    if (this.spans.length < 3) return null;
    const by = this.spans.map(s => ({ bpm: 60 * s.beats / s.seconds, beats: s.beats })).sort((a, b) => a.bpm - b.bpm), beats = by.reduce((a, s) => a + s.beats, 0);
    const at = (share: number) => { let sum = 0; for (const s of by) if ((sum += s.beats) >= beats * share) return s.bpm; return by.at(-1)!.bpm; };
    const late = this.spans.slice(-4);
    return { low: at(0.1), mean: this.total(), high: at(0.9), beats, now: 60 * late.reduce((a, s) => a + s.beats, 0) / late.reduce((a, s) => a + s.seconds, 0) };
  }
}
