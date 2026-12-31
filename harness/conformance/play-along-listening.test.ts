// Loopback's ears without a browser: mnx-lab's synth, rendered in Node, through the listener's model,
// the note detector and the follower (docs/play-along.md). The room between them is loopback-smoke's
// and a real one's to test.
import { createChain, NoteSpectrogram } from '@effetune/dsp';
import { describe, expect, it } from 'vitest';
import { ClockMatch } from '../../src/audio/clockMatch.ts';
import { performanceToStream } from '../../src/audio/contractStream.ts';
import { hostSetup } from '../../src/audio/hostSetup.ts';
import { ONSET, OnsetDetector, type Onset } from '../../src/audio/noteOnsets.ts';
import { compilePerformance } from '../../src/audio/performance.ts';
import { TapDetector } from '../../src/audio/tapOnsets.ts';
import type { Estimate } from '../../src/follow/contract.ts';
import { typicalLag } from '../../src/follow/lag.ts';
import { TrackingFollower } from '../../src/follow/trackingFollower.ts';
import { PASSAGES } from '../../src/playalong/passages.ts';
import { makeTimeline } from '../../src/playalong/timeline.ts';
import { render } from '../../synth/web/host/node.js';

const RATE = 48000, LEAD = 0.5;
describe('listening to the synth', () => {
  it('hears what it plays, at any level, and follows it', async () => {
    const document = await PASSAGES[1]!.load(), compiled = compilePerformance(document);
    if (!compiled.ok) throw new Error('no performance');
    const made = makeTimeline(document, compiled.performance);
    if (!made.ok) throw new Error(made.message);
    const { timeline } = made, seconds = 14, routed = hostSetup(compiled.performance, document);
    const notes = performanceToStream(compiled.performance, { partOf: routed.partOf, document }).notes.map(n => ({ ...n, at: n.at + LEAD })).filter(n => n.at < seconds);
    const { audio: [left, right] } = render({ setup: routed.setup, notes, seconds, rate: RATE });
    const chain = await createChain([new NoteSpectrogram({ minimumMidi: 33, maximumMidi: 90 })]);
    // As loud as it is made, and 40 dB down.
    for (const gain of [0.5, 0.005]) {
      const onsets = new OnsetDetector(), follower = new TrackingFollower({ score: timeline, from: 0, bpm: timeline.bpm }), heard: Onset[] = [];
      let fresh: Onset[] = [], last: Estimate | null = null;
      await chain.process([Float32Array.from(left, (v, i) => (v + right[i]!) * gain)], { sampleRate: RATE, onTelemetry: frame => {
        if (frame.kind !== 'noteSpectrogram') return;
        const found = onsets.push({ time: frame.timeSeconds, levels: frame.levels, volumeDb: frame.volumeDb });
        heard.push(...found);
        fresh.push(...found);
        if (onsets.until > 0) { last = follower.hear(onsets.until, fresh); fresh = []; }
      } });
      const played = notes.filter(n => n.at < seconds - 0.3).map(n => ({ at: n.at, midi: 'pitch' in n.target ? n.target.pitch : 0 }));
      const near = (a: { at: number; midi: number }, b: Onset) => a.midi === b.midi && Math.abs(a.at - b.time) < 0.075;
      expect(played.filter(n => heard.some(h => near(n, h))).length / played.length, `found at ${gain}`).toBeGreaterThan(0.9);
      expect(heard.filter(h => played.some(n => near(n, h))).length / heard.length, `correct at ${gain}`).toBeGreaterThan(0.8);
      const { audioTime, places } = last as unknown as Estimate;
      expect(Math.abs(places[0]!.beat - (audioTime - LEAD) * timeline.bpm / 60)).toBeLessThan(0.3);
    }
    chain.close();
  }, 60_000);
});

describe('the note detector', () => {
  /** One pitch's likelihood and loudness, frame by frame. */
  const run = (frames: readonly (readonly [number, number])[], midi = 60) => {
    const detector = new OnsetDetector(), at = (midi - 21) * 5 + 2;
    return frames.flatMap(([level, db], i) => {
      const levels = new Float32Array(440), volumeDb = new Float32Array(440).fill(-90);
      levels[at] = level;
      volumeDb[at] = db;
      return detector.push({ time: i * 0.02, levels, volumeDb });
    });
  };
  const quiet = Array.from({ length: 6 }, () => [0.01, -80] as const), ringing = Array.from({ length: 12 }, () => [0.95, -20] as const);
  it('reports a new note once, when it began', () => {
    const [note, ...rest] = run([...quiet, ...ringing]);
    expect(rest).toEqual([]);
    expect(note!.midi).toBe(60);
    expect(note!.time).toBeCloseTo(0.12 - ONSET.late, 6);
  });
  it('hears a ringing note struck again, but not one that swells, or a blip', () => {
    expect(run([...quiet, ...ringing, ...ringing.map(() => [0.95, -5] as const)])).toHaveLength(2);
    expect(run([...quiet, ...ringing, ...ringing.map((_, i) => [0.95, -20 + i * 1.5] as const)])).toHaveLength(1);
    expect(run([...quiet, [0.95, -20], [0.2, -60], ...quiet])).toEqual([]);
  });
});

describe('calibrating', () => {
  const pitches = [45, 52, 57, 60, 64, 57, 60, 52, 45, 53, 57, 62, 65, 57, 62, 53], played = pitches.map((midi, i) => ({ midi, time: 100 + i * 0.45 }));
  it('finds the usual delay, whatever else is heard and missed', () => {
    for (const lag of [-0.02, 0.14, 0.4]) {
      const heard = played.filter((_, i) => i % 4).map((n, i) => ({ midi: n.midi, time: n.time + lag + (i % 3 - 1) * 0.01 }));
      heard.push({ midi: 57, time: 101 }, { midi: 60, time: 102.2 }, { midi: 72, time: 103 });
      expect(typicalLag(played, heard)).toBeCloseTo(lag, 2);
    }
  });
  it('says nothing when too little was heard, or nothing agrees', () => {
    expect(typicalLag(played, played.slice(0, 5))).toBeNull();
    expect(typicalLag(played, played.map((n, i) => ({ midi: n.midi, time: n.time + ((i * 7) % 16) * 0.027 })))).toBeNull();
  });
});

describe('hearing taps', () => {
  /** Clicks at these times and strengths, over hum and hiss, as blocks from the microphone. */
  const hear = (clicks: readonly (readonly [number, number])[], hum = 0.05) => {
    const detector = new TapDetector(RATE), sound = Float32Array.from({ length: 3 * RATE }, (_, i) => hum * Math.sin(i * 2 * Math.PI * 100 / RATE) + 0.0005 * Math.sin(i * i));
    for (const [at, loud] of clicks) for (let i = 0; i < 400; i++) sound[Math.round(at * RATE) + i]! += loud * Math.sin(i * i) * Math.exp(-i / 60);
    const found: number[] = [];
    for (let end = 512; end <= sound.length; end += 512) found.push(...detector.push(sound.subarray(end - 512, end), end / RATE));
    return found;
  };
  it('times each to a few milliseconds, over a hum louder than they are', () => {
    const found = hear([[0.5, 0.04], [1.3, 0.04], [2.1, 0.04]]);
    expect(found).toHaveLength(3);
    [0.5, 1.3, 2.1].forEach((at, i) => expect(Math.abs(found[i]! - at)).toBeLessThan(0.004));
  });
  it('takes the key coming up for part of the tap, and hears nothing in a steady sound', () => {
    expect(hear([[0.5, 0.2], [0.59, 0.1]])).toHaveLength(1);
    expect(hear([])).toEqual([]);
  });
});

describe('matching two clocks', () => {
  it('goes by the usual lateness, through a burst that runs ahead, and follows a slow drift', () => {
    const match = new ClockMatch(4), send = (i: number, ahead: number) => match.observe(i * 0.01, ahead + i * 0.01 + (i % 10) * 0.004);
    let offset = 0;
    for (let i = 0; i < 500; i++) offset = send(i, 7);
    expect(offset).toBeCloseTo(7.02, 2);
    // Held up, then catching up: a few blocks come far sooner than their clock says they should.
    for (let i = 500; i < 520; i++) offset = send(i, 6.8);
    expect(offset).toBeCloseTo(7.02, 2);
    for (let i = 520; i < 1500; i++) offset = send(i, 7.05);
    expect(offset).toBeCloseTo(7.07, 2);
  });
});
