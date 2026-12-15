// A tab PDF's frets, read off its drawing rather than by eye: each page's lines (from
// `pdftocairo -svg`) give the tab staves and the barlines, and each fret number is a
// word with a box (`pdftotext -bbox`). A number is snapped to the string line it sits
// on and the bar it falls in, and numbers at one x are one column — so a draft tab text
// comes out with every bar's frets in order and only the rhythm and the voices left to
// read from the page. Works on PDFs whose tab numbers are text (notation programs'
// exports); a scan has none, and is refused. `align.ts pdf` runs it; the README says how.
//
//   bar 11                       a draft bar: its columns, each at its place in the bar
//     # 0.04 5/0 · 0.13 5/0 · 0.21 2/5+5/0 · …
//     v1: ?                      (0 = the barline, 1 = the next) — durations to fill in
//
// An X (a dead note) is kept as `x`; a number set smaller is a grace note (`g:`); one under a
// harmonic's box glyph (ø) is a harmonic (`h`); repeat dots in the tab staff and a boxed
// section label over a bar become that bar's markers; the tempo and the printed bar numbers
// are read where the page prints them. Brackets round a number are drawn, not text, so a
// bracketed note reads as a plain one; and the first bar's places count from the staff's
// left edge, clef and time signature included.

export interface PdfLine { x1: number; y1: number; x2: number; y2: number }
export interface PdfWord { text: string; xMin: number; yMin: number; xMax: number; yMax: number }
export interface PdfPage { lines: PdfLine[]; words: PdfWord[] }

/** The straight strokes of a `pdftocairo -svg` page, transformed into page points. */
export function svgLines(svg: string): PdfLine[] {
  const lines: PdfLine[] = [];
  for (const [path] of svg.matchAll(/<path\b[^>]*>/g)) {
    const m = /\bd="M ([-\d.]+) ([-\d.]+) L ([-\d.]+) ([-\d.]+) ?"/.exec(path);
    if (!m) continue;
    const matrix = /\btransform="matrix\(([^)]*)\)"/.exec(path)?.[1];
    const [a, b, c, d, e, f] = matrix ? matrix.split(/[ ,]+/).map(Number) : [1, 0, 0, 1, 0, 0];
    const at = (x: number, y: number) => [a * x + c * y + e, b * x + d * y + f];
    const [x1, y1] = at(Number(m[1]), Number(m[2]));
    const [x2, y2] = at(Number(m[3]), Number(m[4]));
    lines.push({ x1: Math.min(x1, x2), y1: Math.min(y1, y2), x2: Math.max(x1, x2), y2: Math.max(y1, y2) });
  }
  return lines;
}

/** One page's words from `pdftotext -bbox` (every page, in order). */
export function bboxPages(xhtml: string): PdfWord[][] {
  const unescape = (s: string) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&');
  return xhtml.split(/<page\b/).slice(1).map(page => [...page.matchAll(/<word xMin="([\d.]+)" yMin="([\d.]+)" xMax="([\d.]+)" yMax="([\d.]+)">([^<]*)<\/word>/g)]
    .map(m => ({ xMin: Number(m[1]), yMin: Number(m[2]), xMax: Number(m[3]), yMax: Number(m[4]), text: unescape(m[5]) })));
}

/**
 * The words a reader can see. Some exporters draw a digit and then paint over it: a white mask,
 * then the digit the page shows, at the same place (While My Guitar Gently Weeps, page 1: a "0"
 * under every top-string 5 of the first two systems, and a "5" under a "10"). pdftotext reports
 * both. Here the drawing decides: a glyph is hidden when a white fill drawn after it covers it,
 * and a fret-like word keeps only its visible glyphs (none: it goes). Which glyph is which digit
 * is learned where one word stands alone at a place; a word whose glyphs are not found stays.
 */
export function visibleWords(words: PdfWord[], svg: string): PdfWord[] {
  const glyphs: { id: string; x: number; y: number; hidden: boolean }[] = [];
  const masks: { x0: number; y0: number; x1: number; y1: number; at: number }[] = [];
  for (const [tag] of svg.matchAll(/<(?:use|path)\b[^>]*>/g)) {
    if (tag.startsWith('<use')) {
      const id = /xlink:href="#([^"]+)"/.exec(tag)?.[1], x = /\bx="([-\d.]+)"/.exec(tag)?.[1], y = /\by="([-\d.]+)"/.exec(tag)?.[1];
      if (id && x && y) glyphs.push({ id, x: Number(x), y: Number(y), hidden: false });
    } else if (/fill="rgb\(100%, 100%, 100%\)"/.test(tag) && !/transform=/.test(tag)) {
      const nums = (/\bd="([^"]*)"/.exec(tag)?.[1] ?? '').match(/-?[\d.]+/g)?.map(Number) ?? [];
      if (nums.length < 4) continue;
      const xs = nums.filter((_, i) => i % 2 === 0), ys = nums.filter((_, i) => i % 2 === 1);
      masks.push({ x0: Math.min(...xs), y0: Math.min(...ys), x1: Math.max(...xs), y1: Math.max(...ys), at: glyphs.length });
    }
  }
  // A mask hides the glyphs drawn before it that it covers (a point inside the digit).
  for (const m of masks) for (let i = 0; i < m.at; i++) {
    const g = glyphs[i];
    if (g.x + 1 > m.x0 && g.x + 1 < m.x1 && g.y - 1.5 > m.y0 && g.y - 1.5 < m.y1) g.hidden = true;
  }
  if (!masks.length) return words;
  const at = (x: number, y: number) => glyphs.filter(g => Math.abs(g.x - x) < 0.3 && Math.abs(g.y - y) < 1.5);
  // Glyph id → character, from places that hold one word of one character and one glyph.
  const char = new Map<string, string>();
  for (const w of words) {
    if (w.text.length !== 1) continue;
    const here = at(w.xMin, w.yMax);
    const sharing = words.filter(o => o !== w && Math.abs(o.xMin - w.xMin) < 0.3 && Math.abs(o.yMax - w.yMax) < 0.3);
    if (here.length === 1 && !sharing.length) char.set(here[0].id, w.text);
  }
  // A word becomes the glyphs left visible inside its box, in order: a hidden digit stacked
  // under a shown one can even come out as one word ("05" where the page shows 5).
  return words.flatMap(w => {
    if (!/^[\dxX]+$/.test(w.text)) return [w];
    const step = (w.xMax - w.xMin) / w.text.length;
    const places = [...w.text].map((_, i) => w.xMin + i * step);
    const inside = glyphs.filter(g => places.some(x => Math.abs(g.x - x) < 0.3) && Math.abs(g.y - w.yMax) < 1.5 && w.text.includes(char.get(g.id) ?? '\u0000'));
    if (!inside.length) return [w];
    const text = inside.filter(g => !g.hidden).sort((a, b) => a.x - b.x).map(g => char.get(g.id)!).join('');
    return text ? [{ ...w, text }] : [];
  });
}

export interface TabStaff { top: number; spacing: number; strings: number; left: number; right: number; bars: [number, number][] }

/** Horizontal lines grouped into staves of equal spacing; those of `strings` lines are tab. */
export function tabStaves(lines: PdfLine[], strings = 6): TabStaff[] {
  const horizontal = lines.filter(l => l.y2 - l.y1 < 0.5 && l.x2 - l.x1 > 100).sort((p, q) => p.y1 - q.y1);
  const rows: PdfLine[] = [];
  for (const l of horizontal) {
    const last = rows.at(-1);
    if (last && Math.abs(last.y1 - l.y1) < 0.5 && l.x1 < last.x2 && last.x1 < l.x2) { last.x1 = Math.min(last.x1, l.x1); last.x2 = Math.max(last.x2, l.x2); }
    else rows.push({ ...l });
  }
  const staves: PdfLine[][] = [];
  for (const row of rows) {
    const staff = staves.at(-1);
    const gap = staff && row.y1 - staff.at(-1)!.y1;
    const spacing = staff && staff.length > 1 ? staff[1].y1 - staff[0].y1 : undefined;
    const fits = staff && gap! < 20 && Math.abs(row.x1 - staff[0].x1) < 2 && (spacing === undefined || Math.abs(gap! - spacing) < 0.6);
    if (fits) staff!.push(row); else staves.push([row]);
  }
  const vertical = lines.filter(l => l.x2 - l.x1 < 1.5 && l.y2 - l.y1 > 5);
  return staves.filter(s => s.length === strings).map(s => {
    const top = s[0].y1, bottom = s.at(-1)!.y1, left = s[0].x1, right = s[0].x2;
    // Barlines: strokes spanning the staff, inside it; a double or repeat bar is one.
    const xs = vertical.filter(v => v.y1 <= top + 1 && v.y2 >= bottom - 1 && v.x1 > left + 2 && v.x1 < right - 2)
      .map(v => (v.x1 + v.x2) / 2).sort((p, q) => p - q)
      .filter((x, i, all) => i === 0 || x - all[i - 1] > 8);
    const edges = [left, ...xs, right];
    const bars = edges.slice(1).map((x, i): [number, number] => [edges[i], x]).filter(([a, b]) => b - a > 15);
    return { top, spacing: (bottom - top) / (strings - 1), strings, left, right, bars };
  });
}

const FRET = /^(\d{1,2}|[xX])$/;
const median = (xs: number[]) => { const s = [...xs].sort((a, b) => a - b); return s.length ? s[s.length >> 1] : 0; };

/**
 * The page's fret-like words, two read as one pulled apart: pdftotext joins glyphs set close
 * together, so a dead note beside a fret comes out "X0" and two frets "30". A real two-digit
 * fret is set tight (no more than two digits' width and a hair); a pair is set wider, and
 * nothing above 24 is a fret. Each part gets its share of the word's box.
 */
export function fretWords(words: PdfWord[]): PdfWord[] {
  const single = words.filter(w => /^\d$/.test(w.text));
  const digit = median(single.map(w => w.xMax - w.xMin)) || 4;
  return words.flatMap(w => {
    const merged = w.text.length > 1 && /^[\dxX]+$/.test(w.text) && (/[xX]/.test(w.text) || w.text.length > 2 || Number(w.text) > 24 || w.xMax - w.xMin > 2 * digit + 1);
    if (!merged) return [w];
    const step = (w.xMax - w.xMin) / w.text.length;
    return [...w.text].map((text, i) => ({ ...w, text, xMin: w.xMin + i * step, xMax: w.xMin + (i + 1) * step }));
  });
}

export interface DraftColumn { at: number; notes: string[]; grace?: boolean }
/** `markers` are tab-text bar markers the page shows (`|:`, `:|`, `section="Intro"`);
 *  `printed` is the bar number the page prints over the bar, where it prints one. */
export interface DraftBar { page: number; columns: DraftColumn[]; markers: string[]; printed?: number }

const overlap = (a0: number, a1: number, b0: number, b1: number) => Math.max(0, Math.min(a1, b1) - Math.max(a0, b0));
const CHORD = /^[A-G](#|b)?(m|maj|min|dim|aug|sus|add|alt|\d|\/|\+|-|#|b)*$/;

/** Each tab staff's bars, in reading order, with their fret columns and the marks over them. */
export function draftBars(pages: PdfPage[], strings = 6): DraftBar[] {
  const bars: DraftBar[] = [];
  pages.forEach((page, p) => {
    const words = fretWords(page.words);
    const size = median(words.filter(w => /^\d$/.test(w.text)).map(w => w.yMax - w.yMin));
    const notation = tabStaves(page.lines, 5);
    for (const staff of tabStaves(page.lines, strings)) {
      const bottom = staff.top + (staff.strings - 1) * staff.spacing;
      // The five-line staff over this one carries the bar number and the section's label.
      const above = notation.filter(n => n.top < staff.top).at(-1);
      // A boxed harmonic's box is a glyph (ø) over the number, so it is a word too.
      const boxes = words.filter(w => w.text.includes('ø'));
      const frets = words.flatMap(w => {
        const m = FRET.exec(w.text);
        if (!m) return [];
        const cy = (w.yMin + w.yMax) / 2, cx = (w.xMin + w.xMax) / 2;
        const string = Math.round((cy - staff.top) / staff.spacing) + 1;
        if (string < 1 || string > staff.strings || Math.abs(cy - (staff.top + (string - 1) * staff.spacing)) > staff.spacing * 0.45) return [];
        const fret = /[xX]/.test(m[1]) ? 'x' : m[1];
        // Grace notes are set smaller than the rest.
        const grace = size > 0 && w.yMax - w.yMin < size * 0.85;
        const harmonic = boxes.some(b => Math.abs((b.xMin + b.xMax) / 2 - cx) < 5 && overlap(b.yMin, b.yMax, w.yMin, w.yMax) > 0);
        return [{ cx, string, fret, grace, harmonic }];
      });
      // Repeat dots: dot glyphs in the tab staff itself (tab has no dotted notes) beside a barline.
      const edges = [...new Set(staff.bars.flat())];
      const dots = words.filter(w => w.text.includes('™') && overlap(w.yMin, w.yMax, staff.top, bottom) > (bottom - staff.top) / 2);
      const startsAt = new Set(edges.filter(x => dots.some(d => d.xMin > x - 1 && d.xMin - x < 10)));
      const endsAt = new Set(edges.filter(x => dots.some(d => d.xMax < x + 1 && x - d.xMax < 10)));
      const widths = staff.bars.map(([a, b]) => b - a).sort((a, b) => a - b);
      let first = true;
      for (const [k, [start, end]] of staff.bars.entries()) {
        const inside = frets.filter(f => f.cx > start && f.cx < end).sort((a, b) => a.cx - b.cx);
        // A start repeat after the clef leaves the clef's width as a 'bar' before it.
        if (k === 0 && !inside.length && (end - start < widths[widths.length >> 1] / 2 || startsAt.has(end))) continue;
        const columns: { cx: number; grace: boolean; notes: typeof frets }[] = [];
        for (const f of inside) {
          const column = columns.at(-1);
          if (column && column.grace === f.grace && f.cx - column.cx < staff.spacing * 0.6 && !column.notes.some(n => n.string === f.string)) column.notes.push(f);
          else columns.push({ cx: f.cx, grace: f.grace, notes: [f] });
        }
        const markers: string[] = [];
        if (startsAt.has(start)) markers.push('|:');
        if (endsAt.has(end)) markers.push(':|');
        let printed: number | undefined;
        if (above) {
          const over = page.words.filter(w => w.yMax <= above.top + 1 && w.yMin > above.top - 60);
          if (first) {
            const number = over.find(w => /^\d+$/.test(w.text) && Math.abs(w.xMin - staff.left) < 4);
            if (number) printed = Number(number.text);
          }
          // A label over the bar's start: a word in letters (then any on its line), not a chord symbol.
          const near = (x: number, from: number) => x > from - 4 && x < from + 30;
          const head = over.filter(w => /^[A-Z][A-Za-z']*$/.test(w.text) && (near(w.xMin, start) || (first && near(w.xMin, staff.left))))
            .sort((a, b) => a.xMin - b.xMin)[0];
          const line = head ? over.filter(w => Math.abs(w.yMin - head.yMin) < 2 && w.xMin >= head.xMin && w.xMin < head.xMax + 40).sort((a, b) => a.xMin - b.xMin) : [];
          const text = line.map(w => w.text).join(' ').trim();
          if (text.length >= 3 && /[a-z]/.test(text) && !CHORD.test(text.split(' ')[0])) markers.push(`section="${text}"`);
        }
        first = false;
        bars.push({ page: p + 1, markers, ...(printed !== undefined ? { printed } : {}), columns: columns.map(c => ({
          at: (c.cx - start) / (end - start),
          ...(c.grace ? { grace: true } : {}),
          notes: c.notes.sort((a, b) => a.string - b.string).map(n => `${n.string}/${n.fret}${n.harmonic ? 'h' : ''}`),
        })) });
      }
    }
  });
  return bars;
}

/** The tempo the first page marks (a note, "=", a number), if it marks one. */
export function pageTempo(pages: PdfPage[]): number | undefined {
  const words = pages[0]?.words ?? [];
  for (const eq of words.filter(w => w.text === '=')) {
    const n = words.find(w => /^\d{2,3}$/.test(w.text) && w.xMin > eq.xMax - 1 && w.xMin - eq.xMax < 12 && overlap(w.yMin, w.yMax, eq.yMin, eq.yMax) > 0);
    if (n) return Number(n.text);
  }
  return undefined;
}

/** A PDF's title without the "- Full Score" its exporter appends. */
export const cleanTitle = (title: string | undefined) => title?.replace(/\s*-\s*(full\s+)?score$/i, '').trim() || undefined;

const STANDARD = [40, 45, 50, 55, 59, 64];
const NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const CLASS: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };

/** The tuning a tab staff's string letters name (high string first on the page), low→high,
 *  each in the octave nearest standard guitar tuning's — or undefined without six letters. */
export function staffTuning(pages: PdfPage[]): string | undefined {
  for (const page of pages) {
    const staff = tabStaves(page.lines)[0];
    if (!staff) continue;
    const letters = page.words.filter(w => /^[A-G][#b]?$/.test(w.text) && w.xMax < staff.left + 40 && w.xMin > staff.left - 20)
      .map(w => ({ cy: (w.yMin + w.yMax) / 2, text: w.text }))
      .filter(w => w.cy > staff.top - staff.spacing / 2 && w.cy < staff.top + (staff.strings - 0.5) * staff.spacing)
      .sort((a, b) => a.cy - b.cy);
    if (letters.length !== 6) return undefined;
    return letters.reverse().map(({ text }, i) => {
      const pc = (CLASS[text[0]] + (text[1] === '#' ? 1 : text[1] === 'b' ? -1 : 0) + 12) % 12;
      const midi = [-1, 0, 1].map(o => STANDARD[i] - ((STANDARD[i] - pc) % 12 + 12) % 12 + 12 * o)
        .reduce((best, m) => Math.abs(m - STANDARD[i]) < Math.abs(best - STANDARD[i]) ? m : best);
      return `${NAMES[midi % 12]}${Math.floor(midi / 12) - 1}`;
    }).join(' ');
  }
  return undefined;
}

/** The draft tab text: a header to correct, then every bar's columns over a voice to fill in.
 *  A grace column reads `g:…`, a harmonic `…h`, as tab text writes them; a bar the page
 *  numbers otherwise than the draft says so (a pickup, or a bar the draft misread). */
export function draftTabText(bars: DraftBar[], header: { title?: string; tuning?: string; tempo?: number } = {}): string {
  const out = [`title: ${header.title ?? '?'}`, `tuning: ${header.tuning ?? 'standard'}        # check: low→high, as the staff's letters say`, 'key: 0                # check: the key signature, in fifths', 'time: 4/4', `tempo: ${header.tempo ?? '?'}`, ''];
  bars.forEach((bar, i) => {
    if (i === 0 || bars[i - 1].page !== bar.page) out.push(`# page ${bar.page}`);
    const printed = bar.printed !== undefined && bar.printed !== i + 1 ? `        # the page numbers this bar ${bar.printed}` : '';
    out.push(`bar ${i + 1}${(bar.markers ?? []).map(m => ' ' + m).join('')}${printed}`);
    out.push(`  # ${bar.columns.map(c => `${c.at.toFixed(2)} ${c.grace ? 'g:' : ''}${c.notes.join('+')}`).join(' · ') || '(no frets)'}`);
    out.push('  v1: ?');
  });
  return out.join('\n') + '\n';
}

interface NoteLike { id?: string; ties?: { target?: string }[]; _x?: { mnxLab?: { string?: number; fret?: number; tab?: { technique?: { dead?: boolean } } } } }
interface ItemLike { content?: ItemLike[]; notes?: NoteLike[] }

/**
 * A built transcription against the PDF's frets, bar by bar: the notes each bar strikes
 * (a tie's landing is not struck; tab usually leaves it unwritten, and where the page
 * prints it anyway the printed copy is not counted) against the numbers the page prints there. A note the transcription has and the page lacks — or the reverse —
 * is a misreading or a deliberate departure; either way it is named.
 */
export function compareFrets(bars: DraftBar[], document: { parts: { measures: { sequences: { content: ItemLike[] }[] }[] }[] }):
    { bar: number; transcriptionOnly: string[]; pdfOnly: string[] }[] {
  const landings = new Set<string>();
  const struck = document.parts[0].measures.map(m => {
    const notes: NoteLike[] = [];
    const walk = (items: ItemLike[]) => items.forEach(item => { if (item.content) walk(item.content); notes.push(...item.notes ?? []); });
    m.sequences.forEach(s => walk(s.content));
    notes.forEach(n => n.ties?.forEach(t => t.target && landings.add(t.target)));
    return notes;
  });
  const found: { bar: number; transcriptionOnly: string[]; pdfOnly: string[] }[] = [];
  for (let i = 0; i < Math.max(struck.length, bars.length); i++) {
    const mine = (struck[i] ?? []).filter(n => !n.id || !landings.has(n.id)).map(n => {
      const x = n._x?.mnxLab;
      return `${x?.string}/${x?.tab?.technique?.dead ? 'x' : x?.fret}`;
    });
    const page = bars[i]?.columns.flatMap(c => c.notes.map(n => n.replace(/h$/, ''))) ?? [];
    const pdfOnly = [...page];
    // Some pages print a tie's landing again (While My Guitar Gently Weeps): not a strike the
    // transcription lacks. One printed copy of each landing is set aside before comparing.
    for (const n of struck[i] ?? []) {
      if (!n.id || !landings.has(n.id)) continue;
      const x = n._x?.mnxLab, k = pdfOnly.indexOf(`${x?.string}/${x?.fret}`);
      if (k >= 0) pdfOnly.splice(k, 1);
    }
    const transcriptionOnly = mine.filter(note => { const k = pdfOnly.indexOf(note); if (k < 0) return true; pdfOnly.splice(k, 1); return false; });
    if (transcriptionOnly.length || pdfOnly.length) found.push({ bar: i + 1, transcriptionOnly, pdfOnly });
  }
  return found;
}
