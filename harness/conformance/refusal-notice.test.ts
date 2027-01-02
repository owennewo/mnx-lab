// A refusal has to say something — roadmap/rejected/studio-editor-touch.md's
// sibling finding, met on the owner's own piece on 2026-09-20.
//
// A piece held open in a second tab is read-only, and read-only still allows
// NAVIGATION: the cursor moved to exactly where it was clicked, and then a
// typed fret vanished with no explanation anywhere but a chip beside the title.
// The mount made that worse than it had to be — it returned before the session
// saw the intent, so the refusal never reached the host's `onRefused` at all.
//
// The rule and its words live together in `edit/` precisely so this test can
// pin both. The one silence is deliberate and is the interesting half.
import { describe, it, expect } from 'vitest';
import { refusalNotice } from '../../src/edit/clipboardFeedback.ts';
import type { EditorIntent } from '../../src/edit/intents.ts';
import type { MnxStructure } from '../../src/model/mnx.ts';
import { EditorSession } from '../../src/edit/session.ts';
import { EDIT_LAYER, resolveIntent } from '../../src/edit/keymap.ts';

const FRET: EditorIntent = { type: 'enterFret', fret: 2 };
const NEXT: EditorIntent = { type: 'nextPosition' };
const POINTER: EditorIntent = {
  type: 'goToPointer',
  measureIndex: 2, partIndex: 0, staffIndex: 1,
  line: 3, projection: 'tab', fraction: 0.5
};

describe('refusalNotice', () => {
  it('says how to unlock a score somebody is playing from, and nothing of a move', () => {
    expect(refusalNotice(FRET, 'playing-along')?.message).toMatch(/stop recording/);
    expect(refusalNotice({ type: 'nextPosition' }, 'playing-along')).toBeNull();
  });
  it('explains a read-only piece, and says how to fix it', () => {
    const notice = refusalNotice(FRET, 'read-only');
    expect(notice).not.toBeNull();
    expect(notice!.ok).toBe(false);
    expect(notice!.message).toMatch(/another tab/i);
    expect(notice!.message).toMatch(/read only/i);
  });

  it('explains an older version, and names both ways out', () => {
    const notice = refusalNotice(FRET, 'suspended');
    expect(notice!.message).toMatch(/older version/i);
    expect(notice!.message).toMatch(/current/i);
  });

  it('says why a note cannot go inside another note or rest', () => {
    const notice = refusalNotice(FRET, 'inside-event');
    expect(notice!.ok).toBe(false);
    expect(notice!.message).toMatch(/inside another note or rest/i);
    expect(notice!.message).toMatch(/where one begins/i);
  });

  it('speaks for an edit the session itself declined', () => {
    expect(refusalNotice(FRET, 'unavailable')).not.toBeNull();
  });

  // The deliberate silence: walking out of the score is an edge, not a
  // refusal, and a notice on every press of the last bar would be noise.
  it('stays quiet when navigation simply ran out of score', () => {
    expect(refusalNotice(NEXT, 'unavailable')).toBeNull();
    expect(refusalNotice(POINTER, 'unavailable')).toBeNull();
  });

  // ...but a navigation intent refused because the piece cannot be touched at
  // all is still worth saying, since the reader asked for something the
  // document could have given.
  it('still explains navigation blocked by the document being elsewhere', () => {
    expect(refusalNotice(NEXT, 'suspended')).not.toBeNull();
  });
});

// The owner, 2026-11-08: two events selected, T pressed, and the only answer
// was "That can't be done here" — nothing said T ties ONE note. A refusal now
// says what the key does and what it needs, against what is selected; and a
// tuplet that does not fit says what the selection adds up to.
describe('a refusal says why', () => {
  const TIE: EditorIntent = { type: 'toggleTie' };
  const TRIPLET: EditorIntent = { type: 'wrapInContainer', spec: { type: 'tuplet', inner: { multiple: 3 }, outer: { multiple: 2 } } };

  it('names the key, what it does, the rung it works at, and what is selected', () => {
    const message = refusalNotice(TIE, 'unavailable', { level: 'event', members: 2 })!.message;
    expect(message).toMatch(/^T — tie to the same pitch in the next event/);
    expect(message).toMatch(/it works on a note/);
    expect(message).toMatch(/2 events are selected/);
  });

  it('at a rung where the key does work, says there was nothing to act on', () => {
    expect(refusalNotice(TIE, 'unavailable', { level: 'note', members: 1 })!.message).toMatch(/^T — tie .*: nothing here it can do that to\.$/);
  });

  it('a tuplet that does not fit says what the selection adds up to', () => {
    const message = refusalNotice(TRIPLET, 'wrap-misfit', { level: 'event', members: 3, selectedBeats: '1 3/4 beats' })!.message;
    expect(message).toMatch(/^3:2 needs notes that split into 3 equal note values/);
    expect(message).toMatch(/adds up to 1 3\/4 beats/);
  });

  it('without a context, or for an intent no key carries, it still speaks', () => {
    expect(refusalNotice(TIE, 'unavailable')!.message).toBe('That can’t be done here.');
    expect(refusalNotice({ type: 'setEventDuration', base: 'quarter' }, 'unavailable', { level: 'note', members: 1 })!.message)
      .toBe('That can’t be done here.');
  });
});

describe('Shift+T and the session’s misfit', () => {
  const run = (bases: ('quarter' | 'eighth')[]): MnxStructure => ({
    mnx: { version: 1 },
    global: { measures: [{ time: { count: 4, unit: 4 } }] },
    parts: [{ id: 'p', measures: [{ sequences: [{ content: bases.map(base => ({ duration: { base }, notes: [{ pitch: { step: 'A', octave: 3 } }] })) }] }] }]
  } as MnxStructure);
  const TRIPLET = resolveIntent({ code: 'KeyT', shift: true }, [EDIT_LAYER])!;

  it('Shift+T is a 3:2 over the selected run', () => {
    expect(TRIPLET).toEqual({ type: 'toggleTriplet' });
    const session = new EditorSession(run(['quarter', 'quarter', 'quarter', 'quarter', 'eighth']));
    session.handleIntent({ type: 'goToLevel', level: 'event' });
    for (let i = 0; i < 3; i++) session.handleIntent({ type: 'nextPosition' });
    session.handleIntent({ type: 'extendSelection', direction: 'next' });
    expect(session.handleIntent(TRIPLET)).toBe(true);
    expect(session.doc.parts![0]!.measures![0]!.sequences![0]!.content[3]).toMatchObject({ type: 'tuplet', inner: { duration: { base: 'eighth' } } });
  });

  // The owner, 2026-11-08: a triplet selected, Shift+T, and it said "nothing
  // here it can do that to" — T toggles the tie, so Shift+T toggles the triplet.
  it('inside a triplet, Shift+T takes it away — from one of its notes, or the whole group', () => {
    const doc = (): MnxStructure => ({
      mnx: { version: 1 },
      global: { measures: [{ time: { count: 4, unit: 4 } }] },
      parts: [{ id: 'p', measures: [{ sequences: [{ content: [
        { duration: { base: 'quarter' }, notes: [{ pitch: { step: 'A', octave: 3 } }] },
        { type: 'tuplet', inner: { duration: { base: 'eighth' }, multiple: 3 }, outer: { duration: { base: 'eighth' }, multiple: 2 },
          content: [0, 1, 2].map(() => ({ duration: { base: 'eighth' }, notes: [{ pitch: { step: 'C', octave: 4 } }] })) },
        { duration: { base: 'half' }, notes: [{ pitch: { step: 'A', octave: 3 } }] }
      ] }] }] }]
    } as MnxStructure);
    const content = (s: EditorSession) => s.doc.parts![0]!.measures![0]!.sequences![0]!.content;
    // One note of it — its LAST — at the note rung. The selection stays on
    // that note (the owner, 2026-11-08: "after adding or removing a tuplet the
    // selection remains unchanged"), now a plain eighth at beat 3.
    const one = new EditorSession(doc());
    for (let i = 0; i < 3; i++) one.handleIntent({ type: 'nextPosition' });
    expect(one.cursor.onset).toEqual({ num: 5, den: 12 }); // the triplet's last note
    expect(one.handleIntent(TRIPLET)).toBe(true);
    expect(content(one).some(item => (item as { type?: string }).type === 'tuplet')).toBe(false);
    expect(content(one)).toHaveLength(5);
    expect(one.selectionLevel).toBe('note');
    expect(one.cursor.onset).toEqual({ num: 1, den: 2 });
    expect(one.selectedNoteKeys).toEqual(['@m0.v0.e3.n0']);

    // The whole group, at the event rung: removed and made again with the
    // same three events selected throughout — the toggle undoes itself.
    const all = new EditorSession(doc());
    const before = JSON.stringify(all.doc);
    all.handleIntent({ type: 'goToLevel', level: 'event' });
    all.handleIntent({ type: 'nextPosition' });
    all.handleIntent({ type: 'extendSelection', direction: 'next' });
    all.handleIntent({ type: 'extendSelection', direction: 'next' });
    const selected = (x: EditorSession) => x.resolvedSelection.members.map(m => 'eventIndex' in m ? `${m.eventIndex}${m.containerIndex === undefined ? '' : '.' + m.containerIndex}` : '?');
    expect(selected(all)).toEqual(['1.0', '1.1', '1.2']);
    expect(all.handleIntent(TRIPLET)).toBe(true);
    expect(content(all)).toHaveLength(5);
    expect(all.selectionLevel).toBe('event');
    expect(selected(all)).toEqual(['1', '2', '3']);
    expect(all.handleIntent(TRIPLET)).toBe(true);
    expect(all.doc).toEqual(JSON.parse(before)); // the same tuplet (its keys may be written in another order)
    expect(selected(all)).toEqual(['1.0', '1.1', '1.2']);
  });

  // The owner, 2026-11-08: "after adding or removing a tuplet the selection
  // remains unchanged" — and so do undo and redo of either.
  describe('the selection stays on the same music', () => {
    type Item = Record<string, unknown>;
    const note = (step: string, base = 'eighth'): Item => ({ duration: { base }, notes: [{ pitch: { step, octave: 4 } }] });
    const rest = (): Item => ({ duration: { base: 'eighth' }, rest: {} });
    const chord = (): Item => ({ duration: { base: 'eighth' }, notes: ['C', 'E', 'G'].map(step => ({ pitch: { step, octave: 4 } })) });
    const bar = (...head: Item[]) => [...head, note('F'), note('G'), note('A'), note('B', 'quarter')];
    const score = (...voices: Item[][]) => ({
      mnx: { version: 1 },
      global: { measures: [{ time: { count: 4, unit: 4 }, repeatStart: {}, repeatEnd: {} }] },
      parts: [{ id: 'p', measures: [{ sequences: voices.map(content => ({ content })) }] }]
    } as unknown as MnxStructure);
    const EVENT = { type: 'goToLevel', level: 'event' } as const;
    const NEXT = { type: 'nextPosition' } as const;
    const extend = (direction: 'next' | 'previous') => ({ type: 'extendSelection', direction } as const);
    const press = (noteKey: string, ordinal = 0) => ({
      type: 'goToPointer', measureIndex: 0, partIndex: 0, staffIndex: 1, line: 0,
      projection: 'notation', fraction: 0, ordinal, noteKey
    } as const);
    const held = (s: EditorSession) => ({
      level: s.selectionLevel,
      visit: s.performedOrdinal,
      members: s.resolvedSelection.members.map(m => m.kind === 'note' || m.kind === 'event'
        ? [m.voiceIndex, m.eventIndex, m.containerIndex ?? '-', m.kind === 'note' ? m.noteIndex : '-'].join('.') : m.kind)
    });

    it.each([
      ['a range selected backwards', score(bar(note('C'), note('D'), note('E'))),
        [EVENT, NEXT, NEXT, extend('previous'), extend('previous')], ['0.0.0.-', '0.0.1.-', '0.0.2.-']],
      ['a run with a rest in it', score(bar(rest(), note('D'), note('E'))),
        [EVENT, extend('next'), extend('next')], ['0.0.0.-', '0.0.1.-', '0.0.2.-']],
      ['a run a grace note leads into', score(bar(note('C'), { type: 'grace', content: [note('B', '16th')] }, note('D'), note('E'))),
        [EVENT, NEXT, NEXT, extend('next'), extend('next')], ['0.2.0.-', '0.2.1.-', '0.2.2.-']],
      ['the top note of a chord', score(bar(chord(), chord(), chord())), [press('@m0.v0.e1.n2')], ['0.1.0.2']],
      ['a note of the second voice', score(bar(note('C'), note('D')), bar(note('C'), note('D'))), [press('@m0.v1.e1.n0')], ['1.1.0.0']],
      ['a note on the second time through', score(bar(note('C'), note('D'), note('E'))), [press('@m0.v0.e1.n0', 1)], ['0.1.0.0']]
    ] as [string, MnxStructure, Parameters<EditorSession['handleIntent']>[0][], string[]][])('%s', (_name, doc, moves, inside) => {
      const s = new EditorSession(doc);
      for (const move of moves) s.handleIntent(move);
      const plain = held(s);
      const active = s.cursor;
      const made = { ...plain, members: inside };
      expect(s.handleIntent(TRIPLET)).toBe(true);
      expect(held(s)).toEqual(made);
      expect(s.handleIntent(TRIPLET)).toBe(true);
      expect(held(s)).toEqual(plain);
      expect(s.cursor).toEqual(active); // the same edge of a range is still the one that moves
      for (const [type, want] of [['undo', made], ['undo', plain], ['redo', made], ['redo', plain]] as const) {
        expect(s.handleIntent({ type })).toBe(true);
        expect(held(s)).toEqual(want);
      }
    });
  });

  it('a run that does not split refuses as wrap-misfit, measured in beats', () => {
    const session = new EditorSession(run(['quarter', 'quarter', 'eighth', 'eighth']));
    session.handleIntent({ type: 'goToLevel', level: 'event' });
    session.handleIntent({ type: 'nextPosition' });
    session.handleIntent({ type: 'extendSelection', direction: 'next' });
    session.handleIntent({ type: 'extendSelection', direction: 'next' });
    expect(session.handleIntent(TRIPLET)).toBe(false);
    expect(session.lastRefusal).toBe('wrap-misfit');
    expect(session.lastRefusalBeats).toBe('2 beats');
    // The next intent forgets it.
    session.handleIntent({ type: 'prevPosition' });
    expect(session.lastRefusal).toBeNull();
    expect(session.lastRefusalBeats).toBeNull();
  });
});
