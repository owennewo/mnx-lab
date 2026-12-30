// The guess at which finger plays what (docs/play-along.md): the score's own fingering always wins,
// the document is never touched, a hand is never asked for the impossible, and on the four built-in
// passages it mostly agrees with the fingering set by hand.
import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { compilePerformance } from '../../src/audio/performance.ts';
import type { MnxStructure } from '../../src/model/mnx.ts';
import { guessFingers, type FingerNote } from '../../src/playalong/fingering.ts';
import { PASSAGES } from '../../src/playalong/passages.ts';
import { makeTimeline } from '../../src/playalong/timeline.ts';

const fixture = (name: string): MnxStructure =>
  JSON.parse(fs.readFileSync(path.join(import.meta.dirname, '../../converters/fixtures', `${name}.mnx.json`), 'utf8'));
function timelineOf(document: MnxStructure) {
  const compiled = compilePerformance(document);
  if (!compiled.ok) throw new Error(JSON.stringify(compiled.diagnostics));
  const made = makeTimeline(document, compiled.performance);
  if (!made.ok) throw new Error(made.message);
  return made.timeline;
}
/** `string/fret` at a beat, ringing for a beat unless told otherwise. */
const at = (beat: number, place: string, extra: Partial<FingerNote> = {}): FingerNote => {
  const [string, fret] = place.split('/').map(Number) as [number, number];
  return { beat, duration: 1, string, fret, grip: 0, left: null, right: null, ...extra };
};
const left = (...notes: FingerNote[]) => guessFingers(notes, 0.6).map(f => f.left ?? '-').join('');
const right = (...notes: FingerNote[]) => guessFingers(notes, 0.6).map(f => f.right ?? '-').join('');

describe('the left hand', () => {
  it('holds the open chords as they are taught', () => {
    expect(left(at(0, '2/1'), at(0, '4/2'), at(0, '5/3'))).toBe('123'); // C
    expect(left(at(0, '2/1'), at(0, '3/2'), at(0, '4/2'))).toBe('132'); // Am
    expect(left(at(0, '3/1'), at(0, '4/2'), at(0, '5/2'))).toBe('132'); // E
  });
  it('holds the same shape when its notes come one by one', () => {
    expect(left(at(0, '4/2', { duration: 3 }), at(0.5, '3/2', { duration: 2.5 }), at(1, '2/1', { duration: 2 }))).toBe('231');
  });
  // Low string to high. Where there are several, each is a common way to hold it.
  const CHORDS: [string, string, string[]][] = [
    ['C', 'x32010', ['x32010']], ['Am', 'x02210', ['x02310']], ['E', '022100', ['023100']], ['Em', '022000', ['023000', '012000']],
    ['A', 'x02220', ['x01230', 'x02340', 'x01110', 'x02130']], ['D', 'xx0232', ['xx0132']], ['Dm', 'xx0231', ['xx0231', 'xx0241']],
    ['G', '320003', ['320004', '210003', '210004']], ['G7', '320001', ['320001']], ['C7', 'x32310', ['x32410']], ['A7', 'x02020', ['x02030', 'x01020']],
    ['Am7', 'x02010', ['x02010']], ['E7', '020100', ['020100']], ['D7', 'xx0212', ['xx0213']], ['Fmaj7', 'xx3210', ['xx3210']],
    ['F', '133211', ['134211']], ['Fm', '133111', ['134111']], ['Bm', 'x24432', ['x13421']], ['B flat', 'x13331', ['x12341', 'x13331']],
  ];
  const ORDERS: [string, number[], number][] = [
    ['struck together', [1, 2, 3, 4, 5, 6], 0], ['upwards', [6, 5, 4, 3, 2, 1], 0.5], ['downwards', [1, 2, 3, 4, 5, 6], 0.5],
    ['thumb then fingers', [6, 4, 3, 2, 1, 5], 0.5], ['alternating', [5, 3, 4, 2, 6, 1], 0.5],
  ];
  it.each(ORDERS)('holds a common chord the same usual way %s, whether or not its notes ring', (_, order, step) => {
    for (const ring of [true, false]) for (const [name, frets, usual] of CHORDS) {
      const notes = order.filter(s => frets[6 - s] !== 'x').map((s, i) => at(i * step, `${s}/${frets[6 - s]}`, { duration: ring ? 4 - i * step : 0.5 }));
      const shape = [...frets];
      guessFingers(notes, 0.6).forEach((f, i) => { shape[6 - notes[i]!.string] = f.left ?? '0'; });
      expect(usual, name).toContain(shape.join(''));
    }
  });
  it('lays one finger flat only where nothing under it is open', () => {
    expect(left(at(0, '1/5'), at(0, '2/5'), at(0, '3/5'), at(0, '4/7'))).toBe('1113');
    const open = guessFingers([at(0, '1/3'), at(0, '3/0'), at(0, '6/3')], 0.6).map(f => f.left);
    expect(open[0]).not.toBe(open[2]);
  });
  it('slides with one finger and hammers on with another', () => {
    const slid = left(at(0, '1/2'), at(1, '1/4', { from: { index: 0, by: 'slide' } }));
    expect(slid[0]).toBe(slid[1]);
    const hammered = left(at(0, '1/2'), at(1, '1/3', { from: { index: 0, by: 'slur' } }));
    expect(hammered[0]).not.toBe(hammered[1]);
  });
  it('works around what the score writes, and says nothing for a shape no hand reaches', () => {
    expect(left(at(0, '2/1', { left: '2' }), at(0, '4/2'))).toBe('23');
    expect(left(at(0, '6/2', { left: 'T' }), at(0, '1/2'))).toMatch(/^T[1-4]$/);
    expect(left(at(0, '1/1'), at(0, '6/12'), at(1, '1/1'))).toMatch(/^--[1-4]$/);
  });
});

describe('the right hand', () => {
  it('gives the thumb the bass and a finger to each string above it', () => {
    expect(right(at(0, '1/0'), at(0, '2/1'), at(0, '3/0'), at(0, '5/3'))).toBe('amip');
  });
  it('does not repeat a finger on a fast run, and never plucks a slurred note', () => {
    const run = right(...[0, 1, 2, 3].map(i => at(i / 4, `2/${i}`)));
    for (let i = 1; i < run.length; i++) expect(run[i]).not.toBe(run[i - 1]);
    expect(right(at(0, '2/1'), at(1, '2/3', { from: { index: 0, by: 'slur' } }))).toMatch(/^[pima]-$/);
  });
  it('leaves a strum alone', () => {
    expect(right(...[1, 2, 3, 4, 5, 6].map(s => at(0, `${s}/0`)))).toBe('------');
  });
});

/** The left-hand fingers set by hand when the passages were written, in time then string order; 0 is open. */
const BY_HAND: Record<string, string> = {
  'repeating-pattern': '03021430210032100321312031204300043000',
  'moving-hand': '002341000113412410021040231',
  'slow-thumb-busy-fingers': '13410201042000041034123003012',
  'semiquavers-and-triplets': '0310132310133010201030102103201401410410230104102103',
  'ukulele-picking': '300300030000002000001012101321310131',
};
describe('the guess for a score', () => {
  it('mostly agrees with the hand-set fingering of the passages', async () => {
    let held = 0, heldRight = 0, plucked = 0, pluckedRight = 0;
    // The techniques are practised one at a time: no hand position to agree about, and its fingers are written.
    for (const passage of PASSAGES.filter(p => p.id !== 'ukulele-techniques')) {
      const document = structuredClone(await passage.load()), written = timelineOf(document).notes;
      const bare = JSON.parse(JSON.stringify(document, (key, value) => (key === 'fingering' ? undefined : value))) as MnxStructure;
      const guessed = timelineOf(bare).notes, byHand = BY_HAND[passage.id]!;
      expect(guessed).toHaveLength(byHand.length * 2);
      guessed.forEach((n, i) => {
        const finger = byHand[i % byHand.length]!;
        expect(n.left === null).toBe(finger === '0');
        if (finger !== '0') { held++; if (n.left === finger) heldRight++; }
        const plucks = written[i]!;
        if (plucks.right && !plucks.guessed.right) { plucked++; if (n.right === plucks.right) pluckedRight++; }
      });
    }
    // 96% and 90% when written.
    expect(heldRight / held).toBeGreaterThan(0.92);
    expect(pluckedRight / plucked).toBeGreaterThan(0.85);
  });
  /** The left hand in the first bar with this label. */
  const hold = (document: MnxStructure, label: string) => {
    const { bars, notes } = timelineOf(document), bar = bars.find(b => b.label === label)!;
    return notes.filter(n => n.beat >= bar.from && n.beat < bar.to && n.left).map(n => `${n.string}/${n.text}:${n.left}`);
  };
  it('holds the A minor shape through a broken chord, whatever the next bar asks', async () => {
    const moving = await PASSAGES.find(p => p.id === 'moving-hand')!.load();
    expect(hold(moving, 'Bar 1')).toEqual(['4/2:2', '3/2:3', '1/3:4', '2/1:1']);
    expect(hold(fixture('House-of-the-Rising-Sun'), 'Bar 2').slice(0, 2)).toEqual(['3/2:3', '4/2:2']);
  });
  it("keeps the score's own fingers, marks the rest as guesses, and leaves the document alone", async () => {
    const document = structuredClone(await PASSAGES[0]!.load()), before = JSON.stringify(document);
    const { notes } = timelineOf(document);
    expect(JSON.stringify(document)).toBe(before);
    expect(notes.every(n => n.right && !n.guessed.right)).toBe(true);
    expect(notes.filter(n => n.text !== '0').every(n => n.left && n.guessed.left)).toBe(true);
    const first = document.parts[0]!.measures[0]!.sequences!.flatMap(s => s.content as { notes?: { _x?: { mnxLab?: Record<string, unknown> } }[] }[])
      .flatMap(e => e.notes ?? []).find(n => n._x?.mnxLab?.string === 5)!;
    first._x!.mnxLab!.fingering = { hand: 'left', finger: '4' };
    const changed = timelineOf(document).notes.find(n => n.string === 5)!;
    expect([changed.left, changed.guessed.left]).toEqual(['4', false]);
  });
  it.each(['House-of-the-Rising-Sun', 'Sun-did-glide', 'Vestapol', 'Triplets-and-graces'])('%s: every fretted note gets a finger, and a chord never uses one twice', name => {
    const { notes } = timelineOf(fixture(name));
    expect(notes.filter(n => /^[1-9]/.test(n.text) && !n.left)).toEqual([]);
    for (const [i, a] of notes.entries()) for (const b of notes.slice(i + 1, i + 7)) {
      if (Math.abs(b.beat - a.beat) > 1e-6) break;
      if (a.right) expect(b.right).not.toBe(a.right);
      // Only finger 1 lies flat, and only along one fret.
      if (a.left && a.left === b.left) expect([a.left, a.text]).toEqual(['1', b.text]);
    }
  });
});
