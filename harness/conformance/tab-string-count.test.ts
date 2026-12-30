import { describe, expect, it } from 'vitest';
import { layoutNotation } from '../../src/engine/layout/notation.ts';
import { layoutTab } from '../../src/engine/layout/tab.ts';
import { TAB_STRING_SPACING_SP } from '../../src/engine/layout/tabStaff.ts';
import type { LayoutResult } from '../../src/engine/primitives.ts';
import type { MnxStructure } from '../../src/model/mnx.ts';
import { computeBoundsSp } from '../../src/engine/render/bounds.ts';
import { initSmufl } from '../helpers/corpusPrimitives.ts';

initSmufl();

type Step = 'C' | 'D' | 'E' | 'F' | 'G' | 'A' | 'B';
const tunings: Record<string, [Step, number][]> = {
  one: [['G', 4]],
  three: [['B', 4], ['G', 4], ['D', 4]],
  ukulele: [['A', 4], ['E', 4], ['C', 4], ['G', 4]],
  bass5: [['G', 2], ['D', 2], ['A', 1], ['E', 1], ['B', 0]],
  guitar: [['E', 4], ['B', 3], ['G', 3], ['D', 3], ['A', 2], ['E', 2]],
  guitar7: [['E', 4], ['B', 3], ['G', 3], ['D', 3], ['A', 2], ['E', 2], ['B', 1]]
};

/** One repeated bar, an open note on the lowest line. */
function doc(name: string): MnxStructure {
  const strings = tunings[name].map(([step, octave], i) => ({ string: i + 1, pitch: { step, octave } }));
  const last = strings.at(-1)!;
  return {
    mnx: { version: 1 },
    global: { measures: [{ time: { count: 4, unit: 4 }, repeatStart: {}, repeatEnd: {} }] },
    parts: [{
      _x: { mnxLab: { strings, tab: { staffKind: 'both' } } },
      measures: [{
        clefs: [{ clef: { sign: 'G', staffPosition: -2 } }],
        sequences: [{ content: [{ duration: { base: 'whole' }, notes: [{ id: 'n1', pitch: last.pitch, _x: { mnxLab: { string: last.string } } }] }] }]
      }]
    }]
  } as unknown as MnxStructure;
}

/** The tab staff's lines, dots and frame, from either view. */
function tabStaff(layout: LayoutResult) {
  const display = layout.staves![0].findIndex(s => s.projection === 'tab');
  const band = layout.displays![0][display];
  const drawn = layout.primitives.filter(p => p.origin?.display === display);
  const lines = drawn.flatMap(p => p.kind === 'line' && p.className === 'staff-line' ? [p.y1] : []);
  const dots = layout.primitives.flatMap(p =>
    p.kind === 'glyph' && /dot/i.test(p.className ?? '') && p.y > band.staffTop - 1 && p.y < band.staffBottom + 1 ? [p.y] : []);
  return { band, lines, dots, drawn, declared: layout.staves![0][display].lines };
}

describe('a tab staff has one line per string', () => {
  for (const [name, strings] of Object.entries(tunings)) {
    for (const [view, layoutOf] of [['tab', layoutTab], ['both', (o: { mnx: MnxStructure; widthSp: number }) => layoutNotation({ ...o, includeTabStaves: true })]] as const) {
      it(`${name}, ${view} view`, () => {
        const { band, lines, dots, drawn, declared } = tabStaff(layoutOf({ mnx: doc(name), widthSp: 80 }));
        expect(lines).toHaveLength(strings.length);
        expect(declared).toBe(strings.length);
        expect(band.staffBottom - band.staffTop).toBeCloseTo((strings.length - 1) * TAB_STRING_SPACING_SP, 9);
        expect(lines[0]).toBeCloseTo(band.staffTop, 9);
        expect(lines.at(-1)).toBeCloseTo(band.staffBottom, 9);

        // The open lowest string prints on the last line.
        const fret = drawn.find(p => p.className?.startsWith('fret-number'))!;
        expect(fret.kind === 'text' && fret.y).toBeCloseTo(band.staffBottom, 9);

        // Repeat dots stay off the strings (the six-line pair is golden-pinned).
        expect(dots).toHaveLength(4);
        if (strings.length !== 6) for (const y of dots) {
          expect(Math.min(...lines.map(line => Math.abs(line - y)))).toBeGreaterThan(TAB_STRING_SPACING_SP * 0.45);
        }

        // The clef fits the staff, and the time signature's digits do not meet.
        if (strings.length >= 3) {
          const clef = computeBoundsSp(drawn.filter(p => p.className === 'tab-clef'))!;
          expect(clef.y).toBeGreaterThanOrEqual(band.staffTop - 0.05);
          expect(clef.y + clef.h).toBeLessThanOrEqual(band.staffBottom + 0.05);
        }
        const digits = drawn.flatMap(p => p.kind === 'glyph' && p.className?.startsWith('time-sig') ? [p.y] : []);
        expect(digits).toHaveLength(2);
        expect(digits[1] - digits[0]).toBeGreaterThanOrEqual(2);
      });
    }
  }
});
