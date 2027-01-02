/**
 * Listens and follows, off the main thread: samples from the microphone → pitches (JIT-MPE) →
 * notes → the follower. A new `Start` puts a new follower in the old one's place, and the microphone stays open.
 *
 * The analysis is here and not in an audio worklet because it takes a millisecond or two at a
 * time, which on the audio thread would make the synth stutter.
 */
import { createChain, NoteSpectrogram } from '@effetune/dsp';
import { FlacWriter, fromSixteen, toSixteen } from '../audio/flac.ts';
import { ClockMatch, type MicrophoneBlock } from '../audio/clockMatch.ts';
import { PluckDetector } from '../audio/pluckDetector.ts';
import { OnsetDetector } from '../audio/noteOnsets.ts';
import type { Estimate, HeardNote, Start } from './contract.ts';
import { RANGE } from './hearSound.ts';
import { PerformanceRecorder, exact, type Whereabouts } from './performanceLog.ts';
import { TrackingFollower } from './trackingFollower.ts';

/** `origin`: the page's `performance.timeOrigin`, to put times on its clock. */
export type ListenerMessage = { readonly again: Start } | { readonly start: Start; readonly port: MessagePort; readonly origin: number; /** Keep what is played, and say this about it. */ readonly keep: Whereabouts | null; /** Hear nothing until `go`. */ readonly hold: boolean } | { readonly go: true } | { readonly sampleRate: number; readonly latency: number } | { /** The end: where the cursor was, and when. Answered with what was kept. */ readonly finish: readonly (readonly [number, number])[] };
/** A performance kept: a FLAC file with its log in it. */
export interface Kept { readonly file: Uint8Array<ArrayBuffer>; readonly seconds: number; readonly playedAt: string }
export type ListenerReply = { readonly ready: true } | { readonly estimate: Estimate; readonly heard: readonly HeardNote[]; /** When anything at all was struck since the last, on the page's clock. */ readonly plucks: readonly number[]; /** Which `Start` it answers, from 0. */ readonly turn: number } | { readonly level: number } | { readonly problem: string } | { readonly kept: Kept | null };

const scope = self as unknown as { onmessage: ((event: MessageEvent<ListenerMessage>) => void) | null; postMessage(message: ListenerReply, transfer?: Transferable[]): void };
const say = (error: unknown) => scope.postMessage({ problem: error instanceof Error ? error.message : String(error) });
/** Samples in a block from the microphone (capture.worklet.js). */
const BLOCK = 512;
/** Seconds between estimates, and between levels. */
const EVERY = 0.04, LEVEL_EVERY = 0.25;
/** Seconds before a start that a note may seem to begin and still belong to it. */
const EARLIEST = 0.05;
/** Seconds between the first note and the last for it to be a performance, and the most of one that is kept, in bytes. */
const SHORTEST = 10, MOST = 60 * 1024 * 1024;

const model = createChain([new NoteSpectrogram(RANGE)]);
model.catch(say);
/** Follows a new `Start` from here on. */
let again: (start: Start) => void = () => {};
/** Hands over what was kept. */
let finish: (shown: readonly (readonly [number, number])[]) => void = () => scope.postMessage({ kept: null });
let begun: { start: Start; port: MessagePort; origin: number; keep: Whereabouts | null } | null = null;
/** What reaches the microphone is dropped: somebody is being counted in. */
let held = false;

async function listen({ start, port, origin, keep }: NonNullable<typeof begun>, sampleRate: number, latency: number) {
  let follower = new TrackingFollower(start), turn = 0;
  const plucker = new PluckDetector(sampleRate);
  let plucks: number[] = [];
  const onsets = new OnsetDetector(), clock = new ClockMatch();
  /** Add to a time in what the model has been given, for the page's clock. */
  let shift = 0;
  /** The page's time when listening began: the follower counts from there. */
  let zero: number | null = null;
  let told = -Infinity, heard: HeardNote[] = [], given = 0;
  /** The same again by the sound's own clock, which nothing holds up: what the playing is judged by. */
  let own: { zero: number; told: number; heard: HeardNote[] } | null = null;
  const playedAt = new Date().toISOString(), log = keep && new PerformanceRecorder(keep, playedAt, latency), sound = keep && new FlacWriter(sampleRate);
  log?.start(start, 0);
  again = next => { log?.start(next, given / sampleRate); follower = new TrackingFollower(next); turn++; zero = null; told = -Infinity; heard = []; own = null; };
  const chain = await model;
  const stream = await chain.stream({ sampleRate, channels: 1, blockSize: BLOCK, onTelemetry: frame => {
    if (frame.kind !== 'noteSpectrogram') return;
    const found = onsets.push({ time: frame.timeSeconds, levels: frame.levels, volumeDb: frame.volumeDb });
    // Counted from what has been decided, so that a note already under way does not belong to a new start.
    own ??= { zero: onsets.until > 0 ? onsets.until : frame.timeSeconds, told: -Infinity, heard: [] };
    for (const n of found) if (n.time >= own.zero - EARLIEST) own.heard.push({ time: exact(Math.max(0, n.time - own.zero)), midi: n.midi });
    const sounded = exact(onsets.until - own.zero);
    if (sounded >= own.told + EVERY && sounded > 0) { log?.sounded(own.zero, sounded, own.heard); own.told = sounded; own.heard = []; }
    zero ??= onsets.until > 0 ? onsets.until + shift : frame.timeSeconds + shift;
    for (const n of found) if (n.time + shift >= zero - EARLIEST) heard.push({ time: exact(Math.max(0, n.time + shift - zero)), midi: n.midi });
    const until = exact(onsets.until + shift - zero);
    if (until < told + EVERY || until <= 0) return;
    told = until;
    log?.hear(zero, until, heard);
    const estimate = follower.hear(until, heard), from = zero;
    scope.postMessage({ estimate: { ...estimate, audioTime: estimate.audioTime + from, notes: estimate.notes.map(n => n.at === undefined ? n : { ...n, at: n.at + from }) }, heard: heard.map(n => ({ midi: n.midi, time: n.time + from })), plucks, turn });
    heard = [];
    plucks = [];
  } });
  let power = 0, measured = 0;
  const take = async ({ end, samples }: MicrophoneBlock, arrived: number) => {
    given += samples.length;
    // Counted from the block's own place on the microphone's clock, so samples it lost do not add up.
    shift = clock.observe(end / sampleRate, arrived) - latency + (end - given) / sampleRate;
    // Heard as a file holds it, so that what is kept is exactly what was heard.
    const sixteen = toSixteen(samples);
    if (sound && sound.size < MOST) { log!.sound((given - samples.length) / sampleRate, shift); sound.push(sixteen); }
    for (const at of plucker.push(samples)) plucks.push(at + shift);
    await stream.process([fromSixteen(sixteen)]);
    for (const v of samples) power += v * v;
    measured += samples.length;
    if (measured >= LEVEL_EVERY * sampleRate) { scope.postMessage({ level: 10 * Math.log10(power / measured + 1e-12) }); power = measured = 0; }
  };
  let queue: Promise<void> = Promise.resolve();
  port.onmessage = (event: MessageEvent<MicrophoneBlock>) => {
    if (held) return;
    const arrived = (performance.timeOrigin - origin + performance.now()) / 1000;
    queue = queue.then(() => take(event.data, arrived)).catch(error => { port.onmessage = null; say(error); });
  };
  finish = shown => {
    port.onmessage = null;
    void queue.then(() => {
      if (!log || !sound || log.played < SHORTEST) { scope.postMessage({ kept: null }); return; }
      const file = sound.finish(log.finish(shown));
      scope.postMessage({ kept: { file, seconds: sound.samples / sampleRate, playedAt } }, [file.buffer]);
    }).catch(say);
  };
  scope.postMessage({ ready: true });
}
scope.onmessage = ({ data }) => {
  if ('again' in data) again(data.again);
  else if ('finish' in data) finish(data.finish);
  else if ('go' in data) held = false;
  else if ('start' in data) { begun = data; held = data.hold; }
  else if (begun) listen(begun, data.sampleRate, data.latency).catch(say);
};
