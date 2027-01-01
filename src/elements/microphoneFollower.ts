/** The follower with a microphone for ears: opens it, and hands back estimates on the page's clock (`performance.now()`, in seconds). */
import { Microphone } from '../audio/native/microphone.ts';
import type { Estimate, HeardNote, Start } from '../follow/contract.ts';
import type { Kept, ListenerMessage, ListenerReply } from '../follow/listener.worker.ts';
import type { Whereabouts } from '../follow/performanceLog.ts';

export interface MicrophoneFollowerEvents {
  /** `heard`: how many notes it was made from. */
  estimate(estimate: Estimate, heard: number): void;
  /** Those notes. */
  heard?(notes: readonly HeardNote[]): void;
  /** How loud it is, in dB below full scale, a few times a second. */
  level(db: number): void;
  /** It has stopped listening, and why. */
  stopped(reason: string): void;
  /** After it is closed, if it was asked to keep what was played: that, or why there is nothing. */
  kept?(performance: Kept | 'short' | 'lost'): void;
}

/** What a follower is told and no more: the page's own notes carry fingerings and the rest. */
const plain = ({ score: { notes, bars, end, tempo }, from, bpm }: Start): Start =>
  ({ from, bpm, score: { bars, end, tempo, notes: notes.map(({ id, beat, duration, midi, faint }) => ({ id, beat, duration, midi, faint })) } });

/** Seconds to wait for what was kept: a long one still has its last sound to go through. */
const HANDOVER = 20;

export class MicrophoneFollower {
  private microphone: Microphone | null = null;
  private closed = false;
  /** Starts asked for since the first: estimates that answer an earlier one are out of date. */
  private turn = 0;
  private waiting: ReturnType<typeof setTimeout> | undefined;
  /** Gives up on what was kept. */
  private lose = () => {};
  /** Where the cursor was, and when, while something is kept. */
  private readonly shown: [number, number][] = [];
  private constructor(private readonly worker: Worker, private readonly keeping: boolean) {}
  private send(message: ListenerMessage, transfer: Transferable[] = []) { this.worker.postMessage(message, transfer); }
  /** Follow again from another bar or at another tempo, as if from the beginning. The microphone stays open. */
  restart(start: Start) {
    this.turn++;
    this.send({ again: plain(start) });
  }
  /** Hear from now on, if it was opened to wait. */
  go() { this.send({ go: true }); }
  /** Where the cursor is on the screen, for what is kept: ten times a second is enough. */
  show(time: number, beat: number) { if (this.keeping && time - (this.shown.at(-1)?.[0] ?? -1) >= 0.1) this.shown.push([time, beat]); }
  /** The browser is removing what the speakers play. */
  get cancelsEcho() { return this.microphone?.cancelsEcho ?? false; }

  /** From a user gesture. `lag`: seconds sound arrives late beyond what the browser says (calibration.ts). `keep`: keep what is played, and what to say of it. `hold`: hear nothing until `go()`. Resolves when it is listening; rejects with something to tell the person. */
  static async open(start: Start, lag: number, on: MicrophoneFollowerEvents, keep: Whereabouts | null = null, hold = false): Promise<MicrophoneFollower> {
    const worker = new Worker(new URL('../follow/listener.worker.ts', import.meta.url), { type: 'module' }), self = new MicrophoneFollower(worker, keep !== null), { port1, port2 } = new MessageChannel();
    let listening = false;
    self.lose = () => on.kept?.('lost');
    const ready = new Promise<void>((resolve, reject) => {
      const fail = (message: string) => { if (listening) { if (!self.closed) { self.close(); on.stopped(message); } } else reject(new Error(message)); };
      worker.onmessage = (event: MessageEvent<ListenerReply>) => {
        const reply = event.data;
        if ('kept' in reply) { worker.terminate(); clearTimeout(self.waiting); on.kept?.(reply.kept ?? 'short'); return; }
        if (self.closed) return;
        if ('estimate' in reply) { if (reply.turn !== self.turn) return; on.estimate(reply.estimate, reply.heard.length); on.heard?.(reply.heard); }
        else if ('level' in reply) on.level(reply.level);
        else if ('ready' in reply) { listening = true; resolve(); }
        else fail(`Listening failed: ${reply.problem}`);
      };
      worker.onerror = event => { event.preventDefault(); fail(`Listening failed: ${event.message || 'the listener could not be loaded'}`); };
      // The model loads while the person is asked about the microphone.
      self.send({ start: plain(start), port: port2, origin: performance.timeOrigin, keep, hold }, [port2]);
      Microphone.open(port1, () => fail('The microphone was disconnected.')).then(microphone => {
        self.microphone = microphone;
        if (self.closed) microphone.close();
        else self.send({ sampleRate: microphone.sampleRate, latency: microphone.latency + lag });
      }, reject);
    });
    try { await ready; } catch (error) { self.close(); throw error; }
    return self;
  }
  close() {
    if (this.closed) return;
    this.closed = true;
    this.microphone?.close();
    if (!this.keeping) { this.worker.terminate(); return; }
    this.send({ finish: this.shown });
    this.waiting = setTimeout(() => { this.worker.terminate(); this.lose(); }, HANDOVER * 1000);
  }
}
