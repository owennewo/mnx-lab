// Tab text (tools/recording-align/tabText.ts): a transcription read off a page becomes the
// document studio would have made, and a misread bar is refused with its line number.
import { describe, expect, it } from 'vitest';
import { buildTabText } from '../../tools/recording-align/tabText.ts';
import { linearizePasses } from '../../src/model/passes.ts';
import { checkStorage } from '../../src/importers/storageCheckCore.ts';

const HEAD = 'title: Test\nkey: 1\ntime: 4/4\ntempo: 96\n';
const bars = (body: string) => buildTabText(HEAD + body);

describe('tab text', () => {
  it('writes string, fret and the pitch the place sounds, with ties and harmonics', () => {
    const { document } = bars(`bar 1
  v1: q:r 8:2/12h 8:1/12h~ h:1/12h~
  v2: h:6/0 h:5/3
bar 2
  v1: w:1/12h
  v2: w:6/3
`);
    const [v1, v2] = document.parts[0].measures[0].sequences;
    const notes = v1.content.flatMap(e => 'notes' in e ? e.notes ?? [] : []);
    expect(notes.map(n => [n.pitch.step, n.pitch.octave, n._x?.mnxLab?.string, n._x?.mnxLab?.fret])).toEqual([
      ['B', 4, 2, 12], ['E', 5, 1, 12], ['E', 5, 1, 12]]);
    expect(notes[0]._x?.mnxLab?.tab?.technique?.harmonic).toEqual({ type: 'natural' });
    // Each tie lands on the next note on its string, the last one across the bar line.
    const whole = document.parts[0].measures[1].sequences[0].content[0] as { notes: { id: string }[] };
    expect(notes[1].ties).toEqual([{ target: notes[2].id }]);
    expect(notes[2].ties).toEqual([{ target: whole.notes[0].id }]);
    expect(v2.content.map(e => (e as { notes: { pitch: { step: string; octave: number } }[] }).notes[0].pitch)).toEqual([
      { step: 'E', octave: 2 }, { step: 'C', octave: 3 }]);
    expect(checkStorage(document).check.verdict).not.toBe('differs');
  });

  it('reads a sharp in the tuning and a section name, and still drops a comment', () => {
    // pdf drafts Open D as "D2 A2 D3 F#3 A3 D4", and a comment follows it on the same line.
    const { document } = buildTabText('title: Test\ntuning: D2 A2 D3 F#3 A3 D4   # check\n' + `# a whole-line comment
bar 1 section="F# minor" # the bridge
  v1: w:3/0
`);
    expect(document.parts[0]._x?.mnxLab?.strings?.find(s => s.string === 3)?.pitch).toEqual({ step: 'F', octave: 3, alter: 1 });
    expect(JSON.stringify(document.global)).toContain('F# minor');
  });

  it('pitches a natural harmonic at its node, so 7 sounds the twelfth and stores unchanged', () => {
    const { document } = buildTabText('title: Test\ntuning: D2 A2 D3 G3 B3 E4\n' + `bar 1
  v1: q:3/7h q:4/7h q:3/5h q:4/5h
  v2: w:6/0
`);
    const notes = document.parts[0].measures[0].sequences[0].content.flatMap(e => 'notes' in e ? e.notes ?? [] : []);
    expect(notes.map(n => [n.pitch.step, n.pitch.octave, n._x?.mnxLab?.fret])).toEqual([
      ['D', 5, 7], ['A', 4, 7], ['G', 5, 5], ['D', 5, 5]]);
    expect(checkStorage(document).check.verdict).not.toBe('differs');
    expect(() => bars('bar 1\n  v1: w:3/6h\n')).toThrow(/line 5: .*fret 6 is not a natural harmonic node/);
  });

  it('writes a harp harmonic held at the fret, sounding and touched an octave up, and stores it', () => {
    const { document } = bars(`bar 1
  v1: q:4/7a q:1/9 q:3/9a q:2/7
  v2: w:6/0
`);
    const notes = document.parts[0].measures[0].sequences[0].content.flatMap(e => 'notes' in e ? e.notes ?? [] : []);
    expect(notes.map(n => [n.pitch.step, n.pitch.alter ?? 0, n.pitch.octave, n._x?.mnxLab?.fret])).toEqual([
      ['A', 0, 4, 7], ['C', 1, 5, 9], ['E', 0, 5, 9], ['F', 1, 4, 7]]);
    expect(notes[0]._x?.mnxLab?.tab?.technique?.harmonic).toEqual({ type: 'artificial', touchingPitch: { step: 'A', octave: 4 } });
    expect(notes[1]._x?.mnxLab?.tab).toBeUndefined();
    expect(checkStorage(document).check.verdict).not.toBe('differs');
  });

  it('copies a bar with fresh ids and plays segno, D.S. al Coda and a repeat as written', () => {
    const one = '  v1: w:3/0\n';
    const { document } = bars(`bar 1\n${one}bar 2 segno\n${one}bar 3 |:\n${one}bar 4 :| tocoda\n${one}bar 5 = 4 ds-al-coda\nbar 6 coda\n${one}`);
    const ids = document.parts[0].measures.map(m => (m.sequences[0].content[0] as { notes: { id: string }[] }).notes[0].id);
    expect(new Set(ids).size).toBe(6);
    expect(linearizePasses(document).entries.map(e => e.measureIndex + 1)).toEqual([1, 2, 3, 4, 3, 4, 5, 2, 3, 4, 3, 4, 6]);
  });

  it('marks consecutive volta bars as one ending', () => {
    const one = '  v1: w:3/0\n';
    const { document } = bars(`bar 1 |:\n${one}bar 2 volta=1\n${one}bar 3 volta=1 :|\n${one}bar 4 volta=2\n${one}`);
    expect(document.global.measures.map(m => m.ending)).toEqual([undefined, { numbers: [1], duration: 2 }, undefined, { numbers: [2], duration: 1 }]);
  });

  it('writes triplets and grace notes as containers, and the slurs to the next note on the string', () => {
    const { document } = bars(`bar 1
  v1: 8:5/3 t3(16:2/1+3/0p 16:3/2p 16:3/0) g:4/0p q:4/2s q.:4/4 8:r
`);
    const content = document.parts[0].measures[0].sequences[0].content as unknown as Record<string, any>[];
    expect(content.map(item => item.type ?? 'event')).toEqual(['event', 'tuplet', 'grace', 'event', 'event', 'event']);
    expect([content[1].inner, content[1].outer]).toEqual([{ duration: { base: '16th' }, multiple: 3 }, { duration: { base: '16th' }, multiple: 2 }]);
    const [first, second, third] = content[1].content;
    const open = first.notes.find((n: any) => n._x.mnxLab.string === 3);
    expect(open._x.mnxLab.tab.technique.hammerPull).toEqual({ target: second.notes[0].id });
    expect(second.notes[0]._x.mnxLab.tab.technique.hammerPull).toEqual({ target: third.notes[0].id });
    expect(content[2].content[0].notes[0]._x.mnxLab.tab.technique.hammerPull).toEqual({ target: content[3].notes[0].id });
    expect(content[3].notes[0]._x.mnxLab.tab.technique.slide).toEqual({ type: 'legato', target: content[4].notes[0].id });
    expect(checkStorage(document).check.verdict).not.toBe('differs');
  });

  it('refuses a misread bar, naming its line', () => {
    expect(() => bars('bar 1\n  v1: t3(8:3/0 8:3/1) h. :3/0\n')).toThrow(/not three undotted events/);
    expect(() => bars('bar 1\n  v1: t3(q:3/0 q:3/1 q:3/2 h:3/0\n')).toThrow(/not closed/);
    expect(() => bars('bar 1\n  v1: w:3/0 g:3/1\n')).toThrow(/grace note with nothing after it/);
    expect(() => bars('bar 1\n  v1: h:3/0p h:3/0\n')).toThrow(/lands on the fret it left/);
    expect(() => bars('bar 1\n  v1: h:3/0s h:2/0\n')).toThrow(/slide on string 3 has no later note/);
    expect(() => bars('bar 1\n  v1: q:3/0 q:3/0 q:3/0\n')).toThrow(/line 5: bar 1 v1 holds 3 beats of 4/);
    expect(() => bars('bar 1\n  v1: h:3/0~ h:2/1\n')).toThrow(/line 5: .*tie on string 3 has no later note/);
    expect(() => bars('bar 1\n  v1: h:3/0~ h:3/2\n')).toThrow(/lands on a different pitch/);
    expect(() => bars('bar 2\n  v1: w:3/0\n')).toThrow(/bar 2 follows bar 0/);
    expect(() => bars('bar 1\n  v1: w:7/0\n')).toThrow(/string 7 is not one of the tuning's 6/);
  });

  it('warns when a chord ties some notes and an untied one sounds again next', () => {
    const half = bars('bar 1\n  v1: h:2/7+3/7~ h:2/7+3/7\n');
    expect(half.warnings).toEqual([expect.stringMatching(/bar 1 v1: 2\/7 is not tied .* 2\/7~/)]);
    expect(bars('bar 1\n  v1: h:2/7~+3/7~ h:2/7+3/7\n').warnings).toEqual([]);
    // Re-struck on purpose after something else on the string: no warning.
    expect(bars('bar 1\n  v1: q:2/7+3/7~ q:2/5+3/7 h:2/7\n').warnings).toEqual([]);
  });
});
