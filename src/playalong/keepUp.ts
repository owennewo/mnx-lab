/**
 * Keep up: nobody listens. The synth plays the score at the chosen tempo from a chosen bar, after
 * a bar of count-in, and the cursor is wherever the sound is (docs/play-along.md). DOM-free: the
 * synth's audio sits behind `HostPort`.
 *
 * It speaks the followers' language — an `Estimate` with one certain place — so the view needs to
 * know nothing about it. It never says a note was heard or missed, because it has not listened.
 */
import { HostBackend, type HostBackendOptions, type HostPort } from '../audio/hostBackend.ts';
import { SYNTH_CAPABILITIES } from '../audio/playbackBackend.ts';
import type { Performance } from '../audio/performanceTypes.ts';
import { documentMeter } from '../audio/practice.ts';
import { ZERO, add, max, multiply, rational, type Rational } from '../audio/time.ts';
import type { LoopRegion } from '../audio/transport.ts';
import type { MnxStructure } from '../model/mnx.ts';
import { barAt, tempoScaleAt, type Beat, type Estimate } from '../follow/contract.ts';
import type { Timeline } from './timeline.ts';

/** Fewer beats of warning than this and a bar more is counted. */
const SHORTEST_COUNT = 2;

/** The beats counted before a bar: a full bar, or before a pickup the part of the bar it leaves out. */
export function countInBeats(played: number, full: number): number {
  const before = played < full ? full - played : full;
  return before < SHORTEST_COUNT ? before + full : before;
}
/** The tempos the synth can play this score at, in quarter notes a minute. */
export function tempoRange(timeline: Pick<Timeline, 'bpm'>) {
  const { min, max } = SYNTH_CAPABILITIES.rate;
  return { min: Math.ceil(timeline.bpm * min), max: Math.floor(timeline.bpm * max) };
}

export class KeepUp {
  private readonly backend: HostBackend;
  private readonly unsubscribe: () => void;
  private readonly end: Rational;
  /** The bar play starts from (its place in the performance). */
  private bar = 0;
  /** Playing, or about to: the sound may still be loading. */
  private wanted = false;
  /** Nothing has sounded since the bar was chosen. */
  private fresh = true;
  private closed = false;
  /** It has played to the end, and stands at the beginning again. */
  onEnd: (() => void) | null = null;
  /** `counted`: whether a bar is counted in first. */
  constructor(private readonly performance: Performance, private readonly document: MnxStructure, private readonly timeline: Timeline,
    port: HostPort, bpm: number, private readonly changed: () => void = () => {}, options: HostBackendOptions = {}, private readonly counted = true) {
    this.end = performance.measures.reduce((e, m) => max(e, add(m.position, m.duration)), ZERO);
    this.backend = new HostBackend(performance, document, port, options, () => {});
    this.backend.setRate(bpm / timeline.bpm);
    this.choose(0);
    this.unsubscribe = this.backend.subscribe(() => {
      const { state, loop } = this.backend.transport.snapshot;
      if (state === 'playing') this.fresh &&= !!loop?.counting;
      // Played to the end: play starts again from the beginning.
      else if (state === 'stopped' && this.wanted && !this.fresh) { this.wanted = false; this.choose(0); this.onEnd?.(); }
      this.changed();
    });
  }

  get playing() { return this.wanted; }
  /** The start of the bar it is in, where play would start. */
  get barStart(): Beat { return this.timeline.bars[this.here()]!.from; }
  /** Asked to play, and the sound is not ready yet. */
  get loading() { return this.wanted && this.backend.transport.snapshot.state !== 'playing'; }
  /** The count-in's beat, from 1, of how many; null once the music starts. */
  get counting(): { beat: number; of: number } | null { return this.backend.transport.snapshot.loop?.counting ?? null; }

  async play(): Promise<void> {
    if (this.wanted || this.closed) return;
    // Stopped part way through a bar: the bar starts again, so the count-in leads to its first beat.
    this.choose(this.here());
    await this.start();
  }
  pause() {
    this.wanted = false;
    if (!this.closed) this.backend.pause();
  }
  /** Go back or on by whole bars; playing, it counts in again from there. */
  async step(bars: number): Promise<void> {
    if (this.closed) return;
    const playing = this.wanted;
    this.pause();
    this.choose(Math.min(this.timeline.bars.length - 1, Math.max(0, this.here() + bars)));
    if (playing) await this.start();
  }
  /** Quarter notes a minute at the opening tempo; the score's own changes scale it. */
  async setTempo(bpm: number): Promise<void> {
    const rate = bpm / this.timeline.bpm;
    // The transport resumes a changed tempo without its count-in: during one, count again.
    if (this.wanted && this.counting) { this.pause(); this.backend.setRate(rate); this.choose(this.bar); await this.start(); }
    else this.backend.setRate(rate);
  }
  setSound(synth: boolean, click: boolean) { this.backend.setLayers({ synth, click, clickLevel: 1 }); }

  /** Where the music is now: exactly, because this is what is playing it. */
  estimate(now: number): Estimate {
    const { state, position, rate, loop } = this.backend.transport.snapshot;
    const beat = this.beatOf(position), sounding = state === 'playing' && !loop?.counting;
    const speed = (this.timeline.bpm * rate * tempoScaleAt(this.timeline, beat)) / 60;
    return {
      audioTime: now,
      phase: this.fresh ? 'waiting' : 'following',
      stopped: sounding ? 0 : 1,
      places: [{ beat, from: beat, to: beat, probability: 1, beatsPerSecond: speed }],
      notes: [],
    };
  }
  dispose() {
    if (this.closed) return;
    this.closed = true;
    this.wanted = false;
    this.unsubscribe();
    this.backend.dispose();
  }

  private beatOf(position: Rational): Beat { return (Number(position.num) / Number(position.den)) * 4; }
  private here() { return this.fresh ? this.bar : barAt(this.timeline.bars, this.beatOf(this.backend.transport.position)); }
  private async start() {
    this.wanted = true;
    this.changed();
    try { await this.backend.play(); }
    catch (error) { this.wanted = false; throw error; }
    finally { this.changed(); }
  }
  /** Stand at the start of a bar, to be counted in from there. */
  private choose(bar: number) {
    this.bar = bar;
    this.fresh = true;
    const { transport } = this.backend;
    transport.setLoop(this.region(bar));
    transport.seek(this.performance.measures[bar]!.position);
  }
  /** From a bar to the end, once, counted in. */
  private region(bar: number): LoopRegion {
    const measure = this.performance.measures[bar]!, meterOf = documentMeter(this.performance, this.document);
    const { beat } = meterOf(bar), pulses = (o: number) => {
      const m = this.performance.measures[o]!, played = { num: m.metricDuration.num * beat.den, den: m.metricDuration.den * beat.num };
      return Math.max(1, Math.round(Number(played.num) / Number(played.den)));
    };
    // Only an opening bar is a pickup: its own time signature may be the short bar's, so the next bar says what a full one is.
    const played = pulses(bar), full = bar === 0 && this.performance.measures[1] ? Math.max(played, pulses(1)) : Math.max(played, meterOf(bar).count);
    const start = measure.position, count = countInBeats(played, full);
    const visit = {
      start, end: this.end, lead: ZERO, counted: this.counted, countIn: this.counted ? multiply(beat, rational(BigInt(count))) : ZERO, beat, perBar: full, runOut: false,
    };
    return { start, end: this.end, visits: k => (k === 0 ? visit : null) };
  }
}
