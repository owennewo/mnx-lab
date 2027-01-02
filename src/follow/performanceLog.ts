/**
 * What a follower was told and what it heard, so that a performance can be followed again (docs/play-along.md). Pure.
 *
 * It is written into the sound's own file (../audio/flac.ts). The same follower given the same steps says the same
 * things; a later one can be given them too, or the sound itself, to see whether it does better. Times are in seconds
 * on the page's clock since the first sample, less the microphone's delay, unless they say otherwise.
 */
import type { Estimate, FollowScore, HeardNote, Start } from './contract.ts';

/** What the page says of where it was played: the piece, the version, the build. */
export type Whereabouts = Readonly<Record<string, string | boolean | null>>;
export interface LoggedStart {
  /** Which of `scores`. */
  readonly score: number;
  readonly from: number;
  readonly bpm: number;
  /** How much of the sound had been heard when it was told, in seconds of the file. */
  readonly at: number;
  /** When the follower counts from; null if it never began. */
  zero: number | null;
  /** Each time it was told something: up to when, then a pitch and a time for each note, all counted from `zero`. */
  readonly steps: number[][];
  /**
   * The same by the sound's own clock, for judging the playing by. The page's clock is matched to it from when blocks
   * arrive, and slips by seconds when the computer is too busy to listen as fast as they play. Older logs have none.
   */
  readonly sounded?: number[][];
}
export interface PerformanceLog {
  readonly format: 'mnx-lab-performance/1';
  readonly where: Whereabouts;
  /** When listening began. */
  readonly playedAt: string;
  /** Seconds taken off for the microphone: what the browser said, and what calibration found. */
  readonly latency: number;
  readonly scores: readonly FollowScore[];
  readonly starts: readonly LoggedStart[];
  /** A time in the file and the same moment on this log's clock, where the two moved against each other. */
  readonly clock: readonly (readonly [number, number])[];
  /** Where the cursor was on the screen: when, and the beat. */
  readonly shown: readonly (readonly [number, number])[];
}

/** A tenth of a millisecond: finer means nothing here, and the follower is told what the log says. */
export const exact = (seconds: number) => Math.round(seconds * 1e4) / 1e4;

export class PerformanceRecorder {
  private readonly scores: string[] = [];
  private readonly starts: LoggedStart[] = [];
  private readonly clock: [number, number][] = [];
  private began: number | null = null;
  /** The first note heard, and the last. */
  private first = Infinity;
  private last = -Infinity;
  private readonly where: Whereabouts;
  private readonly playedAt: string;
  private readonly latency: number;
  constructor(where: Whereabouts, playedAt: string, latency: number) { this.where = where; this.playedAt = playedAt; this.latency = latency; }

  start({ score, from, bpm }: Start, at: number) {
    // One that was told nothing was never played from: another takes its place.
    if (this.starts.length && this.starts.at(-1)!.zero === null) this.starts.pop();
    const said = JSON.stringify(score);
    let i = this.scores.indexOf(said);
    if (i < 0) i = this.scores.push(said) - 1;
    this.starts.push({ score: i, from, bpm, at: exact(at), zero: null, steps: [], sounded: [] });
  }
  /** `shift`: what to add to a time in the file for the page's clock. */
  sound(at: number, shift: number) {
    this.began ??= shift;
    const ahead = at + shift - this.began, last = this.clock.at(-1);
    if (!last || Math.abs(ahead - at - (last[1] - last[0])) > 0.001) this.clock.push([exact(at), exact(ahead)]);
  }
  hear(zero: number, until: number, notes: readonly HeardNote[]) {
    const start = this.starts.at(-1)!;
    start.zero ??= exact(zero - (this.began ?? zero));
    start.steps.push([until, ...notes.flatMap(n => [n.midi, n.time])]);
  }
  /** The same by the sound's own clock. `zero`: where in the file it counts from, in seconds. */
  sounded(zero: number, until: number, notes: readonly HeardNote[]) {
    this.starts.at(-1)!.sounded!.push([until, ...notes.flatMap(n => [n.midi, n.time])]);
    for (const { time } of notes) { this.first = Math.min(this.first, zero + time); this.last = Math.max(this.last, zero + time); }
  }
  /** Seconds from the first note heard to the last. */
  get played() { return Math.max(0, this.last - this.first); }
  /** `shown`: times on the page's clock. */
  finish(shown: readonly (readonly [number, number])[]): string {
    const began = this.began ?? 0;
    const log: PerformanceLog = { format: 'mnx-lab-performance/1', where: this.where, playedAt: this.playedAt, latency: this.latency,
      scores: this.scores.map(s => JSON.parse(s) as FollowScore), starts: this.starts, clock: this.clock,
      shown: shown.map(([time, beat]) => [Math.round((time - began) * 100) / 100, Math.round(beat * 100) / 100] as const) };
    return JSON.stringify(log);
  }
}

/** Where in the file a moment on the log's clock is, in seconds. */
export function inFile({ clock }: Pick<PerformanceLog, 'clock'>, time: number): number {
  const [at, ahead] = clock.filter(([, then]) => then <= time).at(-1) ?? clock[0] ?? [0, 0];
  return time - (ahead - at);
}
/** Tell a follower again what one was told from one of the log's starts on. */
export function hearAgain(log: PerformanceLog, start: LoggedStart, make: (start: Start) => { hear(until: number, notes: readonly HeardNote[]): Estimate }, step: () => void = () => {}): Estimate[] {
  const follower = make({ score: log.scores[start.score]!, from: start.from, bpm: start.bpm });
  return start.steps.map(([until, ...notes]) => { step(); return follower.hear(until!, Array.from({ length: notes.length / 2 }, (_, i) => ({ midi: notes[2 * i]!, time: notes[2 * i + 1]! }))); });
}
