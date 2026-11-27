// Tab read off a PDF's drawing (tools/recording-align/pdfTab.ts): its staves, barlines and
// fret words, snapped to strings and bars — on a drawn page small enough to read here.
import { describe, expect, it } from 'vitest';
import { bboxPages, cleanTitle, compareFrets, draftBars, draftTabText, pageTempo, staffTuning, svgLines } from '../../tools/recording-align/pdfTab.ts';
import { buildTabText } from '../../tools/recording-align/tabText.ts';

// One system: a five-line notation staff, then a six-line tab staff at y 100–150 from x 50 to 450,
// drawn at 10× and scaled down as pdftocairo writes it; barlines at 250 (and a double at 446/450).
const S = 'transform="matrix(0.1, 0, 0, 0.1, 0, 0)"';
const line = (x1: number, y1: number, x2: number, y2: number) => `<path fill="none" d="M ${x1 * 10} ${y1 * 10} L ${x2 * 10} ${y2 * 10} " ${S}/>`;
const svg = [
  ...[40, 48, 56, 64, 72].map(y => line(50, y, 450, y)),
  ...[100, 110, 120, 130, 140, 150].map(y => line(50, y, 450, y)),
  line(250, 100, 250, 150), line(446, 100, 446, 150), line(450, 100, 450, 150),
  '<path d="M 1 2 C 3 4 5 6 7 8 Z"/>',
].join('\n');
const word = (text: string, x: number, y: number) => `<word xMin="${x - 2}" yMin="${y - 4}" xMax="${x + 2}" yMax="${y + 4}">${text}</word>`;
const bbox = `<doc><page width="595" height="842">
${word('E', 62, 100)}${word('B', 62, 110)}${word('G', 62, 120)}${word('D', 62, 130)}${word('A', 62, 140)}${word('D', 62, 150)}
${word('10', 40, 30)}${word('D', 120, 30)}
${word('7', 100, 110)}${word('7', 100.5, 120)}${word('0', 101, 150)}${word('5', 180, 110)}
${word('X', 300, 110)}${word('X', 300, 120)}${word('12', 380, 100)}
</page></doc>`;

describe('tab from a PDF', () => {
  const pages = [{ lines: svgLines(svg), words: bboxPages(bbox)[0] }];

  it('snaps each fret word to its string and bar, a column to one chord', () => {
    expect(draftBars(pages).map(b => b.columns.map(c => c.notes.join('+')))).toEqual([
      ['2/7+3/7+6/0', '2/5'], ['2/x+3/x', '1/12']]);
    expect(staffTuning(pages)).toBe('D2 A2 D3 G3 B3 E4');
    expect(draftTabText(draftBars(pages), { title: 'T' })).toContain('bar 2\n  # 0.26 2/x+3/x · 0.66 1/12\n  v1: ?');
  });

  it('names the bars where a transcription strikes what the page does not print', () => {
    const { document } = buildTabText(`title: T\nbar 1\n  v1: h:2/7+3/7+6/0 h:2/5\nbar 2\n  v1: h:2/0x+3/0x h:1/12\n`);
    expect(compareFrets(draftBars(pages), document as never)).toEqual([]);
    const { document: misread } = buildTabText(`title: T\nbar 1\n  v1: h:2/7+3/7+6/0 h:2/5\nbar 2\n  v1: h:2/0x+3/0x h:1/10\n`);
    expect(compareFrets(draftBars(pages), misread as never)).toEqual([{ bar: 2, transcriptionOnly: ['1/10'], pdfOnly: ['1/12'] }]);
  });

  // A page as a notation program exports it: a start repeat after the clef, repeat dots and a
  // harmonic's box as glyphs, grace notes set small, words pdftotext ran together (You've Got
  // a Friend in Me, Tim Van Roy's PDF), a boxed section label, a bar number and a tempo.
  const box = (text: string, x0: number, y0: number, x1: number, y1: number) => `<word xMin="${x0}" yMin="${y0}" xMax="${x1}" yMax="${y1}">${text}</word>`;
  const exported = [
    ...[40, 48, 56, 64, 72].map(y => line(50, y, 450, y)),
    ...[100, 110, 120, 130, 140, 150].map(y => line(50, y, 450, y)),
    line(118, 100, 118, 150), line(121, 100, 121, 150), line(250, 100, 250, 150), line(446, 100, 446, 150), line(450, 100, 450, 150),
  ].join('\n');
  const words = `<doc><page width="595" height="842">
${box('=', 60, 5, 64, 13)}${box('96', 65, 5, 73, 13)}${box('Intro', 52, 18, 70, 28)}${box('5', 50, 30, 54, 38)}${box('Am', 252, 30, 262, 38)}
${word('E', 62, 100)}${word('B', 62, 110)}${word('G', 62, 120)}${word('D', 62, 130)}${word('A', 62, 140)}${word('D', 62, 150)}
${box('™', 123, 108, 126, 145)}${box('X0', 140, 136, 154, 144)}${box('30', 170, 126, 180, 134)}${box('ø', 199, 104, 205, 116)}${word('12', 202, 110)}
${box('2', 298.5, 117.5, 301.5, 122.5)}${word('3', 310, 120)}${word('7', 380, 100)}${box('™', 440, 108, 443, 145)}
</page></doc>`;
  const page = [{ lines: svgLines(exported), words: bboxPages(words)[0] }];

  it('reads what an exported page marks beyond the frets', () => {
    const bars = draftBars(page);
    expect(bars.map(b => [b.markers, b.printed, b.columns.map(c => (c.grace ? 'g:' : '') + c.notes.join('+'))])).toEqual([
      [['|:', 'section="Intro"'], 5, ['5/x', '5/0', '4/3', '4/0', '2/12h']],
      [[':|'], undefined, ['g:3/2', '3/3', '1/7']],
    ]);
    expect(pageTempo(page)).toBe(96);
    expect(cleanTitle("You've Got a Friend in Me (Toy Story) - Full Score")).toBe("You've Got a Friend in Me (Toy Story)");
    expect(draftTabText(bars, { tempo: pageTempo(page) })).toContain('tempo: 96');
    expect(draftTabText(bars)).toContain('bar 1 |: section="Intro"        # the page numbers this bar 5\n');
  });

  it('checks a harmonic or a grace note against the page by its string and fret', () => {
    const { document } = buildTabText('title: T\nbar 1\n  v1: q:5/0x q:5/0 8:4/3p 8:4/0 q:2/12h\nbar 2\n  v1: g:3/2s h:3/3 h:1/7\n');
    expect(compareFrets(draftBars(page), document as never)).toEqual([]);
  });
});
