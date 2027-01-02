// The play-along view's machinery without a browser (docs/play-along.md): the timeline a document
// becomes, where the layouts put it, how the cursor moves, Keep up on a manual clock, and the
// simulated player's follower, which is told nothing after the start.
import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import type { HostPort } from '../../src/audio/hostBackend.ts';
import { compilePerformance } from '../../src/audio/performance.ts';
import { barAt, barsOnly, type Estimate, type Place } from '../../src/follow/contract.ts';
import type { MnxStructure } from '../../src/model/mnx.ts';
import { countInBeats } from '../../src/audio/practice.ts';
import { formatPlaybackPosition } from '../../src/audio/playbackPosition.ts';
import { rational } from '../../src/audio/time.ts';
import { KeepUp, playerEstimate } from '../../src/playalong/keepUp.ts';
import { leftHand, type HeldNote } from '../../src/playalong/hand.ts';
import { BOX_GAP, Layout } from '../../src/playalong/layout.ts';
import { CursorMotion } from '../../src/playalong/motion.ts';
import { Following } from '../../src/playalong/following.ts';
import { litAt } from '../../src/playalong/lit.ts';
import { bendLabel } from '../../src/playalong/painter.ts';
import { PASSAGES } from '../../src/playalong/passages.ts';
import { Ending } from '../../src/follow/ending.ts';
import { TrackingFollower } from '../../src/follow/trackingFollower.ts';
import { Rehearsal, SimulatedPlayer } from '../../src/playalong/simulation.ts';
import { divisionsOf, makeTimeline, type Timeline } from '../../src/playalong/timeline.ts';
// @ts-expect-error plain mjs
import { computeExtensionVerdict, createContext } from '../verify/check-scenarios.mjs';

const fixture = (name: string): MnxStructure =>
  JSON.parse(fs.readFileSync(path.join(import.meta.dirname, '../../converters/fixtures', `${name}.mnx.json`), 'utf8'));
function read(document: MnxStructure) {
  const compiled = compilePerformance(document);
  if (!compiled.ok) throw new Error(JSON.stringify(compiled.diagnostics));
  const made = makeTimeline(document, compiled.performance);
  if (!made.ok) throw new Error(made.message);
  return { document, performance: compiled.performance, timeline: made.timeline };
}
type Item = Record<string, unknown>;
const quarter = (string: number, step: string, octave: number, extra: Item = {}): Item =>
  ({ duration: { base: 'quarter' }, notes: [{ pitch: { step, octave }, ...extra, _x: { mnxLab: { string } } }] });
const rest = (base: string): Item => ({ duration: { base }, rest: {} });
const strings = [['E', 4], ['B', 3], ['G', 3], ['D', 3], ['A', 2], ['E', 2]].map(([step, octave], i) => ({ string: i + 1, pitch: { step, octave } }));
function score(measures: { global?: Item; content: Item[] }[], tuned: unknown[] | null = strings): MnxStructure {
  return {
    mnx: { version: 1 }, global: { measures: measures.map(m => m.global ?? {}) },
    parts: [{ measures: measures.map(m => ({ sequences: [{ content: m.content }] })), ...(tuned ? { _x: { mnxLab: { strings: tuned } } } : {}) }],
  } as unknown as MnxStructure;
}
const time = (count: number, unit: number) => ({ time: { count, unit } });

describe('a place on the page', () => {
  it('is the notes and rests there, on the pass they are played', () => {
    const { performance, document } = read(score([
      { global: { ...time(3, 4), repeatStart: {}, repeatEnd: { times: 2 } }, content: [quarter(1, 'E', 4), rest('quarter'), quarter(2, 'C', 4)] },
    ]));
    const lit = litAt(performance, document), notes = performance.written.filter(w => w.ordinal === 1).map(w => w.noteKey);
    expect(lit(0).map(n => n.ordinal)).toEqual([0]);
    expect(lit(3)).toEqual([{ noteKey: notes[0], ordinal: 1 }]);
    // Up to where the next begins, and a cursor a hair short of it is there.
    expect(lit(3.9)).toEqual([{ noteKey: notes[0], ordinal: 1 }]);
    expect(lit(4.5)).toHaveLength(1);
    expect(notes).not.toContain(lit(4.5)[0]!.noteKey);
    expect(lit(4.995)).toEqual([{ noteKey: notes[1], ordinal: 1 }]);
    expect(lit(6)).toEqual([]);
  });
  it('starts afresh with nothing heard, and forgets what lies ahead of a player who went back', () => {
    const { timeline } = read(score([{ global: time(4, 4), content: [1, 1, 1, 1].map(s => quarter(s, 'E', 4)) }])), following = new Following();
    const at = (beat: number, now: number, ids: string[]): Estimate => ({ audioTime: now, phase: 'following', stopped: 0,
      places: [{ beat, from: beat, to: beat, probability: 1, beatsPerSecond: 1 }], notes: ids.map(id => ({ id, result: 'heard' as const, at: now })) });
    following.frame(timeline, 1, 0.02);
    following.receive(at(3, 1, timeline.notes.map(n => n.id)));
    following.frame(timeline, 1, 0.02);
    expect(following.marks.size).toBe(4);
    following.receive(at(1, 2, []));
    following.frame(timeline, 2, 0.02);
    expect([...following.marks.keys()]).toEqual(timeline.notes.slice(0, 2).map(n => n.id));
    const { starts } = following;
    following.place(2);
    expect([following.marks.size, following.cursor.beat, following.starts]).toEqual([0, 2, starts + 1]);
  });
});
describe('the timeline', () => {
  it('writes repeats out: each pass is its own place, with its own notes', () => {
    const { timeline } = read(score([
      { global: { ...time(2, 4), repeatStart: {}, repeatEnd: { times: 2 } }, content: [quarter(1, 'E', 4), quarter(2, 'C', 4)] },
    ]));
    expect(timeline.bars.map(b => [b.from, b.to, b.label])).toEqual([[0, 2, 'Bar 1'], [2, 4, 'Bar 1, 2nd time']]);
    expect(timeline.notes.map(n => [n.beat, n.string, n.text])).toEqual([[0, 1, '0'], [1, 2, '1'], [2, 1, '0'], [3, 2, '1']]);
    expect(new Set(timeline.notes.map(n => n.id)).size).toBe(4);
    expect(timeline.bars.map(b => b.meter)).toEqual(['2/4', null]);
  });
  it('counts a pickup and a compound bar in their own beats', () => {
    const { timeline } = read(score([
      { global: time(1, 4), content: [quarter(1, 'E', 4)] },
      { global: time(6, 8), content: [rest('quarter'), quarter(1, 'E', 4), quarter(1, 'E', 4)] },
    ]));
    expect(timeline.bars.map(b => [b.from, b.to])).toEqual([[0, 1], [1, 4]]);
    expect(timeline.pulses.map(p => [p.from, p.count])).toEqual([[0, 1], [1, 1], [2.5, 2]]);
  });
  it('numbers bars as the score does: a pickup is 0, and the bar after it is 1', () => {
    const line = [quarter(1, 'E', 4)];
    const { timeline } = read(score([{ global: { ...time(1, 4), number: 0, repeatStart: {} }, content: line }, { global: { repeatEnd: { times: 2 } }, content: line }, { content: line }]));
    expect(timeline.bars.map(b => [b.number, b.pass, b.label])).toEqual([
      [0, null, 'Bar 0'], [1, null, 'Bar 1'], [0, '2nd time', 'Bar 0, 2nd time'], [1, '2nd time', 'Bar 1, 2nd time'], [2, null, 'Bar 2']]);
  });
  it('strikes a tied note once, and it rings for both', () => {
    const { timeline } = read(score([
      { global: time(2, 4), content: [quarter(1, 'E', 4, { id: 'a', ties: [{ target: 'b' }] }), quarter(1, 'E', 4, { id: 'b' })] },
    ]));
    expect(timeline.notes.map(n => [n.beat, n.duration])).toEqual([[0, 2]]);
  });
  it('shows a rest only where the part is silent', () => {
    const silent = score([{ global: time(2, 4), content: [quarter(1, 'E', 4), rest('quarter')] }]);
    expect(read(silent).timeline.rests).toEqual([{ beat: 1, duration: 1 }]);
    const voices = silent.parts[0]!.measures[0]!.sequences!;
    voices.push({ content: [rest('quarter'), quarter(6, 'E', 2)] } as never);
    expect(read(silent).timeline.rests).toEqual([]);
  });
  it('reads any number of strings, and assumes none', () => {
    const bass = score([{ global: time(1, 4), content: [quarter(4, 'E', 2)] }], strings.slice(2));
    expect(read(bass).timeline.strings).toEqual([3, 4, 5, 6]);
    const document = score([{ global: time(1, 4), content: [quarter(1, 'E', 4)] }], null), compiled = compilePerformance(document);
    expect(compiled.ok && makeTimeline(document, compiled.performance)).toMatchObject({ ok: false });
  });
  it('says the capo and the tuning, and nothing of a standard one', () => {
    const tuned = (low: [string, number][], capo?: number) => {
      const document = score([{ global: time(1, 4), content: [rest('quarter')] }], low.map(([step, octave], i) => ({ string: low.length - i, pitch: { step, octave } })));
      if (capo !== undefined) document.parts[0]!._x!.mnxLab!.capo = capo;
      return read(document).timeline.setup;
    };
    const standard: [string, number][] = [['E', 2], ['A', 2], ['D', 3], ['G', 3], ['B', 3], ['E', 4]];
    expect(tuned(standard, 0).words).toEqual([]);
    expect(tuned(standard, 3).words).toEqual(['Capo 3']);
    const dropped = tuned([['D', 2], ...standard.slice(1)], 2);
    expect(dropped.words).toEqual(['Capo 2', 'Drop D']);
    expect(dropped.pegs.map(p => p.letter).join('')).toBe('EBGDAD'); // top line first
    expect(dropped.pegs.filter(p => p.moved).map(p => p.string)).toEqual([6]);
    expect(tuned([['C', 2], ['G', 2], ['D', 3], ['G', 3], ['B', 3], ['D', 4]]).words).toEqual(['CGDGBD']); // one with no name
    const ukulele = tuned([['G', 4], ['C', 4], ['E', 4], ['A', 4]]);
    expect(ukulele.words).toEqual([]);
    expect(ukulele.pegs.some(p => p.moved)).toBe(false);
  });
  it('divides a beat as finely as its notes need', () => {
    expect(divisionsOf([0], false)).toBe(2);
    expect(divisionsOf([0, 1 / 3, 2 / 3], false)).toBe(3);
    expect(divisionsOf([0, 0.25], false)).toBe(4);
    expect(divisionsOf([0, 1 / 3], true)).toBe(3);
  });
});

describe('the built-in passages', () => {
  it.each(PASSAGES.map(p => [p.title, p] as const))('%s is a valid document of four bars played twice', async (_, passage) => {
    const document = await passage.load(), schemas = createContext();
    expect(schemas.validateMnx(document), JSON.stringify(schemas.validateMnx.errors)).toBe(true);
    expect(computeExtensionVerdict(document, schemas)).toMatchObject({ verdict: 'valid' });
    const { timeline } = read(document);
    expect(timeline.title).toBe(passage.title);
    expect(timeline.bars).toHaveLength(8);
    expect(timeline.end).toBe(32);
    expect(timeline.notes.every(n => /^(\d+)$/.test(n.text))).toBe(true);
  });
});

const songs = ['House-of-the-Rising-Sun', 'Sun-did-glide', 'Vestapol', 'Triplets-and-graces'];
describe('the layout', () => {
  it.each(songs)('%s: a beat is the same width everywhere, at any size', name => {
    const { timeline } = read(fixture(name));
    for (const [w, h] of [[360, 420], [800, 600], [1600, 900]] as const) {
      const layout = new Layout(timeline, w, h, true), beat = layout.x(1) - layout.x(0);
      expect(beat).toBeGreaterThan(80);
      expect(layout.x(timeline.end) - layout.x(timeline.end - 1)).toBeCloseTo(beat);
      expect(layout.x(5) - layout.camera(5)).toBeCloseTo(layout.x(9) - layout.camera(9));
      expect(layout.top + layout.gap * (timeline.strings.length - 1)).toBeLessThan(h);
    }
  });
  it('has the words of the verse each pass sings, for as long as they sound, and a line for them only where there are any', () => {
    const sung = (step: string, lines: Record<string, Item>, extra: Item = {}) => ({ ...quarter(1, step, 4, extra), lyrics: { lines } });
    const document = score([{ global: { ...time(4, 4), repeatStart: {}, repeatEnd: { times: 3 } }, content: [
      sung('E', { a: { text: 'Hel', type: 'start' }, b: { text: 'Good' } }, { id: 't', ties: [{ target: 'u' }] }), quarter(1, 'E', 4, { id: 'u' }),
      sung('F', { a: { text: 'lo', type: 'end' } }), { ...rest('quarter'), lyrics: { lines: { b: { text: 'bye' } } } },
    ] }]);
    const { timeline } = read(document), word = (from: number, to: number, text: string, continues = false) => ({ from, to, text, continues });
    // The third time through has no verse of its own, so nothing is sung.
    expect(timeline.words).toEqual([word(0, 2, 'Hel', true), word(2, 3, 'lo'), word(4, 6, 'Good'), word(7, 8, 'bye')]);
    expect([new Layout(timeline, 900, 600, true, true).words, new Layout(timeline, 900, 600, true, false).words, new Layout(timeline, 900, 190, true, true).words]).toEqual([true, false, false]);
    expect(new Layout(read(score([{ global: time(4, 4), content: [quarter(1, 'E', 4)] }])).timeline, 900, 600, true, true).words).toBe(false);
    // Words on the singer's part go with the tab of the guitar's.
    const [voice] = structuredClone(document).parts, guitar = structuredClone(document).parts[0]!;
    delete voice!._x;
    for (const m of guitar.measures ?? []) for (const s of m.sequences ?? []) for (const e of s.content as unknown as Item[]) delete e.lyrics;
    expect(read({ ...document, parts: [voice!, { ...guitar, id: 'g' }] } as MnxStructure).timeline.words.map(w => w.text)).toEqual(['Hel', 'lo', 'Good', 'bye']);
  });
  it('makes room for chord boxes above the strings, and leaves them out where there is none', () => {
    const { timeline } = read(fixture('Vestapol')), without = new Layout(timeline, 800, 500, false), boxed = new Layout(timeline, 800, 500, true);
    expect(without.box).toBe(0);
    expect(boxed.box).toBeGreaterThan(80);
    expect(boxed.top).toBeGreaterThan(without.top);
    expect(new Layout(timeline, 800, 200, true).box).toBe(0);
    // A box keeps clear of the strings, and further where there is height to spare.
    const clear = (l: Layout) => l.top - (l.boxTop + BOX_GAP * (timeline.strings.length - 1));
    const tight = Array.from({ length: 300 }, (_, i) => new Layout(timeline, 800, 200 + i, true)).find(l => l.box)!;
    expect(clear(tight)).toBeGreaterThan(20);
    expect(clear(boxed)).toBeGreaterThan(clear(tight) + 10);
  });
});

describe('the left hand over time', () => {
  const held = (beat: number, place: string, left: HeldNote['left'], duration = 0.5): HeldNote => {
    const [string, fret] = place.split('/').map(Number) as [number, number];
    return { beat, duration, string, fret, left };
  };
  const bar = (from: number, named = true) => ({ from, to: from + 4, named });
  it('keeps a chord down from its start to its end, however briefly its notes sound', () => {
    const { presses, moves, boxes } = leftHand([held(0, '5/0', null), held(0.5, '4/2', '2'), held(1, '3/2', '3'), held(1.5, '2/1', '1')], [bar(0)]);
    expect(presses.map(p => [p.finger, p.high, p.from, p.to])).toEqual([['2', 4, 0, 4], ['3', 3, 0, 4], ['1', 2, 0, 4]]);
    expect(moves).toEqual([]);
    expect(boxes).toMatchObject([{ beat: 0, at: 1, open: [5] }]);
    expect(boxes[0]!.dots.map(d => [d.finger, d.high, d.fret, d.later])).toEqual([['2', 4, 2, false], ['3', 3, 2, false], ['1', 2, 1, false]]);
  });
  it('waits for a string to be free, and lifts off one that is played open again', () => {
    const { presses, boxes } = leftHand([held(0, '1/0', null, 1), held(2, '1/3', '4'), held(3, '1/0', null)], [bar(0)]);
    expect(presses).toMatchObject([{ finger: '4', from: 1, to: 3 }]);
    expect(boxes[0]!.dots).toMatchObject([{ finger: '4', later: true }]);
  });
  it('lies flat for a barre, and travels from string to string between chords', () => {
    const { presses, moves, boxes } = leftHand([held(0, '4/2', '2'), held(4, '1/5', '1'), held(4, '5/5', '1'), held(4.5, '2/6', '2')], [bar(0), bar(4)]);
    expect(presses.find(p => p.finger === '1')).toMatchObject({ high: 1, low: 5, from: 4, to: 8 });
    expect(moves).toMatchObject([{ finger: '2', fromString: 4, toString: 2, to: 4 }]);
    expect(moves[0]!.from).toBe(presses[0]!.to);
    expect(boxes[1]).toMatchObject({ at: 5, frets: 4 });
  });
  it('draws no box twice for a bar that only carries the chord on', () => {
    const notes = [0, 4, 8].flatMap(b => [held(b, '4/2', '2'), held(b + 1, '3/2', '3')]);
    expect(leftHand(notes, [bar(0), bar(4, false), bar(8)]).boxes.map(b => b.beat)).toEqual([0, 8]);
  });
  it.each(songs)('%s: no finger is in two places at once, and every held note has its finger down', name => {
    const { hand, notes } = read(fixture(name)).timeline;
    for (const finger of ['1', '2', '3', '4']) {
      const own = hand.presses.filter(p => p.finger === finger);
      own.forEach((p, i) => { expect(p.to).toBeGreaterThan(p.from); if (i) expect(p.from).toBeGreaterThanOrEqual(own[i - 1]!.to - 1e-6); });
    }
    for (const n of notes) if (n.left && n.fret)
      expect(hand.presses.some(p => p.finger === n.left && p.fret === n.fret && p.high <= n.string && p.low >= n.string && p.from <= n.beat + 1e-6 && p.to > n.beat), `${n.id} at ${n.beat}`).toBe(true);
  });
  it('numbers the voices as the document does', () => {
    const { notes } = read(fixture('House-of-the-Rising-Sun')).timeline;
    expect(new Set(notes.map(n => n.voice))).toEqual(new Set([0, 1]));
    expect(notes.filter(n => n.string === 6).every(n => n.voice === 1)).toBe(true);
  });
});

const place = (beat: number, probability = 1, spread = 0, beatsPerSecond = 2): Place =>
  ({ beat, from: beat - spread, to: beat + spread, probability, beatsPerSecond });
const estimate = (audioTime: number, places: Place[], stopped = 0): Estimate => ({ audioTime, phase: 'following', stopped, places, notes: [] });
describe('the cursor', () => {
  it('shows a certain place exactly, with no doubt around it', () => {
    const cursor = new CursorMotion();
    for (let t = 0; t < 2; t += 1 / 60) { cursor.receive(estimate(t, [place(t * 2)])); cursor.frame(t, 1 / 60); expect(cursor.beat).toBeCloseTo(t * 2, 9); }
    expect([cursor.back, cursor.ahead, cursor.doubt]).toEqual([0, 0, 0]);
  });
  it('makes up for a late estimate once, from the moment it describes', () => {
    const cursor = new CursorMotion(), late = 0.2;
    for (let t = 0; t < 4; t += 1 / 60) { cursor.receive(estimate(t - late, [place((t - late) * 2, 0.95, 0.1)])); cursor.frame(t, 1 / 60); }
    expect(Math.abs(cursor.beat - 8)).toBeLessThan(0.1);
  });
  it('glides through a wobble without going backwards, and moves only for a rival that lasts', () => {
    const cursor = new CursorMotion();
    let before = 0;
    for (let t = 0; t < 3; t += 1 / 60) {
      const blip = t > 1 && t < 1.1;
      cursor.receive(estimate(t, blip ? [place(20, 0.8, 0.2), place(t * 2, 0.2, 0.2)] : [place(t * 2 + 0.15 * Math.sin(t * 9), 0.9, 0.2)]));
      cursor.frame(t, 1 / 60);
      expect(cursor.beat).toBeGreaterThanOrEqual(before);
      before = cursor.beat;
    }
    expect(cursor.beat).toBeLessThan(7);
    for (let t = 3; t < 3.6; t += 1 / 60) { cursor.receive(estimate(t, [place(20, 0.95, 0.1, 0)])); cursor.frame(t, 1 / 60); }
    expect(cursor.beat).toBeCloseTo(20, 1);
  });
  it('does not take waiting for the first note for a stop', () => {
    const cursor = new CursorMotion();
    for (let t = 0; t < 3; t += 1 / 60) { cursor.receive({ ...estimate(t, [place(0, 1, 0, 0)], 1), phase: 'waiting' }); cursor.frame(t, 1 / 60); }
    expect([cursor.waiting, cursor.stoppedFor]).toEqual([true, 0]);
  });
});

/** The synth's port on a clock moved by hand. */
function keepUpRig({ document, performance, timeline }: ReturnType<typeof read>, bpm = 120, counted = true) {
  let now = 0, handles = 0;
  const timers = new Map<number, { at: number; fn: () => void }>(), clicks: { at: number; countIn: boolean }[] = [], notes: number[] = [];
  const port: HostPort = {
    now: () => now, unlock: async () => {}, configure() {}, cancel() {}, setVolume() {}, dispose() {}, setLevels() {},
    schedule: batch => { for (const n of batch.notes ?? []) notes.push(n.at); },
    click: (at, _accent, countIn = false) => { clicks.push({ at, countIn }); },
  };
  const keepUp = new KeepUp(performance, document, timeline, port, bpm, () => {}, { timers: {
    setTimeout: (fn, ms) => { timers.set(++handles, { at: now + ms / 1000, fn }); return handles; },
    clearTimeout: handle => { timers.delete(handle as number); },
  } }, counted);
  const run = async (seconds: number, each: (e: Estimate) => void = () => {}) => {
    const until = now + seconds;
    while (now < until - 1e-9) {
      now += 0.01;
      for (const [handle, t] of [...timers]) if (t.at <= now) { timers.delete(handle); t.fn(); }
      await Promise.resolve();
      each(keepUp.estimate(now));
    }
  };
  return { keepUp, clicks, notes, run, beat: () => keepUp.estimate(now).places[0]!.beat };
}
const four = () => read(score(Array.from({ length: 4 }, (_, i) => ({
  ...(i ? {} : { global: { ...time(4, 4), tempos: [{ bpm: 120, value: { base: 'quarter' } }] } }),
  content: [1, 2, 3, 4].map(() => quarter(1, 'E', 4)),
}))));
describe('setting off', () => {
  const DELAY = 0.25, bpm = 60;
  /** A player at the right tempo from 2 s in, heard DELAY late: the cursor against them, frame by frame. */
  const opening = (score: ConstructorParameters<typeof TrackingFollower>[0]['score']) => {
    const follower = new TrackingFollower({ score, from: 0, bpm }), cursor = new CursorMotion(), seen: { at: number; off: number; inside: boolean; waiting: boolean }[] = [];
    let told = 0;
    for (let now = 0; now < 4; now += 1 / 60) {
      for (; told + 0.05 <= now - DELAY; told += 0.05) cursor.receive(follower.hear(told + 0.05, score.notes.filter(n => n.beat + 2 >= told && n.beat + 2 < told + 0.05).map(n => ({ midi: n.midi, time: n.beat + 2 }))));
      cursor.frame(now, 1 / 60);
      const at = now - 2, beat = Math.max(0, at);
      seen.push({ at, off: cursor.beat - beat, inside: beat >= cursor.beat - cursor.back - 0.06 && beat <= cursor.beat + cursor.ahead + 0.06, waiting: cursor.waiting });
    }
    return seen;
  };
  const notes = [60, 64, 67, 72, 64, 67, 71, 62].map((midi, i) => ({ id: `n${i}`, beat: i * 0.75, duration: 0.75, midi }));
  const seen = opening({ notes, bars: [{ from: 0, to: 6 }], end: 6, tempo: [{ beat: 0, scale: 1 }] });
  it('sets off on the first note, and is with the player soon after', () => {
    expect(seen.filter(s => s.at < 0).every(s => s.waiting && Math.abs(s.off) < 0.02)).toBe(true);
    expect(seen.find(s => !s.waiting)!.at).toBeLessThan(0.4);
    expect(Math.max(...seen.filter(s => s.at > 0.55).map(s => Math.abs(s.off)))).toBeLessThan(0.12);
  });
  it('keeps the player inside the band from the start', () => {
    const playing = seen.filter(s => s.at > 0);
    expect(playing.filter(s => s.inside).length / playing.length).toBeGreaterThan(0.95);
  });
});

describe('Keep up', () => {
  it('counts a bar in, then plays at the tempo chosen with the cursor on the sound', async () => {
    const { keepUp, clicks, notes, run, beat } = keepUpRig(four(), 60);
    expect(keepUp.estimate(0).phase).toBe('waiting');
    await keepUp.play();
    await run(2);
    expect(keepUp.counting).toMatchObject({ of: 4 });
    expect(beat()).toBe(0);
    await run(4.25);
    expect(clicks.filter(c => c.countIn)).toHaveLength(4);
    // Four beats of count at 60 bpm and the quarter second the synth is kept supplied by.
    expect(notes[0]).toBeCloseTo(clicks[0]!.at + 4, 6);
    expect(beat()).toBeCloseTo(2, 1);
    const e = keepUp.estimate(1);
    expect(e).toMatchObject({ phase: 'following', stopped: 0, notes: [] });
    expect(e.places).toEqual([{ beat: e.places[0]!.beat, from: e.places[0]!.beat, to: e.places[0]!.beat, probability: 1, beatsPerSecond: 1 }]);
    keepUp.dispose();
  });
  it('goes back and on by bars, and counts in again from there', async () => {
    const { keepUp, run, beat } = keepUpRig(four());
    await keepUp.play();
    await run(2 + 0.25 + 2.5);
    expect(barAt(four().timeline.bars, beat())).toBe(1);
    await keepUp.step(1);
    expect(beat()).toBe(8);
    await run(1);
    expect(keepUp.counting).not.toBeNull();
    await keepUp.step(-1);
    await keepUp.step(-1);
    await keepUp.step(-1);
    expect(beat()).toBe(0);
    await run(2.6);
    expect(beat()).toBeGreaterThan(0);
    keepUp.dispose();
  });
  it('moves by bars while paused and stays paused', async () => {
    const { keepUp, run, beat } = keepUpRig(four());
    await keepUp.step(1);
    await run(1);
    expect([keepUp.playing, keepUp.counting, beat()]).toEqual([false, null, 4]);
    keepUp.dispose();
  });
  it('pauses where it is and picks up from the start of that bar', async () => {
    const { keepUp, run, beat } = keepUpRig(four());
    await keepUp.play();
    await run(2.25 + 3);
    keepUp.pause();
    expect(beat()).toBeCloseTo(6, 1);
    expect(keepUp.estimate(0)).toMatchObject({ phase: 'following', stopped: 1 });
    await keepUp.play();
    expect([beat(), keepUp.playing]).toEqual([4, true]);
    keepUp.dispose();
  });
  it('stops at the end and stands at the beginning again', async () => {
    const { keepUp, run, beat } = keepUpRig(four(), 240);
    await keepUp.play();
    await run(1 + 0.25 + 4.5);
    expect([keepUp.playing, beat()]).toEqual([false, 0]);
    await keepUp.play();
    expect(keepUp.playing).toBe(true);
    keepUp.dispose();
  });
  it('starts at once when it is not to be counted in, and says when it has ended', async () => {
    const { keepUp, clicks, run, beat } = keepUpRig(four(), 120, false);
    let ended = 0;
    keepUp.onEnd = () => ended++;
    await keepUp.step(2);
    expect(keepUp.barStart).toBe(8);
    await keepUp.play();
    await run(1.25);
    expect([clicks.filter(c => c.countIn).length, keepUp.counting]).toEqual([0, null]);
    expect(beat()).toBeCloseTo(10, 0);
    await run(4);
    expect([ended, keepUp.playing, keepUp.barStart]).toEqual([1, false, 0]);
    keepUp.dispose();
  });
  describe('with the playback tray', () => {
    const { timeline, performance, document } = four(), at = (state: 'playing' | 'paused', beat: bigint, loop?: object) =>
      playerEstimate(timeline, performance, { state, rate: 0.5, scorePosition: null, transport: { position: rational(beat, 4n), ...(loop ? { loop } : {}) } as never }, 3);
    it('is where the synth is, at the rate it is set to', () => {
      expect(at('playing', 5n)).toMatchObject({ phase: 'following', stopped: 0, places: [{ beat: 5, probability: 1, beatsPerSecond: 1 }] });
      expect(at('paused', 5n)).toMatchObject({ phase: 'following', stopped: 1 });
    });
    it('waits at the start of a bar, and through a count-in', () => {
      expect(at('paused', 4n)).toMatchObject({ phase: 'waiting', stopped: 1 });
      expect(at('playing', 4n, { counting: { beat: 2, of: 4 } })).toMatchObject({ phase: 'waiting', stopped: 1 });
    });
    it('is where a recording is by its sync, and nowhere without one', () => {
      const recording = (scorePosition: { ordinal: number; metricOffset: ReturnType<typeof rational> } | null) => playerEstimate(timeline, performance, { state: 'playing', rate: 1, scorePosition, transport: undefined }, 0);
      expect(recording({ ordinal: 2, metricOffset: rational(1n, 4n) })!.places[0]!.beat).toBe(9);
      expect(recording(null)).toBeNull();
    });
    it('calls the bar after a pickup 1, as the score does', () => {
      const pickup = structuredClone(document); pickup.global.measures[0]!.number = 0;
      expect([0n, 4n, 8n].map(beat => formatPlaybackPosition(performance, rational(beat, 4n), pickup).split(' · ')[0])).toEqual(['# 0.1', '# 1.1', '# 2.1']);
    });
  });
  it('counts only the part of the bar a pickup leaves out, and never less than two beats', () => {
    expect([countInBeats(4, 4), countInBeats(1, 4), countInBeats(3, 4), countInBeats(1, 3)]).toEqual([4, 3, 5, 2]);
  });
});

const seeded = (a: number) => () => { a = (a * 16807) % 2147483647; return a / 2147483647; };
/** The simulated player, the follower and the cursor on one clock, as the page runs them. */
function follow(timeline: Timeline, seconds: number, act: (t: number, r: Rehearsal) => void = () => {}, bpm = timeline.bpm, unheard = 0) {
  const start = { score: timeline, from: 0, bpm }, follower = new TrackingFollower(start), cursor = new CursorMotion(), told: Estimate[] = [], played: string[] = [];
  const rehearsal = new Rehearsal(start, { hear: (until, notes) => { const e = follower.hear(until, notes); told.push(e); cursor.receive(e); } }, seeded(7), { delay: 0.4, unheard });
  rehearsal.act('steady');
  const out: { t: number; truth: number; beat: number }[] = [];
  for (let t = 0; t <= seconds; t += 1 / 60) {
    act(t, rehearsal);
    rehearsal.tick(t, 0, pluck => played.push(...pluck.notes.map(n => `${n.midi}`)));
    cursor.frame(t, 1 / 60);
    out.push({ t, truth: rehearsal.player.at(t), beat: cursor.beat });
  }
  const error = (from: number, to: number) => {
    const errors = out.filter(s => s.t > from && s.t < to).map(s => Math.abs(s.beat - s.truth)).sort((a, b) => a - b);
    return errors[Math.floor(errors.length * 0.9)]!;
  };
  return { told, error, played, marks: told.flatMap(e => e.notes) };
}
/** A quarter note on a string that asks for something. */
const asks = (string: number, step: string, octave: number, id: string, tab?: Item): Item =>
  ({ duration: { base: 'quarter' }, notes: [{ id, pitch: { step, octave }, _x: { mnxLab: { string, ...(tab ? { tab: { technique: tab } } : {}) } } }] });
describe('playing techniques', () => {
  it('joins a note to the one it is slid or hammered from, and says how', () => {
    const { notes } = read(score([{ global: time(4, 4), content: [
      asks(1, 'E', 4, 'a', { slide: { type: 'shift', target: 'b' } }), asks(1, 'G', 4, 'b', { slide: { type: 'legato', target: 'c' } }),
      asks(1, 'A', 4, 'c', { hammerPull: { target: 'd' } }), asks(1, 'G', 4, 'd', { slide: { type: 'slideOut', direction: 'down' } }),
    ] }])).timeline;
    expect(notes.map(n => [n.slidFrom, n.slurredFrom, n.legato, n.technique.slideOut])).toEqual([[0, 0, false, 0], [1, 0, false, 0], [1, 0, true, 0], [0, 1, true, -1]]);
  });
  it('listens for a string bent before it is plucked at the bent pitch, and for any other bend at the written one', () => {
    const { notes } = read(score([{ global: time(2, 4), content: [
      asks(2, 'D', 4, 'a', { bend: { points: [{ position: 0, alter: 2 }, { position: 1, alter: 0 }] } }),
      asks(2, 'D', 4, 'b', { bend: { points: [{ position: 0, alter: 0 }, { position: 0.5, alter: 2 }] } }),
    ] }])).timeline;
    expect(notes.map(n => n.midi)).toEqual([64, 62]);
    expect(notes[0]!.technique.bend).toEqual([{ at: 0, up: 2 }, { at: 1, up: 0 }]);
    expect([1, 2, 3, 4, 0.5, 5].map(bendLabel)).toEqual(['½', 'full', '1½', '2', '¼', '2½']);
  });
  it('draws a grace note the synth has nothing to steal from, before its beat, each time it comes round', () => {
    const grace = (...content: Item[]) => ({ type: 'grace', graceType: 'stealPrevious', content });
    const { timeline } = read(score([{ global: { ...time(4, 4), repeatStart: {}, repeatEnd: {} }, content: [
      grace(asks(3, 'G', 3, 'g1'), asks(3, 'A', 3, 'g2', { hammerPull: { target: 'm' } })), asks(3, 'B', 3, 'm'), rest('quarter'),
      grace(asks(2, 'C', 4, 'g3')), asks(2, 'D', 4, 'n'), grace(asks(1, 'F', 4, 'g4')), asks(1, 'G', 4, 'o'),
    ] }]));
    expect(timeline.notes.map(n => [n.id.slice(3), n.beat, n.early])).toEqual([0, 4].flatMap(bar => [
      ['g1', bar, 2], ['g2', bar, 1], ['m', bar, 0], ['g3', bar + 2, 1], ['n', bar + 2, 0], ['g4', bar + 2.875, 0], ['o', bar + 3, 0],
    ]));
    // All of them lean, and none is asked of a listener or divides the beat.
    expect(timeline.notes.filter(n => n.grace && n.faint)).toHaveLength(8);
    expect(timeline.notes.find(n => n.id === 'w1:m')!.slurredFrom).toBe(1);
    expect(timeline.pulses.every(p => p.divisions === 2)).toBe(true);
  });
  it('keeps a rolled chord together, says which way it goes, and leaves the follower its sounds', () => {
    const chord = (base: string, ...notes: [number, string, number, string][]): Item => ({ duration: { base }, notes: notes.map(([string, step, octave, id]) => ({ id, pitch: { step, octave }, _x: { mnxLab: { string } } })) });
    const document = (rolled: boolean) => {
      const made = score([{ global: { ...time(4, 4), repeatStart: {}, repeatEnd: {} }, content: [
        chord('half', [4, 'E', 3, 'a1'], [3, 'G', 3, 'a2'], [2, 'C', 4, 'a3']), chord('half', [4, 'E', 3, 'b1'], [3, 'G', 3, 'b2'], [2, 'C', 4, 'b3'], [1, 'E', 4, 'b4']),
      ] }]);
      if (rolled) made.parts[0]!.measures[0]!.arpeggios = [{ position: { fraction: [1, 2] }, span: { start: 'b1', end: 'b4' }, direction: 'down', _x: { mnxLab: { strum: true } } }, { position: { fraction: [0, 1] }, span: { start: 'a1', end: 'a3' }, direction: 'up' }];
      return read(made).timeline;
    };
    const plain = document(false), rolled = document(true), { notes, rolls, pulses } = rolled;
    expect(rolls).toEqual([0, 4].flatMap(bar => [{ beat: bar, high: 2, low: 4, way: 'up', strum: false }, { beat: bar + 2, high: 1, low: 4, way: 'down', strum: true }]));
    const at = (id: string) => notes.find(n => n.id === `w0:${id}`)!;
    expect([at('a1').beat, at('a3').beat, at('b4').beat, at('b1').beat]).toEqual([0, 0.125, 2, 2.09375]);
    for (const n of notes) expect(n.beat - n.rolled).toBe(plain.notes.find(m => m.id === n.id)!.beat);
    // Nothing else about the chord changes.
    expect(pulses).toEqual(plain.pulses);
    const shapes = (t: Timeline) => t.hand.boxes.map(b => ({ ...b, dots: [...b.dots].sort((a, c) => a.high - c.high), open: [...b.open].sort() }));
    expect(shapes(rolled)).toEqual(shapes(plain));
    expect(notes.map(n => [n.id, n.left, n.right]).sort()).toEqual(plain.notes.map(n => [n.id, n.left, n.right]).sort());
  });
  it('never calls a grace note or a dead note missed, nor doubts the player for not hearing one', () => {
    const { timeline } = read(score([{ global: time(4, 4), content: [
      asks(1, 'E', 4, 'a'), { type: 'grace', graceType: 'stealPrevious', content: [asks(2, 'C', 4, 'g')] }, asks(2, 'D', 4, 'b'), asks(1, 'G', 4, 'x', { dead: true }), asks(3, 'A', 3, 'c'),
    ] }]));
    expect(timeline.notes.filter(n => n.faint).map(n => n.grace)).toEqual([true, false]);
    const follower = new TrackingFollower({ score: timeline, from: 0, bpm: 60 }), results = [];
    for (let t = 0.1; t < 5; t += 0.1) results.push(...follower.hear(t, timeline.notes.filter(n => !n.faint && 1 + n.beat < t && 1 + n.beat >= t - 0.1).map(n => ({ time: 1 + n.beat, midi: n.midi }))).notes);
    expect(results.map(r => r.result)).toEqual(['heard', 'heard', 'heard']);
  });
});
describe('a loop to listen for', () => {
  it('goes back to the first bar each time the player does, from that bar’s first notes', async () => {
    const { timeline } = read(await PASSAGES[0]!.load()), first = 1, last = 2, loop = barsOnly(timeline, first, last);
    const from = timeline.bars[first]!.from, to = timeline.bars[last]!.to;
    expect([loop.bars.length, loop.end]).toEqual([2, to]);
    expect(loop.notes.every(n => n.beat >= from && n.beat < to)).toBe(true);
    const bps = timeline.bpm / 60, long = (to - from) / bps, cursor = new CursorMotion(from), follower = new TrackingFollower({ score: loop, from, bpm: timeline.bpm });
    const sounds = [0, 1, 2, 3].flatMap(k => loop.notes.filter(n => !n.faint).map(n => ({ time: 1 + k * long + (n.beat - from) / bps, midi: n.midi }))).sort((a, b) => a.time - b.time);
    const late: number[] = [], off: number[] = [];
    let told = 0, turn = 0;
    for (let t = 0; t < 1 + 4 * long; t += 1 / 60) {
      // Heard a tenth of a second late, twenty times a second.
      if (t - told >= 0.05) { const until = t - 0.1; cursor.receive(follower.hear(until, sounds.filter(n => n.time > told - 0.1 && n.time <= until))); told = t; }
      cursor.frame(t, 1 / 60);
      const into = t - 1 - turn * long, truth = from + into * bps;
      if (turn < 3 && into >= long) { turn++; late.push(NaN); continue; }
      if (into < 0) continue;
      const error = Math.abs(cursor.beat - truth) / bps;
      if (turn && Number.isNaN(late[turn - 1]!) && error < 0.25) late[turn - 1] = into;
      if (into > 1.5) off.push(error);
    }
    expect(late.every(s => s < 1.5)).toBe(true);
    expect(off[Math.floor(off.length * 0.9)]!).toBeLessThan(0.2);
  });
});
describe('the end of the piece', () => {
  /** The seconds after the last note played at which it is taken to be over; null, not within twelve. */
  const overAfter = (timeline: Timeline, count: number, more: number[] = []) => {
    const from = timeline.bars.at(-4)!.from, bps = timeline.bpm / 60, ending = new Ending(timeline.end), follower = new TrackingFollower({ score: timeline, from, bpm: timeline.bpm });
    const beats = [...new Set(timeline.notes.filter(n => n.beat >= from && !n.faint).map(n => n.beat))].slice(0, count), last = 1 + (beats.at(-1)! - from) / bps;
    const sounds = [...timeline.notes.filter(n => !n.faint && beats.includes(n.beat)).map(n => ({ time: 1 + (n.beat - from) / bps, midi: n.midi })), ...more.map(s => ({ time: last + s, midi: 40 }))].sort((a, b) => a.time - b.time);
    for (let t = 0; t < last + 12; t += 0.05) { const heard = sounds.filter(n => n.time > t - 0.05 && n.time <= t); if (ending.over(follower.hear(t, heard), heard.length)) return t - last; }
    return null;
  };
  it('is about five seconds after it was played to its end, and never while they have only stopped on the way', async () => {
    const { timeline } = read(await PASSAGES.find(p => p.id === 'ukulele-picking')!.load());
    const whole = overAfter(timeline, Infinity)!;
    expect(whole).toBeGreaterThan(5);
    expect(whole).toBeLessThan(7);
    // A note played while it rings puts it off.
    expect(overAfter(timeline, Infinity, [3])! - whole).toBeGreaterThan(2);
    expect(overAfter(timeline, 16)).toBeNull();
    expect(overAfter(timeline, 1)).toBeNull();
  });
  it('does not come before the first note', () => {
    const ending = new Ending(4), waiting: Estimate = { audioTime: 0, phase: 'waiting', stopped: 1, places: [{ beat: 4, from: 4, to: 4, probability: 1, beatsPerSecond: 0 }], notes: [] };
    expect([0, 6, 12].some(audioTime => ending.over({ ...waiting, audioTime }, 0))).toBe(false);
  });
});
/** Do something once, at a time. */
const once = (at: number, act: (r: Rehearsal) => void) => { let done = false; return (t: number, r: Rehearsal) => { if (t >= at && !done) { done = true; act(r); } }; };
describe('following the simulated player', () => {
  it('waits for the first note, then keeps the cursor on the player though it hears them late', async () => {
    const { timeline } = read(await PASSAGES[0]!.load()), { told, error } = follow(timeline, 14);
    expect(told[0]).toMatchObject({ phase: 'waiting' });
    expect(error(3, 14)).toBeLessThan(0.2);
    // Its speed is the player's: beats a second at the set tempo.
    expect(told.at(-1)!.places[0]!.beatsPerSecond / (timeline.bpm / 60)).toBeCloseTo(1, 0);
  });
  it('says every note was heard when it was, and which were not', async () => {
    const { timeline } = read(await PASSAGES[0]!.load());
    const all = follow(timeline, 20).marks, some = follow(timeline, 20, undefined, undefined, 0.15).marks;
    const missed = (marks: typeof all) => marks.filter(m => m.result === 'missed').length / marks.length;
    expect(all.length).toBeGreaterThan(40);
    expect(new Set(all.map(m => m.id)).size).toBe(all.length);
    expect(missed(all)).toBeLessThan(0.02);
    expect(Math.abs(missed(some) - 0.15)).toBeLessThan(0.08);
  });
  it('calls wrong notes missed, and nothing missed because the player stopped', async () => {
    const { timeline } = read(await PASSAGES[0]!.load());
    const wrong = follow(timeline, 14, once(6, r => r.act('wrong'))).marks.filter(m => m.result === 'missed').length;
    expect(wrong).toBeGreaterThanOrEqual(3);
    const { told, marks } = follow(timeline, 14, once(8, r => r.act('stop')));
    expect(marks.filter(m => m.result === 'missed')).toEqual([]);
    expect(told.at(-1)!.stopped).toBeGreaterThan(0.7);
  });
  it('finds a player who goes back a bar or on a bar, and judges replayed notes again', async () => {
    const { timeline } = read(await PASSAGES[0]!.load());
    for (const by of [-1, 1]) {
      const { error, marks } = follow(timeline, 20, once(9, r => r.step(by)));
      expect(error(13.5, 20), `by ${by}`).toBeLessThan(0.25);
      const twice = marks.length - new Set(marks.map(m => m.id)).size;
      if (by < 0) expect(twice).toBeGreaterThan(3); else expect(twice).toBe(0);
      // The bar skipped was not missed: nobody tried to play it.
      if (by > 0) expect(marks.filter(m => m.result === 'missed').length).toBeLessThan(4);
    }
  });
  it('follows a tempo change the score writes, and a start from another bar', async () => {
    const line = (step: string, octave: number) => quarter(1, step, octave);
    const { timeline } = read(score(Array.from({ length: 8 }, (_, i) => ({
      ...(i === 0 ? { global: { ...time(4, 4), tempos: [{ bpm: 120, value: { base: 'quarter' } }] } } : i === 4 ? { global: { tempos: [{ bpm: 60, value: { base: 'quarter' } }] } } : {}),
      content: ['E', 'F', 'G', 'A'].map((s, k) => line(s, i % 2 ? 4 : k % 2 ? 4 : 5)),
    }))));
    const { error, told } = follow(timeline, 18);
    expect(error(10, 18)).toBeLessThan(0.3);
    expect(told.at(-1)!.places[0]!.beatsPerSecond).toBeLessThan(1.3);
    const follower = new TrackingFollower({ score: timeline, from: 8, bpm: 120 });
    expect(follower.hear(0.5, []).places[0]!.beat).toBeCloseTo(8, 0);
  });
  it('loses no note between two reports, however short they are', async () => {
    const { timeline } = read(await PASSAGES[0]!.load()), start = { score: timeline, from: 0, bpm: timeline.bpm };
    const heard = timeline.notes.filter(n => n.beat < 12).map(n => ({ time: 1 + n.beat * 60 / timeline.bpm, midi: n.midi })), end = 1 + 12 * 60 / timeline.bpm;
    const place = (every: number) => {
      const f = new TrackingFollower(start);
      let e = f.hear(0, []);
      for (let k = 1; k * every < end; k++) e = f.hear(k * every, heard.filter(n => n.time >= (k - 1) * every && n.time < k * every));
      return e.places[0]!;
    };
    expect(place(1 / 60).probability).toBeGreaterThan(0.9);
    expect(Math.abs(place(1 / 60).beat - place(0.1).beat)).toBeLessThan(0.3);
  });
  it('goes to another bar without starting a player who has stopped', async () => {
    const { timeline } = read(await PASSAGES[0]!.load()), player = new SimulatedPlayer({ score: timeline, from: 0, bpm: 90 }, () => 0.5);
    let plucks = 0;
    const play = (to: number) => player.advance(to, () => plucks++);
    play(3);
    player.act('stop');
    player.step(1);
    player.step(1);
    expect(player.heading).toBe(2);
    const before = plucks;
    play(6);
    expect([player.halted, plucks]).toEqual([true, before]);
    player.act('carry');
    play(6.5);
    expect(plucks).toBeGreaterThan(before);
    expect(barAt(timeline.bars, player.at(6.5))).toBe(2);
  });
  it('ends once the follower has heard the last note', async () => {
    const { timeline } = read(await PASSAGES[1]!.load());
    let last = 0;
    const rehearsal = new Rehearsal({ score: timeline, from: 0, bpm: 120 }, { hear: until => { last = until; } }, () => 0.5);
    rehearsal.act('steady');
    let ended = 0;
    for (let t = 0; t < 20 && !rehearsal.over; t += 1 / 60) { rehearsal.tick(t, 0, () => {}); if (!rehearsal.player.finished) ended = t; }
    expect(rehearsal.over).toBe(true);
    expect(last).toBeGreaterThanOrEqual(ended);
  });
});
