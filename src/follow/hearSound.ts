/** The notes in a whole sound, by the ears the microphone has (./listener.worker.ts). Runs in a worker, and in Node. */
import { createChain, NoteSpectrogram } from '@effetune/dsp';
import { OnsetDetector } from '../audio/noteOnsets.ts';
import type { HeardNote } from './contract.ts';

/** The pitches a guitar and its relatives play. */
export const RANGE = { minimumMidi: 33, maximumMidi: 90 };
/** Seconds of sound handed over at a time. */
const PIECE = 10;

/** `cents`: how far the recording sounds from the score's pitch. It is played slower or faster to put that right, and the times after it. */
export async function hearSound(samples: Float32Array, sampleRate: number, cents = 0): Promise<HeardNote[]> {
  const rate = Math.round(sampleRate / 2 ** (cents / 1200)), stretch = sampleRate / rate;
  const chain = await createChain([new NoteSpectrogram(RANGE)]), onsets = new OnsetDetector(), heard: HeardNote[] = [];
  const stream = await chain.stream({ sampleRate: rate, channels: 1, blockSize: 512, onTelemetry: frame => {
    if (frame.kind === 'noteSpectrogram') for (const n of onsets.push({ time: frame.timeSeconds, levels: frame.levels, volumeDb: frame.volumeDb })) heard.push({ time: Math.max(0, n.time / stretch), midi: n.midi });
  } });
  for (let at = 0; at < samples.length; at += PIECE * rate) await stream.process([samples.slice(at, at + PIECE * rate)]);
  chain.close();
  return heard;
}
