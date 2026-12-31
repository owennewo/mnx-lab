/**
 * Listens and follows, off the main thread: samples from the microphone → pitches (JIT-MPE) →
 * notes → the follower. A new `Start` puts a new follower in the old one's place, and the microphone stays open.
 *
 * The analysis is here and not in an audio worklet because it takes a millisecond or two at a
 * time, which on the audio thread would make the synth stutter.
 */
import { createChain, NoteSpectrogram } from '@effetune/dsp';
import { ClockMatch, type MicrophoneBlock } from '../audio/clockMatch.ts';
import { OnsetDetector } from '../audio/noteOnsets.ts';
import type { Estimate, HeardNote, Start } from './contract.ts';
import { TrackingFollower } from './trackingFollower.ts';

/** `origin`: the page's `performance.timeOrigin`, to put times on its clock. */
export type ListenerMessage = { readonly again: Start } | { readonly start: Start; readonly port: MessagePort; readonly origin: number } | { readonly sampleRate: number; readonly latency: number };
export type ListenerReply = { readonly ready: true } | { readonly estimate: Estimate; readonly heard: readonly HeardNote[]; /** Which `Start` it answers, from 0. */ readonly turn: number } | { readonly level: number } | { readonly problem: string };

const scope = self as unknown as { onmessage: ((event: MessageEvent<ListenerMessage>) => void) | null; postMessage(message: ListenerReply): void };
const say = (error: unknown) => scope.postMessage({ problem: error instanceof Error ? error.message : String(error) });
/** Samples in a block from the microphone (capture.worklet.js). */
const BLOCK = 512;
/** Seconds between estimates, and between levels. */
const EVERY = 0.04, LEVEL_EVERY = 0.25;
/** Seconds before a start that a note may seem to begin and still belong to it. */
const EARLIEST = 0.05;
/** The pitches a guitar and its relatives play. */
const LOWEST = 33, HIGHEST = 90;

const model = createChain([new NoteSpectrogram({ minimumMidi: LOWEST, maximumMidi: HIGHEST })]);
model.catch(say);
/** Follows a new `Start` from here on. */
let again: (start: Start) => void = () => {};
let begun: { start: Start; port: MessagePort; origin: number } | null = null;

async function listen({ start, port, origin }: NonNullable<typeof begun>, sampleRate: number, latency: number) {
  let follower = new TrackingFollower(start), turn = 0;
  const onsets = new OnsetDetector(), clock = new ClockMatch();
  /** Add to a time in what the model has been given, for the page's clock. */
  let shift = 0;
  /** The page's time when listening began: the follower counts from there. */
  let zero: number | null = null;
  let told = -Infinity, heard: HeardNote[] = [];
  again = next => { follower = new TrackingFollower(next); turn++; zero = null; told = -Infinity; heard = []; };
  const chain = await model;
  const stream = await chain.stream({ sampleRate, channels: 1, blockSize: BLOCK, onTelemetry: frame => {
    if (frame.kind !== 'noteSpectrogram') return;
    const found = onsets.push({ time: frame.timeSeconds, levels: frame.levels, volumeDb: frame.volumeDb });
    // Counted from what has been decided, so that a note already under way does not belong to a new start.
    zero ??= onsets.until > 0 ? onsets.until + shift : frame.timeSeconds + shift;
    for (const n of found) if (n.time + shift >= zero - EARLIEST) heard.push({ time: Math.max(0, n.time + shift - zero), midi: n.midi });
    const until = onsets.until + shift - zero;
    if (until < told + EVERY || until <= 0) return;
    told = until;
    const estimate = follower.hear(until, heard), from = zero;
    scope.postMessage({ estimate: { ...estimate, audioTime: estimate.audioTime + from, notes: estimate.notes.map(n => n.at === undefined ? n : { ...n, at: n.at + from }) }, heard: heard.map(n => ({ midi: n.midi, time: n.time + from })), turn });
    heard = [];
  } });
  let given = 0, power = 0, measured = 0;
  const take = async ({ end, samples }: MicrophoneBlock, arrived: number) => {
    given += samples.length;
    // Counted from the block's own place on the microphone's clock, so samples it lost do not add up.
    shift = clock.observe(end / sampleRate, arrived) - latency + (end - given) / sampleRate;
    await stream.process([samples]);
    for (const v of samples) power += v * v;
    measured += samples.length;
    if (measured >= LEVEL_EVERY * sampleRate) { scope.postMessage({ level: 10 * Math.log10(power / measured + 1e-12) }); power = measured = 0; }
  };
  let queue: Promise<void> = Promise.resolve();
  port.onmessage = (event: MessageEvent<MicrophoneBlock>) => {
    const arrived = (performance.timeOrigin - origin + performance.now()) / 1000;
    queue = queue.then(() => take(event.data, arrived)).catch(error => { port.onmessage = null; say(error); });
  };
  scope.postMessage({ ready: true });
}
scope.onmessage = ({ data }) => {
  if ('again' in data) again(data.again);
  else if ('start' in data) begun = data;
  else if (begun) listen(begun, data.sampleRate, data.latency).catch(say);
};
