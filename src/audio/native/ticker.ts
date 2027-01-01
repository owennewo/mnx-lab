/** Plays the tick (../tick.ts): so many to count in, and then, if it is wanted, on at the same pace until it is stopped. */
import { tickSamples } from '../tick.ts';

/** Seconds of ticks sent ahead, and how often more are sent. */
const AHEAD = 0.3, EVERY = 0.1;

export class Ticker {
  private readonly context = new AudioContext({ latencyHint: 'interactive' });
  private readonly output = this.context.createGain();
  private readonly sounds = new Map<boolean, AudioBuffer>();
  private timer: ReturnType<typeof setInterval> | undefined;
  private closed = false;
  constructor(volume: number) { this.output.gain.value = volume; this.output.connect(this.context.destination); }

  /**
   * Ticks `count` times, `beat` seconds apart; then goes on while `on()` says so. The first of every `bar` of the count is
   * louder. Gives the page's time (seconds) of the first tick, as it leaves the speakers.
   */
  async start(count: number, beat: number, bar: number, on: () => boolean): Promise<number> {
    // A browser that will not play yet must not hold up the recording.
    await Promise.race([this.context.resume(), new Promise(done => setTimeout(done, 500))]);
    if (this.closed) return performance.now() / 1000;
    const { context } = this, first = context.currentTime + 0.15, late = (context.baseLatency || 0) + (context.outputLatency || 0);
    let next = 0;
    const send = () => {
      for (; first + next * beat < context.currentTime + AHEAD; next++) {
        const at = first + next * beat;
        if (at >= context.currentTime && (next < count || on())) this.tick(at, next < count && (count - next) % bar === 0);
      }
    };
    send();
    this.timer = setInterval(send, EVERY * 1000);
    return performance.now() / 1000 + 0.15 + late;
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
