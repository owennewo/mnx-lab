/** A follower in a worker: what is heard goes in, and estimates come back when they are ready. */
import type { Estimate, HeardNote, Listening, Start } from './contract.ts';
import type { FollowerMessage } from './follower.worker.ts';

export class FollowerLink implements Listening {
  private readonly worker: Worker;
  constructor({ score: { notes, bars, end, tempo }, from, bpm }: Start, onEstimate: (estimate: Estimate) => void, onProblem: (message: string) => void) {
    this.worker = new Worker(new URL('./follower.worker.ts', import.meta.url), { type: 'module' });
    this.worker.onmessage = (event: MessageEvent<Estimate>) => onEstimate(event.data);
    this.worker.onerror = event => { event.preventDefault(); onProblem(event.message || 'the follower could not be loaded'); };
    // The contract's fields only: a page's score carries much more, and all of it would be copied.
    this.send({ start: { from, bpm, score: { bars, end, tempo, notes: notes.map(({ id, beat, duration, midi, faint }) => ({ id, beat, duration, midi, faint })) } } });
  }
  hear(until: number, notes: readonly HeardNote[]) { this.send({ until, notes }); }
  dispose() { this.worker.terminate(); }
  private send(message: FollowerMessage) { this.worker.postMessage(message); }
}
