/** A plucked string made on the spot (Karplus–Strong), for the play-along's simulated player: it
 *  plays at a pace of its own, note by note, which the synth's transport cannot. */
export class Plucker {
  private context: AudioContext | undefined;
  private readonly strings = new Map<number, AudioBuffer>();
  private live: AudioBufferSourceNode[] = [];
  /** From a user gesture. */
  async unlock() {
    this.context ??= new AudioContext({ latencyHint: 'interactive' });
    if (this.context.state !== 'running') await this.context.resume();
  }
  /** How long a note takes to reach the speaker, in seconds. */
  get latency() { return Math.min(0.25, this.context?.outputLatency || this.context?.baseLatency || 0); }
  private string(midi: number): AudioBuffer {
    let buffer = this.strings.get(midi);
    if (buffer) return buffer;
    const context = this.context!, rate = context.sampleRate, period = Math.round(rate / (440 * 2 ** ((midi - 69) / 12)) - 0.5);
    buffer = context.createBuffer(1, rate * 4, rate);
    const data = buffer.getChannelData(0);
    let noise = 0;
    for (let i = 0; i < period; i++) data[i] = noise = noise * 0.5 + (Math.random() * 2 - 1) * 0.5;
    for (let i = period; i < data.length; i++) data[i] = 0.499 * (data[i - period]! + (i > period ? data[i - period - 1]! : 0));
    this.strings.set(midi, buffer);
    return buffer;
  }
  /** `after`: seconds from now it should be heard. */
  pluck(midi: number, after: number, seconds: number, loud: number) {
    const context = this.context;
    if (context?.state !== 'running') return;
    const at = context.currentTime + Math.max(0, after - this.latency), stop = at + Math.min(3.8, Math.max(0.05, seconds));
    const source = context.createBufferSource(), gain = context.createGain();
    source.buffer = this.string(midi);
    gain.gain.setValueAtTime(loud, at);
    gain.gain.setValueAtTime(loud, stop - 0.02);
    gain.gain.linearRampToValueAtTime(0, stop + 0.06);
    source.connect(gain).connect(context.destination);
    source.start(at);
    source.stop(stop + 0.08);
    this.live.push(source);
    source.onended = () => { this.live = this.live.filter(s => s !== source); };
  }
  hush() {
    for (const source of this.live) source.stop();
    this.live = [];
  }
  dispose() {
    this.hush();
    void this.context?.close();
    this.context = undefined;
  }
}
