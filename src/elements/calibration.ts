/**
 * Measures how late sound is heard, beyond what the browser says of its own delays
 * (docs/play-along.md, Calibration), by comparing sounds whose time is known with when the
 * microphone heard them. `Calibration` plays a passage for about ten seconds: speakers and
 * microphone together. `TapCalibration` has the person tap a key: the microphone alone.
 */
import { ClockMatch, type MicrophoneBlock } from '../audio/clockMatch.ts';
import { Microphone } from '../audio/native/microphone.ts';
import { TapDetector } from '../audio/tapOnsets.ts';
import { compilePerformance } from '../audio/performance.ts';
import { NativeHostPort } from '../audio/native/hostPort.ts';
import type { HeardNote } from '../follow/contract.ts';
import { typicalLag } from '../follow/lag.ts';
import { KeepUp } from '../playalong/keepUp.ts';
import { PASSAGES } from '../playalong/passages.ts';
import { makeTimeline } from '../playalong/timeline.ts';
import { MicrophoneFollower } from './microphoneFollower.ts';

/** Its notes are even and unhurried, and no pitch comes back soon enough to be taken for the one before. */
const PASSAGE = 'moving-hand';
/** Seconds of it to play, and then to wait for the last notes to be heard. */
const PLAYS = 10, WAITS = 1;

export class Calibration {
  private readonly ending = new AbortController();
  constructor(private readonly level: (db: number) => void) {}
  /** From a user gesture. The delay in seconds; null if it was cancelled. Rejects with something to tell the person. */
  async run(): Promise<number | null> {
    const { signal } = this.ending, played: HeardNote[] = [], heard: HeardNote[] = [];
    let keepUp: KeepUp | null = null, microphone: MicrophoneFollower | null = null, failed = '';
    try {
      const document = await PASSAGES.find(p => p.id === PASSAGE)!.load(), compiled = compilePerformance(document);
      const made = compiled.ok ? makeTimeline(document, compiled.performance) : null;
      if (!compiled.ok || !made?.ok) throw new Error('The calibration passage could not be read.');
      const { timeline } = made;
      if (signal.aborted) return null;
      microphone = await MicrophoneFollower.open({ score: timeline, from: 0, bpm: timeline.bpm }, 0, {
        estimate: () => {}, level: this.level, heard: notes => heard.push(...notes), stopped: reason => { failed = reason; },
      });
      if (signal.aborted) return null;
      keepUp = new KeepUp(compiled.performance, document, timeline, new NativeHostPort({ onError: message => { failed = message; } }), timeline.bpm, () => {}, {}, false);
      keepUp.setSound(true, false);
      await keepUp.play();
      let next = 0, begun: number | null = null;
      for (;;) {
        const now = await new Promise<number>(resolve => requestAnimationFrame(stamp => resolve(stamp / 1000)));
        if (signal.aborted) return null;
        if (failed) throw new Error(failed);
        const own = keepUp.estimate(now), { beat, beatsPerSecond } = own.places[0]!;
        if (own.stopped) continue;
        begun ??= now;
        if (now - begun > PLAYS + WAITS) break;
        // What sounds in the last second has not had its time to be heard.
        for (let n; (n = timeline.notes[next]) && n.beat <= beat; next++) {
          const time = now - (beat - n.beat) / beatsPerSecond;
          if (time - begun <= PLAYS) played.push({ time, midi: n.midi });
        }
      }
      const lag = typicalLag(played, heard);
      if (lag === null) throw new Error('Too few notes were heard to calibrate. Turn the speakers up, do not use headphones, and try again somewhere quieter.');
      return lag;
    } catch (error) {
      if (signal.aborted) return null;
      throw error;
    } finally { keepUp?.dispose(); microphone?.close(); }
  }
  cancel() { this.ending.abort(); }
}

/** Taps asked for; seconds that must pass between two of them; and to wait for the last to be heard. */
const TAPS = 10, APART = 0.55, LAST = 0.6;

export class TapCalibration {
  static readonly taps = TAPS;
  private readonly ending = new AbortController();
  private readonly tapped: HeardNote[] = [];
  private listening = false;
  private done = () => {};
  /** `count`: how many taps it has, from 0 when it is ready for the first. */
  constructor(private readonly level: (db: number) => void, private readonly count: (taps: number) => void) {}
  /** A key went down, or a finger, at `time` (`event.timeStamp`, in seconds). */
  tap(time: number) {
    const { tapped } = this;
    // Closer together, one tap could be taken for the next.
    if (!this.listening || tapped.length >= TAPS || time - (tapped.at(-1)?.time ?? -Infinity) < APART) return;
    tapped.push({ time, midi: 0 });
    this.count(tapped.length);
    if (tapped.length === TAPS) setTimeout(this.done, LAST * 1000);
  }
  /** From a user gesture. The delay in seconds; null if it was cancelled. Rejects with something to tell the person. */
  async run(): Promise<number | null> {
    const { signal } = this.ending, { port1, port2 } = new MessageChannel(), clock = new ClockMatch(Infinity), heard: number[] = [];
    let microphone: Microphone | null = null;
    try {
      let lost = () => {}, detector: TapDetector | null = null, ahead = 0, power = 0, measured = 0;
      const finished = new Promise<void>((resolve, reject) => {
        this.done = resolve;
        lost = () => reject(new Error('The microphone was disconnected.'));
        signal.addEventListener('abort', () => resolve());
      });
      finished.catch(() => {});
      microphone = await Microphone.open(port1, () => lost());
      if (signal.aborted) return null;
      const { sampleRate, latency } = microphone;
      port2.onmessage = ({ data: { end, samples } }: MessageEvent<MicrophoneBlock>) => {
        ahead = clock.observe(end / sampleRate, performance.now() / 1000);
        heard.push(...(detector ??= new TapDetector(sampleRate)).push(samples, end / sampleRate));
        for (const v of samples) power += v * v;
        measured += samples.length;
        if (measured >= sampleRate / 4) { this.level(10 * Math.log10(power / measured + 1e-12)); power = measured = 0; }
      };
      this.listening = true;
      this.count(0);
      await finished;
      if (signal.aborted) return null;
      // The clocks are matched best at the end, when most has arrived.
      const lag = typicalLag(this.tapped, heard.map(time => ({ time: time + ahead - latency, midi: 0 })));
      if (lag === null) throw new Error('The taps were not heard clearly enough to calibrate. Tap harder or nearer the microphone, and try again somewhere quieter.');
      return lag;
    } catch (error) {
      if (signal.aborted) return null;
      throw error;
    } finally { this.listening = false; port2.close(); microphone?.close(); }
  }
  cancel() { this.ending.abort(); }
}
