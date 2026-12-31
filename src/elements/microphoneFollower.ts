/** The follower with a microphone for ears: opens it, and hands back estimates on the page's clock (`performance.now()`, in seconds). */
import { Microphone } from '../audio/native/microphone.ts';
import type { Estimate, HeardNote, Start } from '../follow/contract.ts';
import type { ListenerMessage, ListenerReply } from '../follow/listener.worker.ts';

export interface MicrophoneFollowerEvents {
  estimate(estimate: Estimate): void;
  /** The notes that estimate was made from. */
  heard?(notes: readonly HeardNote[]): void;
  /** How loud it is, in dB below full scale, a few times a second. */
  level(db: number): void;
  /** It has stopped listening, and why. */
  stopped(reason: string): void;
}

/** What a follower is told and no more: the page's own notes carry fingerings and the rest. */
const plain = ({ score: { notes, bars, end, tempo }, from, bpm }: Start): Start =>
  ({ from, bpm, score: { bars, end, tempo, notes: notes.map(({ id, beat, duration, midi, faint }) => ({ id, beat, duration, midi, faint })) } });

export class MicrophoneFollower {
  private microphone: Microphone | null = null;
  private closed = false;
  /** Starts asked for since the first: estimates that answer an earlier one are out of date. */
  private turn = 0;
  private constructor(private readonly worker: Worker) {}
  private send(message: ListenerMessage, transfer: Transferable[] = []) { this.worker.postMessage(message, transfer); }
  /** Follow again from another bar or at another tempo, as if from the beginning. The microphone stays open. */
  restart(start: Start) {
    this.turn++;
    this.send({ again: plain(start) });
  }
  /** The browser is removing what the speakers play. */
  get cancelsEcho() { return this.microphone?.cancelsEcho ?? false; }

  /** From a user gesture. `lag`: seconds sound arrives late beyond what the browser says (calibration.ts). Resolves when it is listening; rejects with something to tell the person. */
  static async open(start: Start, lag: number, on: MicrophoneFollowerEvents): Promise<MicrophoneFollower> {
    const worker = new Worker(new URL('../follow/listener.worker.ts', import.meta.url), { type: 'module' }), self = new MicrophoneFollower(worker), { port1, port2 } = new MessageChannel();
    let listening = false;
    const ready = new Promise<void>((resolve, reject) => {
      const fail = (message: string) => { if (listening) { if (!self.closed) { self.close(); on.stopped(message); } } else reject(new Error(message)); };
      worker.onmessage = (event: MessageEvent<ListenerReply>) => {
        const reply = event.data;
        if (self.closed) return;
        if ('estimate' in reply) { if (reply.turn !== self.turn) return; on.estimate(reply.estimate); on.heard?.(reply.heard); }
        else if ('level' in reply) on.level(reply.level);
        else if ('ready' in reply) { listening = true; resolve(); }
        else fail(`Listening failed: ${reply.problem}`);
      };
      worker.onerror = event => { event.preventDefault(); fail(`Listening failed: ${event.message || 'the listener could not be loaded'}`); };
      // The model loads while the person is asked about the microphone.
      self.send({ start: plain(start), port: port2, origin: performance.timeOrigin }, [port2]);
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
    this.closed = true;
    this.worker.terminate();
    this.microphone?.close();
  }
}
