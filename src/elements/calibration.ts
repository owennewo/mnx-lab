/**
 * Measures how late the microphone hears the synth, beyond what the browser says of its own delays
 * (docs/play-along.md, Calibration): plays a passage for about ten seconds and compares when each
 * note should have sounded with when it was heard.
 */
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
