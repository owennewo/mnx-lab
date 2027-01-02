/** Scores takes and listens to recordings off the main thread: each is seconds of work. One answer to each message, in order, and before it how far it has got. */
import { assess, stretchesOf, type Assessment, type Original } from './assessment.ts';
import type { HeardNote } from './contract.ts';
import { hearSound } from './hearSound.ts';
import type { PerformanceLog } from './performanceLog.ts';

export type AssessorMessage = { readonly sound: Float32Array; readonly sampleRate: number; readonly cents: number } | { readonly log: PerformanceLog; readonly original: Original | null };
export type AssessorReply = { /** Of a take, from 0 to 1. */ readonly progress: number } | { readonly heard: readonly HeardNote[] } | { readonly assessment: Assessment } | { readonly problem: string };

const scope = self as unknown as { onmessage: ((event: MessageEvent<AssessorMessage>) => void) | null; postMessage(message: AssessorReply): void };
async function answer(data: AssessorMessage): Promise<AssessorReply> {
  try { return 'sound' in data ? { heard: await hearSound(data.sound, data.sampleRate, data.cents) } : { assessment: assess(stretchesOf(data.log, progress => scope.postMessage({ progress })), data.original) }; }
  catch (error) { return { problem: error instanceof Error ? error.message : String(error) }; }
}
let queue: Promise<void> = Promise.resolve();
scope.onmessage = ({ data }) => { queue = queue.then(async () => scope.postMessage(await answer(data))); };
