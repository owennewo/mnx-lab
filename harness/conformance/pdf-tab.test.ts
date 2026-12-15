// Tab read off a PDF's drawing (tools/recording-align/pdfTab.ts): its staves, barlines and
// fret words, snapped to strings and bars — on a drawn page small enough to read here.
import { describe, expect, it } from 'vitest';
import { bboxPages, cleanTitle, compareFrets, draftBars, draftTabText, pageTempo, staffTuning, svgLines, visibleWords } from '../../tools/recording-align/pdfTab.ts';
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

  /**
   * While My Guitar Gently Weeps (2026-12-15): its exporter drew a digit, painted a white mask
   * over it, then drew the digit the page shows in the same place, and pdftotext reported both,
   * so every top-string 5 of the first two systems came out beside a 0 that is not there. The
   * drawing order says what a reader sees.
   */
  it('reads only the digits left visible where the page paints one over another', () => {
    const glyph = (id: string, x: number, y: number) => `<use xlink:href="#${id}" x="${x}" y="${y}"/>`;
    const mask = (x0: number, y0: number, x1: number, y1: number) =>
      `<path fill-rule="nonzero" fill="rgb(100%, 100%, 100%)" fill-opacity="1" d="M ${x0} ${y1} L ${x1} ${y1} L ${x1} ${y0} L ${x0} ${y0} Z"/>`;
    const svg = [
      glyph('g0', 100, 104), glyph('g5', 120, 104),           // a lone 0 and a lone 5 teach the glyphs
      mask(199, 97, 205, 105), glyph('g0', 140, 104),          // a mask over nothing hides nothing
      mask(139, 97, 145, 105), glyph('g5', 140, 104),          // a 0 painted over, then a 5: the page shows 5
      glyph('g0', 160, 104), mask(159, 97, 165, 105), glyph('g5', 160, 104), // one word "05" stacked
    ].join('\n');
    const words = bboxPages(`<doc><page>${box('0', 100, 98, 104, 104)}${box('5', 120, 98, 124, 104)}
${box('5', 140, 98, 144, 104)}${box('0', 140, 98, 144, 104)}${box('05', 160, 98, 164, 104)}${box('Intro', 10, 10, 30, 20)}</page></doc>`)[0];
    expect(visibleWords(words, svg).map(w => `${w.text}@${w.xMin}`)).toEqual(['0@100', '5@120', '5@140', '5@160', 'Intro@10']);
    // A page with no masks is read as it always was.
    expect(visibleWords(words, svg.replace(/<path[^>]*>/g, ''))).toEqual(words);
  });

  it('does not count a printed tie landing as a note the transcription lacks', () => {
    // Bar 2's 2/5 is the landing of bar 1's tie, and this page prints it again.
    const tied = [{ lines: svgLines(svg), words: bboxPages(bbox.replace("${word('X', 300, 110)}", '')
      .replace(/<word[^>]*>X<\/word>/g, '').replace(/<word[^>]*>12<\/word>/, `<word xMin="298" yMin="106" xMax="302" yMax="114">5</word>`))[0] }];
    const { document } = buildTabText('title: T\nbar 1\n  v1: h:2/7+3/7+6/0 h:2/5~\nbar 2\n  v1: w:2/5\n');
    expect(draftBars(tied).map(b => b.columns.map(c => c.notes.join('+')))).toEqual([['2/7+3/7+6/0', '2/5'], ['2/5']]);
    expect(compareFrets(draftBars(tied), document as never)).toEqual([]);
  });
});
