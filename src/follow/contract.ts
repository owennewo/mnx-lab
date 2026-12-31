/**
 * What a follower is told, and what it says back (docs/play-along.md).
 *
 * A follower listens to someone play a known score and says where they are. It is told the
 * score, the bar they will start from and the tempo they are aiming for — once, at the start
 * (`Start`). After that it has only what it hears: nobody tells it about a pause, a jump or a
 * change of tempo, because with a real performer nobody could.
 *
 * It answers with a stream of `Estimate`s. The view (src/playalong/) knows nothing else about
 * listening, so anything that can fill in an `Estimate` can drive it: a microphone follower, a
 * simulated one, or a player that already knows exactly where it is.
 */

/** Quarter notes from the start of the performance, repeats written out: a bar played twice is two places. */
export type Beat = number;

/** A note as a listener needs it. */
export interface FollowNote {
  /** Unique in the performance: a note under a repeat has one id for each time it is played. */
  readonly id: string;
  readonly beat: Beat;
  /** How long it rings, in beats. */
  readonly duration: number;
  /** The pitch it starts at: a string bent before it is plucked starts at the bent one. */
  readonly midi: number;
  /** A listener may well not hear it — a grace note is too short, a dead note has no pitch — so its silence says nothing. */
  readonly faint?: boolean;
}
export interface FollowBar {
  readonly from: Beat;
  readonly to: Beat;
}
export interface FollowScore {
  /** In time order. */
  readonly notes: readonly FollowNote[];
  readonly bars: readonly FollowBar[];
  /** Where the performance ends. */
  readonly end: Beat;
  /** The written tempo from each beat on, relative to the opening one (which is 1). */
  readonly tempo: readonly { readonly beat: Beat; readonly scale: number }[];
}

/** Everything a follower is told, before the first note. */
export interface Start {
  readonly score: FollowScore;
  readonly from: Beat;
  /** Quarter notes a minute at the opening tempo; the score's own changes scale it. */
  readonly bpm: number;
}

/** A note a listener heard: a pitch and when it began, in seconds. It does not say which note of the score. */
export interface HeardNote {
  readonly time: number;
  readonly midi: number;
}
/** Anything that follows. It is told what was heard up to a time, silence included, and answers with an `Estimate`. */
export interface Listening {
  hear(until: number, notes: readonly HeardNote[]): void;
}

/** One place the player may be. */
export interface Place {
  readonly beat: Beat;
  /** The stretch it could be anywhere within; equal to `beat` when there is no doubt. */
  readonly from: Beat;
  readonly to: Beat;
  readonly probability: number;
  /** How fast they are moving through the score there. */
  readonly beatsPerSecond: number;
}
/** What became of a written note; `at`: when it was played (seconds), if it was heard. */
export interface NoteResult { readonly id: string; readonly result: 'heard' | 'missed'; readonly at?: number }
export interface Estimate {
  /**
   * The moment this describes, in seconds on the view's clock — not when it was worked out or
   * arrived. The view alone predicts from it to now, so a follower must NOT add its own delay on.
   */
  readonly audioTime: number;
  /** `waiting`: nothing has been played yet. That is not the same as having stopped. */
  readonly phase: 'waiting' | 'following';
  /** The probability that the player has stopped. */
  readonly stopped: number;
  /** Likeliest first. */
  readonly places: readonly Place[];
  /** Notes decided since the last estimate. Only the follower decides that a note was missed. */
  readonly notes: readonly NoteResult[];
}

/** The same score, of which only these bars will be played: nothing outside them is listened for, and the first is the top. */
export function barsOnly(score: FollowScore, first: number, last: number): FollowScore {
  const bars = score.bars.slice(first, last + 1), from = bars[0]?.from ?? 0, end = bars.at(-1)?.to ?? score.end;
  return { bars, end, tempo: score.tempo, notes: score.notes.filter(n => n.beat > from - 1e-6 && n.beat < end - 1e-6) };
}
/** The written tempo at a beat, relative to the opening one. */
export function tempoScaleAt(score: Pick<FollowScore, 'tempo'>, beat: Beat): number {
  let scale = 1;
  for (const change of score.tempo) {
    if (change.beat > beat + 1e-9) break;
    scale = change.scale;
  }
  return scale;
}
/** The bar a beat falls in (its index; the last bar past the end). */
export function barAt(bars: readonly FollowBar[], beat: Beat): number {
  let lo = 0, hi = bars.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (bars[mid]!.from <= beat + 1e-6) lo = mid;
    else hi = mid - 1;
  }
  return Math.max(0, lo);
}
