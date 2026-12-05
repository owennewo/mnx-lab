// The selection ladder (roadmap/complete/core-selection-ladder.md), phase 1:
// relax/tighten walk the containment chain with the presence rule, the
// footprint paints exactly the rung's notes, bare arrows move by the rung's
// unit, and a mutation re-anchors the selection at the note.
import { describe, it, expect } from 'vitest';
import { EditorSession } from '../../src/edit/session.ts';
import {
  containerCoincidence,
  pointSelection,
  resolveSelection,
  type SelectionState
} from '../../src/edit/selection.ts';
import type {
  MnxNote,
  MnxPartMeasure,
  MnxPitch,
  MnxStructure
} from '../../src/model/mnx.ts';
import { STANDARD_GUITAR_STRINGS } from '../../src/model/mnx.ts';

const note = (
  id: string,
  step: MnxPitch['step'],
  octave: number,
  string: number
): MnxNote => ({ id, pitch: { step, octave }, _x: { mnxLab: { string } } });

/**
 * Three bars of a tab part:
 *  m0 — voice 0: a two-note quarter chord (n1, n2) then a quarter (n3), the
 *       bar unfilled past 1/2 (entry ghost); voice 1: a half note (n4).
 *  m1 — a whole rest (an event, but no note — the note rung is absent).
 *  m2 — empty (no sequences — voice/event/note rungs all absent).
 */
function makeDoc(withSections = false): MnxStructure {
  const measures: MnxPartMeasure[] = [
    {
      sequences: [
        {
          content: [
            { duration: { base: 'quarter' }, notes: [note('n1', 'E', 4, 1), note('n2', 'B', 3, 2)] },
            { duration: { base: 'quarter' }, notes: [note('n3', 'G', 4, 1)] }
          ]
        },
        { content: [{ duration: { base: 'half' }, notes: [note('n4', 'G', 3, 3)] }] }
      ]
    },
    { sequences: [{ content: [{ duration: { base: 'whole' }, rest: {} }] }] },
    { sequences: [] }
  ];
  return {
    mnx: { version: 1 },
    global: {
      measures: [
        withSections ? { section: { label: 'Intro' } } : {},
        {},
        withSections ? { section: { label: 'Verse' } } : {}
      ]
    },
    parts: [
      {
        id: 'p1',
        measures,
        _x: { mnxLab: { strings: [...STANDARD_GUITAR_STRINGS] } }
      }
    ]
  };
}

function containerDoc(): MnxStructure {
  return {
    mnx: { version: 1 },
    global: { measures: [{}] },
    parts: [
      {
        measures: [
          {
            sequences: [
              {
                content: [
                  {
                    type: 'tuplet',
                    inner: { multiple: 3, duration: { base: 'eighth' } },
                    outer: { multiple: 2, duration: { base: 'eighth' } },
                    content: [
                      {
                        duration: { base: 'eighth' },
                        notes: [note('inside-1', 'C', 5, 1)]
                      },
                      {
                        duration: { base: 'eighth' },
                        notes: [note('inside-2', 'D', 5, 1)]
                      }
                    ]
                  },
                  {
                    duration: { base: 'quarter' },
                    notes: [note('outside', 'E', 5, 1)]
                  }
                ]
              }
            ]
          }
        ],
        _x: { mnxLab: { strings: [...STANDARD_GUITAR_STRINGS] } }
      }
    ]
  };
}

function ensembleDoc(): MnxStructure {
  return {
    mnx: { version: 1 },
    global: { measures: [{ section: { label: 'All' } }] },
    parts: [
      {
        id: 'lead',
        measures: [
          { sequences: [{ content: [{ duration: { base: 'whole' }, notes: [note('lead', 'E', 4, 1)] }] }] }
        ],
        _x: { mnxLab: { strings: [...STANDARD_GUITAR_STRINGS] } }
      },
      {
        id: 'keys',
        staves: 2,
        measures: [
          {
            sequences: [
              { content: [{ duration: { base: 'whole' }, notes: [note('right', 'C', 5, 1)] }] },
              {
                staff: 2,
                content: [{ duration: { base: 'whole' }, notes: [note('left', 'C', 3, 1)] }]
              }
            ]
          }
        ]
      }
    ]
  };
}

function kitDoc(): MnxStructure {
  return {
    mnx: { version: 1 },
    global: { measures: [{}] },
    parts: [
      {
        kit: { snare: { staffPosition: 0 } },
        measures: [
          {
            sequences: [
              {
                content: [
                  {
                    duration: { base: 'whole' },
                    kitNotes: [{ kitComponent: 'snare' }]
                  }
                ]
              }
            ]
          }
        ]
      }
    ]
  } as unknown as MnxStructure;
}

const relax = { type: 'relaxSelection' } as const;
const tighten = { type: 'tightenSelection' } as const;

describe('selection ladder', () => {
  it('relaxes note → event → voiceMeasure → partMeasure → measure → score, painting each rung', () => {
    const session = new EditorSession(makeDoc());
    expect(session.selectionLevel).toBe('note');
    expect(session.selectedNoteKeys).toEqual(['n1']);

    const walk: [string, string[]][] = [
      ['event', ['n1', 'n2']],
      ['voiceMeasure', ['n1', 'n2', 'n3']],
      ['partMeasure', ['n1', 'n2', 'n3', 'n4']],
      ['measure', ['n1', 'n2', 'n3', 'n4']],
      ['document', ['n1', 'n2', 'n3', 'n4']]
    ];
    for (const [level, keys] of walk) {
      expect(session.handleIntent(relax)).toBe(true);
      expect(session.selectionLevel).toBe(level);
      expect(session.selectedNoteKeys.sort()).toEqual(keys);
    }

    // Past the top the session simply refuses. This used to fall through to
    // the mount's deselect, because Escape was the widen key and had to keep
    // its universal meaning somehow; deselect is Escape's outright now
    // (core-rung-addressing.md), so the top rung is just where widening stops.
    expect(session.handleIntent(relax)).toBe(false);
    expect(session.selectionLevel).toBe('document');
  });

  it('tightens back down the same chain — the cursor is the breadcrumb', () => {
    const session = new EditorSession(makeDoc());
    for (let i = 0; i < 5; i++) session.handleIntent(relax);
    const down = ['measure', 'partMeasure', 'voiceMeasure', 'event', 'note'];
    for (const level of down) {
      expect(session.handleIntent(tighten)).toBe(true);
      expect(session.selectionLevel).toBe(level);
    }
    expect(session.selectedNoteKeys).toEqual(['n1']);
    // At the bottom, tighten refuses — there is no rung below `note`.
    expect(session.handleIntent(tighten)).toBe(false);
  });

  it('jumps straight to a rung by name, and refuses one this score has not got', () => {
    // The absolute address (core-rung-addressing.md 2, Shift+1..8). The
    // presence rule lives in the session, so a rung the document does not
    // present is a REFUSAL — never a walk that parks at whatever it could
    // reach, which is what the mount's old step-until-stuck loop did and what
    // made "Shift+3" a lie in a score with no tuplet.
    const session = new EditorSession(makeDoc());
    expect(session.selectionLevel).toBe('note');

    expect(session.handleIntent({ type: 'goToLevel', level: 'measure' })).toBe(true);
    expect(session.selectionLevel).toBe('measure');
    // Back down in one press, not four.
    expect(session.handleIntent({ type: 'goToLevel', level: 'note' })).toBe(true);
    expect(session.selectionLevel).toBe('note');

  });

  it('lands the same place a walk would, and records ONE intent doing it', () => {
    // A jump must not be a different kind of arrival from a step, or the two
    // ways of reaching a rung would drift. What differs is the TRACE: one
    // gesture, one entry, rather than however many steps the walk took.
    const walked = new EditorSession(makeDoc());
    for (let i = 0; i < 3; i++) walked.handleIntent(relax);
    const jumped = new EditorSession(makeDoc());
    expect(jumped.handleIntent({ type: 'goToLevel', level: 'partMeasure' })).toBe(true);

    expect(jumped.selectionLevel).toBe(walked.selectionLevel);
    expect(jumped.selection).toEqual(walked.selection);
    expect(jumped.selectedNoteKeys.sort()).toEqual(walked.selectedNoteKeys.sort());
    expect(jumped.trace().intents).toHaveLength(1);
    expect(walked.trace().intents).toHaveLength(3);
  });

  it('refuses a jump to the rung already held', () => {
    const session = new EditorSession(makeDoc());
    expect(session.handleIntent({ type: 'goToLevel', level: 'note' })).toBe(false);
  });

  it('reaches the note rung over a rest, and a fret writes into it', () => {
    // The note rung over a rest is a line to write on (the owner,
    // 2026-12-05): Shift+↓ from the rest's event lands there, on the line the
    // cursor carries, and a fret fills the rest in.
    const session = new EditorSession(makeDoc());
    session.handleIntent({ type: 'goToMeasure', measureIndex: 1 });
    expect(session.selectedNoteKeys).toEqual([]); // no note to paint
    expect(session.handleIntent(relax)).toBe(true);
    expect(session.selectionLevel).toBe('event'); // the rest IS an event
    const line = session.cursor.line;
    expect(session.handleIntent(tighten)).toBe(true);
    expect(session.selectionLevel).toBe('note');
    expect(session.cursor.line, 'the line the cursor carried').toBe(line);
    expect(session.handleIntent(tighten), 'the bottom of the ladder').toBe(false);
    session.handleIntent(relax);
    expect(session.handleIntent({ type: 'goToLevel', level: 'note' }), 'Shift+1 reaches it too').toBe(true);
    expect(session.handleIntent({ type: 'enterFret', fret: 2 })).toBe(true);
    expect(session.selectionLevel).toBe('note');
    expect(session.selectedNoteKeys).toHaveLength(1);
  });

  it('skips note, event AND voiceMeasure in an empty measure', () => {
    const session = new EditorSession(makeDoc());
    session.handleIntent({ type: 'goToMeasure', measureIndex: 2 });
    expect(session.handleIntent(relax)).toBe(true);
    expect(session.selectionLevel).toBe('partMeasure');
  });

  it('tops out at document — a section is a label, not a rung (core-selection-range-grain.md)', () => {
    for (const withSections of [false, true]) {
      const session = new EditorSession(makeDoc(withSections));
      for (let i = 0; i < 5; i++) session.handleIntent(relax);
      expect(session.selectionLevel).toBe('document');
    }
  });

  it('steps from an event inside a container straight to the voice bar — no container rung', () => {
    const session = new EditorSession(containerDoc());
    expect(session.selectedNoteKeys).toEqual(['inside-1']);
    session.handleIntent(relax);
    expect(session.selectionLevel).toBe('event');
    expect(session.selectedNoteKeys).toEqual(['inside-1']);
    session.handleIntent(relax);
    expect(session.selectionLevel).toBe('voiceMeasure');
    expect(session.selectedNoteKeys).toEqual(['inside-1', 'inside-2', 'outside']);
  });

  it('reports the coincidence: an event range covering a whole tuplet IS the tuplet', () => {
    const session = new EditorSession(containerDoc());
    session.handleIntent(relax); // event, on inside-1
    expect(session.handleIntent({ type: 'extendSelection', direction: 'next' })).toBe(true);
    expect(session.selectedNoteKeys).toEqual(['inside-1', 'inside-2']);
    const exact = containerCoincidence(session.doc, session.resolvedSelection.members);
    expect(exact.exact).toBe(true);
    expect(exact.partial).toBe(false);
    expect(exact.whole).toMatchObject([
      { containerType: 'tuplet', sequenceIndex: 0, eventIndex: 0 }
    ]);

    // One child only: partial — the honest hint, never a silent offer.
    const point = new EditorSession(containerDoc());
    point.handleIntent(relax);
    const partial = containerCoincidence(point.doc, point.resolvedSelection.members);
    expect(partial.exact).toBe(false);
    expect(partial.partial).toBe(true);
    expect(partial.whole).toEqual([]);

    // The whole tuplet plus the event after it: covered, but not exact.
    session.handleIntent({ type: 'extendSelection', direction: 'next' });
    const wider = containerCoincidence(session.doc, session.resolvedSelection.members);
    expect(wider.exact).toBe(false);
    expect(wider.whole).toHaveLength(1);
  });

  it('keeps the note rung when one note of a chord goes, and when the last one does', () => {
    // Bar 0 opens on a two-note chord with the cursor on the top string.
    // Delete took the note (right) and then relaxed to the event rung
    // (wrong): the chord's SURVIVOR lit up, so removing one note answered
    // with the whole event — and the next Delete would have meant the whole
    // event too. The cursor never moved, and the line it is left on is an
    // ordinary empty line, which navigation sits on at the note rung all day.
    const session = new EditorSession(makeDoc());
    expect(session.selectedNoteKeys).toEqual(['n1']);
    expect(session.handleIntent({ type: 'delete' })).toBe(true);
    expect(session.selectionLevel).toBe('note');
    expect(session.cursor.line).toBe(1);
    expect(session.selectedNoteKeys, 'a gap in the chord, not the chord').toEqual([]);

    // Standing in the gap, a fret keystroke fills it straight back in.
    expect(session.handleIntent({ type: 'enterFret', fret: 5 })).toBe(true);
    expect(session.selectionLevel).toBe('note');
    expect(session.selectedNoteKeys).toHaveLength(1);

    // Empty the event and the rung stays too (the owner, 2026-12-05: delete
    // the note on one string, add one on another). The event is a rest now,
    // and a fret keystroke on a different string writes straight into it.
    expect(session.handleIntent({ type: 'delete' })).toBe(true);
    session.handleIntent({ type: 'lineDown' });
    expect(session.selectedNoteKeys).toEqual(['n2']);
    expect(session.handleIntent({ type: 'delete' })).toBe(true);
    expect(session.selectionLevel).toBe('note');
    expect(session.doc.parts[0].measures![0].sequences[0].content[0])
      .toMatchObject({ rest: {} });
    session.handleIntent({ type: 'lineUp' });
    expect(session.handleIntent({ type: 'enterFret', fret: 3 })).toBe(true);
    expect(session.selectionLevel).toBe('note');
    const refilled = session.doc.parts[0].measures![0].sequences[0].content[0] as { rest?: object; notes?: unknown[] };
    expect(refilled.rest).toBeUndefined();
    expect(refilled.notes).toHaveLength(1);
  });

  it('clears an event to an equal-duration rest and unlinks its ink', () => {
    const doc = makeDoc();
    const measure = doc.parts[0].measures![0];
    const first = measure.sequences[0].content[0] as {
      id?: string; lyrics?: object; markings?: object; slurs?: object[]
    };
    const second = measure.sequences[0].content[1] as { id?: string; slurs?: object[] };
    first.id = 'e1';
    first.lyrics = { lines: { '1': { text: 'word' } } };
    first.markings = { staccato: {} };
    second.id = 'e2';
    second.slurs = [{ target: 'e1', startNote: 'n3', endNote: 'n1' }];
    measure.beams = [{ events: ['e1', 'e2'] }];

    const session = new EditorSession(doc);
    session.handleIntent(relax); // event
    expect(session.handleIntent({ type: 'delete' })).toBe(true);
    const cleared = session.doc.parts[0].measures![0].sequences[0].content[0] as {
      duration: object; notes?: unknown[]; rest?: object; lyrics?: object; markings?: object
    };
    expect(cleared.duration).toEqual({ base: 'quarter' });
    expect(cleared).toMatchObject({ rest: {} });
    expect(cleared.notes).toBeUndefined();
    expect(cleared.lyrics).toBeUndefined();
    expect(cleared.markings).toBeUndefined();
    expect(session.doc.parts[0].measures![0].beams).toBeUndefined();
    expect((session.doc.parts[0].measures![0].sequences[0].content[1] as { slurs?: unknown[] }).slurs)
      .toBeUndefined();
    expect(session.selectionLevel).toBe('event');
  });

  it('a coinciding event range deletes the container itself, not child by child', () => {
    const session = new EditorSession(containerDoc());
    session.handleIntent(relax); // event
    session.handleIntent({ type: 'extendSelection', direction: 'next' }); // both children

    // Press 1 — the children's ink goes, the container and its time stay.
    expect(session.handleIntent({ type: 'delete' })).toBe(true);
    expect(session.lastDelete).toEqual({
      kind: 'cleared', level: 'event', notes: 2, thenRemoves: true
    });
    const tuplet = session.doc.parts[0].measures![0].sequences[0].content[0] as {
      type?: string; content: { notes?: unknown[]; duration: object }[];
    };
    expect(tuplet.type).toBe('tuplet');
    expect(tuplet.content.map(child => child.notes)).toEqual([undefined, undefined]);

    // Press 2 — the WHOLE container goes as one removal (the coincidence
    // rule): no empty wrapper is left beyond the ladder's reach.
    expect(session.handleIntent({ type: 'delete' })).toBe(true);
    expect(session.lastDelete).toEqual({ kind: 'removed', level: 'event', members: 1 });
    expect((session.doc.parts[0].measures![0].sequences[0].content[0] as { type?: string }).type)
      .toBeUndefined();
  });

  it('keeps a cleared grace event distinct from its coincident host', () => {
    const doc = containerDoc();
    doc.parts[0].measures![0].sequences[0].content[0] = {
      type: 'grace',
      content: [{ duration: { base: 'eighth' }, notes: [note('grace', 'E', 5, 1)] }]
    };
    const session = new EditorSession(doc);
    session.handleIntent(relax); // grace child event; pins the coincident event identity
    expect(session.handleIntent({ type: 'delete' })).toBe(true);
    expect(session.selectionLevel).toBe('event');
    expect(session.selectedNoteKeys).toEqual([]);
    // The empty grace group is a one-child coincidence: press 2 removes IT,
    // and the selection re-resolves at the event rung onto the coincident
    // host that remains.
    expect(session.handleIntent({ type: 'delete' })).toBe(true);
    expect((session.doc.parts[0].measures![0].sequences[0].content[0] as { type?: string }).type)
      .toBeUndefined();
    expect(session.selectionLevel).toBe('event');
    expect(session.selectedNoteKeys).toEqual(['outside']);
  });

  it('clears a voice bar before removing it, and repairs to the surviving ancestor', () => {
    const voice = new EditorSession(makeDoc());
    while (voice.selectionLevel !== 'voiceMeasure') voice.handleIntent(relax);
    // Bar 0 voice 0 holds a chord and a note: press 1 clears, press 2 removes.
    expect(voice.handleIntent({ type: 'delete' })).toBe(true);
    expect(voice.lastDelete).toEqual({
      kind: 'cleared', level: 'voiceMeasure', notes: 3, thenRemoves: true
    });
    expect(voice.doc.parts[0].measures![0].sequences[0].content).toEqual([
      { duration: { base: 'quarter' }, rest: {} },
      { duration: { base: 'quarter' }, rest: {} }
    ]);
    expect(voice.selectionLevel).toBe('voiceMeasure');
    expect(voice.handleIntent({ type: 'delete' })).toBe(true);
    expect(voice.lastDelete).toMatchObject({ kind: 'removed', level: 'voiceMeasure' });
    expect(voice.doc.parts[0].measures![0].sequences).toHaveLength(1);

    voice.handleIntent({ type: 'goToMeasure', measureIndex: 1 });
    while (voice.selectionLevel !== 'voiceMeasure') voice.handleIntent(relax);
    expect(voice.handleIntent({ type: 'delete' })).toBe(true);
    expect(voice.doc.parts[0].measures![1].sequences).toEqual([]);
    expect(voice.selectionLevel).toBe('partMeasure');

    const staff = new EditorSession(makeDoc());
    staff.handleIntent({ type: 'goToMeasure', measureIndex: 1 });
    while (staff.selectionLevel !== 'partMeasure') staff.handleIntent(relax);
    expect(staff.handleIntent({ type: 'delete' })).toBe(true);
    expect(staff.doc.parts[0].measures![1]).toEqual({ sequences: [] });
    expect(staff.selectionLevel).toBe('partMeasure');
  });

  it('Ctrl+Shift+→ extends to the section boundary; again crosses into the next section', () => {
    const session = new EditorSession(makeDoc(true)); // Intro: m0–m1, Verse: m2
    while (session.selectionLevel !== 'measure') session.handleIntent(relax);
    expect(session.handleIntent({ type: 'extendSelection', direction: 'sectionEnd' })).toBe(true);
    expect(session.cursor.measureIndex).toBe(1); // Intro's last bar
    expect(resolveSelection(session.doc, session.selection, 'notation').members).toEqual([
      { kind: 'measure', measureIndex: 0 },
      { kind: 'measure', measureIndex: 1 }
    ]);
    // Already at the boundary: the press crosses into Verse.
    expect(session.handleIntent({ type: 'extendSelection', direction: 'sectionEnd' })).toBe(true);
    expect(session.cursor.measureIndex).toBe(2);
    expect(resolveSelection(session.doc, session.selection, 'notation').members).toHaveLength(3);
    // The piece's end: nothing further to take.
    expect(session.handleIntent({ type: 'extendSelection', direction: 'sectionEnd' })).toBe(false);
  });

  it('Ctrl+Shift+← mirrors it: the section’s first bar, then the previous section', () => {
    const session = new EditorSession(makeDoc(true));
    session.handleIntent({ type: 'goToMeasure', measureIndex: 2 });
    while (session.selectionLevel !== 'measure') session.handleIntent(relax);
    // m2 is Verse's first bar already, so ← crosses into Intro.
    expect(session.handleIntent({ type: 'extendSelection', direction: 'sectionStart' })).toBe(true);
    expect(session.cursor.measureIndex).toBe(0);
    expect(resolveSelection(session.doc, session.selection, 'notation').members).toHaveLength(3);
  });

  it('with no sections the boundary is the piece’s ends — the gesture degrades to Shift+End', () => {
    const session = new EditorSession(makeDoc(false));
    while (session.selectionLevel !== 'measure') session.handleIntent(relax);
    expect(session.handleIntent({ type: 'extendSelection', direction: 'sectionEnd' })).toBe(true);
    expect(session.cursor.measureIndex).toBe(2);
    expect(session.handleIntent({ type: 'extendSelection', direction: 'sectionEnd' })).toBe(false);
  });

  it('refuses the boundary extension off the bar rungs', () => {
    const session = new EditorSession(makeDoc(true)); // note rung
    expect(session.handleIntent({ type: 'extendSelection', direction: 'sectionEnd' })).toBe(false);
    while (session.selectionLevel !== 'document') session.handleIntent(relax);
    expect(session.handleIntent({ type: 'extendSelection', direction: 'sectionStart' })).toBe(false);
  });

  it('reports a delete that did nothing instead of answering with silence', () => {
    // The bug this rule was written against: a keystroke that produced
    // neither a change nor a sentence.
    const session = new EditorSession(makeDoc());
    while (session.selectionLevel !== 'document') session.handleIntent(relax);
    // Ink, then the emptied part, then the three trailing bars — the skeleton
    // dissolving in reverse symmetry with skeleton-on-demand.
    for (let press = 0; press < 5; press++) {
      expect(session.handleIntent({ type: 'delete' })).toBe(true);
    }
    expect(session.doc.parts ?? []).toEqual([]); // dissolved to `{}`
    expect(session.doc.global?.measures ?? []).toEqual([]);

    // Nothing left to take, so the verb declines — and SAYS it declines.
    expect(session.handleIntent({ type: 'delete' })).toBe(false);
    expect(session.lastDelete).toEqual({ kind: 'refused', level: 'document' });
  });

  it('lands on the last surviving bar, never past the end of the score', () => {
    // The ghost bar is a legal place to STAND, but only when you walked
    // there. Deleting the last bar slid it under a cursor that never moved,
    // and out there no rung has a member — so the selection was kicked to
    // `document`, where the next ↑ escalates to a different score.
    const session = new EditorSession(makeDoc());
    session.handleIntent({ type: 'goToEdge', edge: 'last' });
    while (session.selectionLevel !== 'measure') session.handleIntent(relax);
    expect(session.cursor.measureIndex).toBe(2);

    expect(session.handleIntent({ type: 'delete' })).toBe(true); // bar 2 is empty already
    expect(session.doc.global.measures).toHaveLength(2);
    expect(session.pastEnd, 'parked past the end').toBe(false);
    expect(session.cursor.measureIndex, 'the new last bar').toBe(1);
    expect(session.selectionLevel, 'the rung survives, so Del repeats').toBe('measure');
    expect(resolveSelection(session.doc, session.selection, 'notation').members)
      .toEqual([{ kind: 'measure', measureIndex: 1 }]);
  });

  it('keeps a mid-score deletion on whatever moved into the gap', () => {
    // Nothing to repair here: the bars shift down, so the cursor's index
    // still resolves — and it should land on the bar that took the place.
    const session = new EditorSession(makeDoc());
    session.handleIntent({ type: 'goToMeasure', measureIndex: 1 });
    while (session.selectionLevel !== 'measure') session.handleIntent(relax);
    expect(session.handleIntent({ type: 'delete' })).toBe(true);
    expect(session.doc.global.measures).toHaveLength(2);
    expect(session.cursor.measureIndex).toBe(1);
    expect(session.selectionLevel).toBe('measure');
  });

  it('stops at the bar rung when the last bar goes, so a bar can be made again', () => {
    // `measure` holds no member in a bar-less score, so the ordinary repair
    // would climb to `document` — where ↑/↓ leaves for another SCORE and `I`
    // adds a part. The reader who just deleted their last bar wants a bar.
    const session = new EditorSession(makeDoc());
    while (session.selectionLevel !== 'measure') session.handleIntent(relax);
    for (let press = 0; press < 6 && session.doc.global.measures.length > 0; press++) {
      session.handleIntent({ type: 'delete' });
    }
    expect(session.doc.global.measures).toHaveLength(0);
    expect(session.selectionLevel).toBe('measure');

    // …and the way back is one key, because `I` at this rung is genesis.
    expect(session.handleIntent({ type: 'insertAtRung', side: 'after' })).toBe(true);
    expect(session.doc.global.measures).toHaveLength(1);
    // makeDoc's part declares strings, so the fingerboard is the entry surface.
    expect(session.projection).toBe('tab');
    expect(session.handleIntent({ type: 'enterFret', fret: 3 }), 'entry works again').toBe(true);
  });

  it('opens on the rung a rail-crossing gesture was standing on', () => {
    // The document rung's ↑/↓ is the neighbouring DOCUMENT, and crossing one
    // builds a new session. The mount carries the rung across so the gesture
    // is REPEATABLE — `selectionLevel === 'document'` is the exact condition
    // ScenarioPage tests before escalating again, so a session that opened at
    // `note` made the second press mean "move a notehead" instead.
    const carried = new EditorSession(makeDoc(), '', { level: 'document' });
    expect(carried.selectionLevel).toBe('document');
    expect(carried.handleIntent(relax), 'already at the top').toBe(false);
    expect(carried.handleIntent(tighten)).toBe(true);
    expect(carried.selectionLevel).not.toBe('document');
  });

  it('still opens at the note rung when nothing was carried', () => {
    // Opening a score any other way — a rail click, a deep link, a reload —
    // means "open this", not "keep walking", so the default is untouched.
    expect(new EditorSession(makeDoc()).selectionLevel).toBe('note');
    expect(new EditorSession(makeDoc(), 'lab/x').selectionLevel).toBe('note');
  });

  it('forgets the delete outcome as soon as another intent runs', () => {
    const session = new EditorSession(makeDoc());
    expect(session.handleIntent({ type: 'delete' })).toBe(true);
    expect(session.lastDelete).toMatchObject({ kind: 'cleared', level: 'note' });
    session.handleIntent({ type: 'nextPosition' });
    expect(session.lastDelete).toBeNull();
  });

  it('makes global measure and document footprints cross every part and staff', () => {
    const session = new EditorSession(ensembleDoc());
    while (session.selectionLevel !== 'partMeasure') session.handleIntent(relax);
    expect(session.selectedNoteKeys).toEqual(['lead']);

    session.handleIntent(relax);
    expect(session.selectionLevel).toBe('measure');
    expect(session.selectedNoteKeys.sort()).toEqual(['lead', 'left', 'right']);
    session.handleIntent(relax);
    expect(session.selectionLevel).toBe('document');
    expect(session.selectedNoteKeys.sort()).toEqual(['lead', 'left', 'right']);
  });

  it('makes Delete obey the rung before the ink under the cursor', () => {
    // The bar rung's press 1 clears the WHOLE COLUMN, not the one note the
    // cursor happens to stand on — the bug this rule was written against.
    const session = new EditorSession(makeDoc());
    while (session.selectionLevel !== 'measure') session.handleIntent(relax);
    expect(session.handleIntent({ type: 'delete' })).toBe(true);
    expect(session.lastDelete).toEqual({
      kind: 'cleared', level: 'measure', notes: 4, thenRemoves: true
    });
    expect(session.selectedNoteKeys).toEqual([]);
    expect(session.doc.global.measures).toHaveLength(3);
    expect(session.selectionLevel).toBe('measure');

    // Press 2 — the emptied bar column goes, and the timeline closes up.
    expect(session.handleIntent({ type: 'delete' })).toBe(true);
    expect(session.lastDelete).toEqual({ kind: 'removed', level: 'measure', members: 1 });
    expect(session.doc.global.measures).toHaveLength(2);
  });

  it('reaches container children when the bar rung clears its ink', () => {
    // The walk descends INTO containers: a bar whose only ink is inside a
    // tuplet must still clear on press 1, or the rung would report itself
    // empty and remove a bar that still had notes in it.
    const session = new EditorSession(containerDoc());
    while (session.selectionLevel !== 'measure') session.handleIntent(relax);
    expect(session.selectedNoteKeys.sort()).toEqual(['inside-1', 'inside-2', 'outside']);
    expect(session.handleIntent({ type: 'delete' })).toBe(true);
    expect(session.lastDelete).toEqual({
      kind: 'cleared', level: 'measure', notes: 3, thenRemoves: true
    });
    expect(session.selectedNoteKeys).toEqual([]);
    const content = session.doc.parts[0].measures![0].sequences[0].content as {
      type?: string; content?: { notes?: unknown[] }[]; notes?: unknown[];
    }[];
    expect(content[0].content!.map(child => child.notes)).toEqual([undefined, undefined]);
    expect(content[1].notes).toBeUndefined();
  });

  it('routes note-rung Delete through the kit-note operation for percussion', () => {
    const session = new EditorSession(kitDoc());
    expect(session.selectedNoteKeys).toEqual(['@m0.v0.e0.k0']);
    expect(session.handleIntent({ type: 'delete' })).toBe(true);
    const event = session.doc.parts[0].measures?.[0].sequences?.[0].content[0] as {
      kitNotes?: unknown[];
    };
    expect(event.kitNotes).toBeUndefined();
  });

  it('removes the addressed empty part at score level and clamps the cursor', () => {
    const doc = ensembleDoc();
    doc.parts[1].measures![0].sequences = [];
    const session = new EditorSession(doc);
    expect(session.handleIntent({ type: 'setPart', partIndex: 1 })).toBe(true);
    while (session.selectionLevel !== 'document') session.handleIntent(relax);
    // The document rung's footprint is the whole document, so press 1 clears every
    // part's ink — including the parts that are not the one being removed.
    // Only then is the skeleton free to dissolve.
    expect(session.handleIntent({ type: 'delete' })).toBe(true);
    expect(session.lastDelete).toMatchObject({ kind: 'cleared', level: 'document' });
    expect(session.doc.parts.map(part => part.id)).toEqual(['lead', 'keys']);

    expect(session.handleIntent({ type: 'delete' })).toBe(true);
    expect(session.lastDelete).toMatchObject({ kind: 'removed', level: 'document' });
    expect(session.doc.parts.map(part => part.id)).toEqual(['lead']);
    expect(session.cursor.partIndex).toBeUndefined();
  });

  it('moves by the rung unit: positions at note level, bars at measure level', () => {
    const session = new EditorSession(makeDoc(true));
    session.handleIntent({ type: 'nextPosition' });
    expect(session.cursor.measureIndex).toBe(0);
    expect(session.cursor.onset).toEqual({ num: 1, den: 4 });
    session.handleIntent({ type: 'prevPosition' });

    for (let i = 0; i < 4; i++) session.handleIntent(relax); // → measure
    session.handleIntent({ type: 'nextPosition' });
    expect(session.cursor.measureIndex).toBe(1);
    session.handleIntent({ type: 'prevPosition' });

    session.handleIntent(relax); // → document
    expect(session.handleIntent({ type: 'nextPosition' })).toBe(false);
  });

  it('a mutation re-anchors the selection at the note', () => {
    const session = new EditorSession(makeDoc());
    for (let i = 0; i < 4; i++) session.handleIntent(relax); // → measure
    expect(session.selectionLevel).toBe('measure');
    session.handleIntent({ type: 'enterFret', fret: 5 });
    expect(session.selectionLevel).toBe('note');
    expect(session.selectedNoteKeys).toEqual(['n1']);
  });

  it('the cursor follows a transpose across a staff line (C#→D moves, C→C# does not)', () => {
    const session = new EditorSession(makeDoc());
    session.handleIntent({ type: 'setProjection', projection: 'notation' });
    // The cursor sits on n1 (E4); its notation line is the staff position.
    const before = session.cursor.line;
    expect(session.selectedNoteKeys).toEqual(['n1']);

    // E4 → F4: the letter changes, the notehead moves one staff step, and
    // the cursor must move WITH it — not stay behind on the empty line.
    session.handleIntent({ type: 'transpose', semitones: 1 });
    expect(session.cursor.line).toBe(before + 1);
    expect(session.selectedNoteKeys).toEqual(['n1']);

    // F4 → F#4: same letter, same staff position — the cursor holds still.
    session.handleIntent({ type: 'transpose', semitones: 1 });
    expect(session.cursor.line).toBe(before + 1);
    expect(session.selectedNoteKeys).toEqual(['n1']);
  });

  it('replays through a trace: ladder intents are recorded like any navigation', () => {
    const session = new EditorSession(makeDoc());
    session.handleIntent(relax);
    session.handleIntent(relax);
    expect(session.trace().intents).toEqual([relax, relax]);
    expect(session.trace().expect.selection).toEqual(session.selection);
  });

  it('stores a point selection as two cursor edges and follows ordinary navigation', () => {
    const session = new EditorSession(makeDoc());
    expect(session.selection).toEqual(pointSelection('note', session.cursor));
    session.handleIntent({ type: 'nextPosition' });
    expect(session.selection.anchor).toEqual(session.cursor);
    expect(session.selection.extent).toEqual({ kind: 'cursor', cursor: session.cursor });
  });

  it('resolves forward and reversed note ranges to the same ordered membership', () => {
    const doc = makeDoc();
    const left = { measureIndex: 0, onset: { num: 0, den: 1 }, line: 1 };
    const right = { measureIndex: 0, onset: { num: 1, den: 4 }, line: 1 };
    const forward: SelectionState = {
      level: 'note',
      anchor: left,
      extent: { kind: 'cursor', cursor: right }
    };
    const reversed: SelectionState = {
      level: 'note',
      anchor: right,
      extent: { kind: 'cursor', cursor: left }
    };
    const a = resolveSelection(doc, forward, 'tab');
    const b = resolveSelection(doc, reversed, 'tab');
    expect(a.members).toEqual(b.members);
    expect(a.noteKeys).toEqual(['n1', 'n2', 'n3']);
    expect(b.noteKeys).toEqual(a.noteKeys);
  });

  it('resolves voice closures live across rests, sparse voices and document edits', () => {
    const doc = makeDoc();
    const state: SelectionState = {
      level: 'event',
      anchor: { measureIndex: 0, onset: { num: 0, den: 1 }, line: 1 },
      extent: { kind: 'closure', scope: 'voice' }
    };
    let resolved = resolveSelection(doc, state, 'tab');
    expect(resolved.members).toHaveLength(3); // two pitched events + the whole rest
    expect(resolved.noteKeys).toEqual(['n1', 'n2', 'n3']);

    doc.parts[0].measures![2].sequences = [{
      content: [{ duration: { base: 'whole' }, notes: [note('n5', 'A', 4, 1)] }]
    }];
    resolved = resolveSelection(doc, state, 'tab');
    expect(resolved.members).toHaveLength(4);
    expect(resolved.noteKeys).toEqual(['n1', 'n2', 'n3', 'n5']);

    const sparse: SelectionState = {
      level: 'event',
      anchor: { measureIndex: 0, onset: { num: 0, den: 1 }, line: 3, voiceIndex: 1 },
      extent: { kind: 'closure', scope: 'voice' }
    };
    expect(resolveSelection(doc, sparse, 'tab').noteKeys).toEqual(['n4']);
  });

  it('keeps container children as distinct structural event members', () => {
    const state: SelectionState = {
      level: 'event',
      anchor: { measureIndex: 0, onset: { num: 0, den: 1 }, line: 1 },
      extent: { kind: 'closure', scope: 'voice' }
    };
    const resolved = resolveSelection(containerDoc(), state, 'tab');
    expect(resolved.members).toHaveLength(3);
    expect(resolved.members.map(member => member.kind === 'event' ? member.containerIndex : null))
      .toEqual([0, 1, undefined]);
    expect(resolved.noteKeys).toEqual(['inside-1', 'inside-2', 'outside']);
  });

  it('represents empty multi-staff bar copies structurally while global ink crosses parts', () => {
    const doc = ensembleDoc();
    doc.global!.measures!.push({});
    const partClosure: SelectionState = {
      level: 'partMeasure',
      anchor: {
        measureIndex: 0,
        onset: { num: 0, den: 1 },
        line: 0,
        partIndex: 1
      },
      extent: { kind: 'closure', scope: 'part' }
    };
    const part = resolveSelection(doc, partClosure, 'notation');
    expect(part.members).toHaveLength(2); // two bars — each part-bar member covers BOTH staves
    expect(part.noteKeys.sort()).toEqual(['left', 'right']);

    const timeline: SelectionState = {
      level: 'measure',
      anchor: { measureIndex: 0, onset: { num: 0, den: 1 }, line: 0 },
      extent: { kind: 'closure', scope: 'timeline' }
    };
    const global = resolveSelection(doc, timeline, 'notation');
    expect(global.members).toEqual([
      { kind: 'measure', measureIndex: 0 },
      { kind: 'measure', measureIndex: 1 }
    ]);
    expect(global.noteKeys.sort()).toEqual(['lead', 'left', 'right']);
  });

  it('clamps a removed concrete range endpoint to the last surviving member', () => {
    const doc = makeDoc();
    const state: SelectionState = {
      level: 'note',
      anchor: { measureIndex: 0, onset: { num: 0, den: 1 }, line: 1 },
      extent: {
        kind: 'cursor',
        cursor: { measureIndex: 0, onset: { num: 1, den: 4 }, line: 1 }
      }
    };
    doc.parts[0].measures![0].sequences![0].content[1] = {
      duration: { base: 'quarter' },
      rest: {}
    };
    expect(resolveSelection(doc, state, 'tab').noteKeys).toEqual(['n1', 'n2']);
  });

  it('keeps point membership invariant when the active projection changes', () => {
    const session = new EditorSession(makeDoc());
    const before = session.selectedNoteKeys;
    expect(session.handleIntent({ type: 'setProjection', projection: 'notation' })).toBe(true);
    expect(session.selectedNoteKeys).toEqual(before);
    expect(session.selection.anchor).toEqual(session.cursor);
  });

  it('the first Shift press re-levels to the event, then extends from a fixed anchor through it', () => {
    const doc = makeDoc();
    doc.parts[0].measures![0].sequences![0].content.push({
      duration: { base: 'quarter' },
      notes: [note('n6', 'A', 4, 1)]
    });
    const session = new EditorSession(doc);
    session.handleIntent({ type: 'nextPosition' }); // n3 — the middle position

    // The floor axis (core-selection-floor-axis.md): one notehead becomes
    // its own ONE event — the first press is the re-level, never a range.
    expect(session.handleIntent({ type: 'extendSelection', direction: 'previous' })).toBe(true);
    expect(session.selectionLevel).toBe('event');
    expect(session.selectedNoteKeys).toEqual(['n3']);
    const anchor = session.selection.anchor;

    expect(session.handleIntent({ type: 'extendSelection', direction: 'previous' })).toBe(true);
    expect(session.selection.anchor).toEqual(anchor);
    expect(session.selectedNoteKeys).toEqual(['n1', 'n2', 'n3']);

    expect(session.handleIntent({ type: 'extendSelection', direction: 'next' })).toBe(true);
    expect(session.selection.extent).toEqual({ kind: 'cursor', cursor: anchor });
    expect(session.handleIntent({ type: 'extendSelection', direction: 'next' })).toBe(true);
    expect(session.selection.anchor).toEqual(anchor); // fixed while the active edge crosses it
    expect(session.selection.extent).toEqual({ kind: 'cursor', cursor: session.cursor });
    expect(session.selectedNoteKeys).toEqual(['n3', 'n6']);
  });

  it('Shift+End re-levels a notehead and reaches the voice’s last event, rests retained', () => {
    // The floor axis: End is an explicit extent request, so at the note rung
    // it re-levels AND extends in one press — identical to starting at the
    // event rung, rest included, where the old note range silently stopped
    // before it.
    const notes = new EditorSession(makeDoc());
    expect(notes.handleIntent({ type: 'extendSelection', direction: 'end' })).toBe(true);
    expect(notes.selectionLevel).toBe('event');
    expect(notes.cursor.measureIndex).toBe(1); // the rest is a real event
    expect(notes.resolvedSelection.members).toHaveLength(3);

    const events = new EditorSession(makeDoc());
    events.handleIntent(relax); // event
    expect(events.handleIntent({ type: 'extendSelection', direction: 'end' })).toBe(true);
    expect(events.cursor.measureIndex).toBe(1);
    expect(events.resolvedSelection.members).toHaveLength(3);
  });

  it('closes at the rung scope and remaps that live scope through the ladder', () => {
    const session = new EditorSession(makeDoc());
    expect(session.handleIntent({ type: 'closeSelection' })).toBe(true);
    // The floor axis: a closure is a temporal extent, so the note rung's
    // closure IS the event closure — Ctrl+A on a notehead selects events.
    expect(session.selectionLevel).toBe('event');
    expect(session.selection.extent).toEqual({ kind: 'closure', scope: 'voice' });
    expect(session.selectedNoteKeys).toEqual(['n1', 'n2', 'n3']);
    expect(session.handleIntent({ type: 'extendSelection', direction: 'previous' })).toBe(false);
    expect(session.selection.extent).toEqual({ kind: 'closure', scope: 'voice' });

    session.handleIntent(relax); // voice-measure: still voice scope
    expect(session.selection.extent).toEqual({ kind: 'closure', scope: 'voice' });
    session.handleIntent(relax); // part-measure: fork to part scope
    expect(session.selection.extent).toEqual({ kind: 'closure', scope: 'part' });
    session.handleIntent(relax); // measure: global timeline
    expect(session.selection.extent).toEqual({ kind: 'closure', scope: 'timeline' });
    while (session.selectionLevel !== 'document') session.handleIntent(relax);
    expect(session.selection.extent).toEqual({ kind: 'closure', scope: 'document' });
    expect(session.handleIntent({ type: 'closeSelection' })).toBe(false); // idempotent limit
  });

  it('bare horizontal arrows collapse a range to the requested edge before navigating', () => {
    // Ranges live at the event rung now (the floor axis), so building one
    // takes two presses: re-level, then extend.
    const right = new EditorSession(makeDoc());
    right.handleIntent({ type: 'extendSelection', direction: 'next' });
    right.handleIntent({ type: 'extendSelection', direction: 'next' });
    const rightEdge = right.cursor;
    expect(right.handleIntent({ type: 'prevPosition' })).toBe(true);
    expect(right.cursor.measureIndex).toBe(0);
    expect(right.cursor.onset).toEqual({ num: 0, den: 1 });
    expect(right.selection).toEqual(pointSelection('event', right.cursor));

    const left = new EditorSession(makeDoc());
    left.handleIntent({ type: 'extendSelection', direction: 'next' });
    left.handleIntent({ type: 'extendSelection', direction: 'next' });
    expect(left.handleIntent({ type: 'nextPosition' })).toBe(true);
    expect(left.cursor).toEqual(rightEdge); // collapsed; did not navigate again
    expect(left.handleIntent({ type: 'nextPosition' })).toBe(true);
    expect(left.cursor.onset).toEqual({ num: 1, den: 2 }); // the following press reaches the entry ghost

    const closure = new EditorSession(makeDoc());
    closure.handleIntent({ type: 'closeSelection' });
    const active = closure.cursor;
    expect(closure.handleIntent({ type: 'nextPosition' })).toBe(true);
    expect(closure.cursor).toEqual(active);
    expect(closure.selection).toEqual(pointSelection('event', active));
  });

  it('preserves a concrete range and both endpoints across projection changes', () => {
    const session = new EditorSession(makeDoc());
    session.handleIntent({ type: 'extendSelection', direction: 'next' });
    const keys = session.selectedNoteKeys;
    const before = session.selection;
    expect(session.handleIntent({ type: 'setProjection', projection: 'notation' })).toBe(true);
    expect(session.selectedNoteKeys).toEqual(keys);
    expect(session.selection.anchor.measureIndex).toBe(before.anchor.measureIndex);
    expect(session.selection.extent.kind).toBe('cursor');
    expect(session.selection.extent.kind === 'cursor' && session.selection.extent.cursor)
      .toEqual(session.cursor);
  });

  it('records range and closure gestures as intents and asserts the final state', () => {
    const session = new EditorSession(makeDoc());
    const gestures = [
      { type: 'extendSelection', direction: 'next' },
      { type: 'closeSelection' }
    ] as const;
    gestures.forEach(intent => session.handleIntent(intent));
    expect(session.trace().intents).toEqual(gestures);
    expect(session.trace().expect.selection).toEqual(session.selection);
    expect(session.selection.extent).toEqual({ kind: 'closure', scope: 'voice' });
  });
});
