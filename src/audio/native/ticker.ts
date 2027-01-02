/** Plays the tick (../tick.ts): so many to count in, and then whenever it is told a beat is due, until it is stopped. */
import { tickSamples } from '../tick.ts';

/** Seconds of ticks sent ahead, and how often more are sent. */
const AHEAD = 0.3, EVERY = 0.1;
/** Of a beat of the count: a tick sooner than this after the last is the same beat, moved a little since it was sent. */
const SAME = 0.3;
/** How much of the way to the latest reading of the two clocks each look takes: either is read only roughly. */
const SETTLE = 0.1;

export class Ticker {
  private readonly context = new AudioContext({ latencyHint: 'interactive' });
  private readonly output = this.context.createGain();
  private readonly sounds = new Map<boolean, AudioBuffer>();
  private timer: ReturnType<typeof setInterval> | undefined;
  private closed = false;
  constructor(volume: number) { this.output.gain.value = volume; this.output.connect(this.context.destination); }

  /**
   * Ticks `count` times, `beat` seconds apart; then at the times `due` gives between two others. The first of every `bar` of the
   * count is louder. All are the page's time (seconds) as a tick leaves the speakers, as is the first tick's, which this gives.
   */
  async start(count: number, beat: number, bar: number, due: (from: number, to: number) => readonly number[]): Promise<number> {
    // A browser that will not play yet must not hold up the recording.
    await Promise.race([this.context.resume(), new Promise(done => setTimeout(done, 500))]);
    if (this.closed) return performance.now() / 1000;
    const { context } = this, first = context.currentTime + 0.15, late = (context.baseLatency || 0) + (context.outputLatency || 0);
    /** The page's time of a tick, less the context's. */
    const reading = () => performance.now() / 1000 + late - context.currentTime;
    let apart = reading(), next = 0, last = first + (count - 1) * beat, asked = last + SAME * beat + apart;
    const began = first + apart;
    const send = () => {
      apart += (reading() - apart) * SETTLE;
      const now = context.currentTime;
      for (; next < count && first + next * beat < now + AHEAD; next++) if (first + next * beat >= now) this.tick(first + next * beat, (count - next) % bar === 0);
      const to = now + AHEAD + apart;
      if (to <= asked) return;
      for (const time of due(asked, to)) {
        const at = time - apart;
        if (at < now || at - last < SAME * beat) continue;
        this.tick(at, false);
        last = at;
      }
      asked = to;
    };
    send();
    this.timer = setInterval(send, EVERY * 1000);
    return began;
  }
  private tick(at: number, loud: boolean) {
    const { context } = this;
    let sound = this.sounds.get(loud);
    if (!sound) {
      const samples = tickSamples(context.sampleRate, loud ? 1 : 0.6);
      sound = context.createBuffer(1, samples.length, context.sampleRate);
      sound.copyToChannel(samples, 0);
      this.sounds.set(loud, sound);
    }
    const source = new AudioBufferSourceNode(context, { buffer: sound });
    source.connect(this.output);
    source.start(at);
  }
  close() {
    if (this.closed) return;
    this.closed = true;
    clearInterval(this.timer);
    void this.context.close().catch(() => {});
  }
}
