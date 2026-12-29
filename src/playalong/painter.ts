/**
 * Paints one frame of the play-along view on a 2D canvas (docs/play-along.md). It is given
 * everything it draws and keeps nothing between frames.
 */
import type { Beat } from '../follow/contract.ts';
import { barAt } from '../follow/contract.ts';
import { barsIn, clamp, lastFrom, type Layout } from './layout.ts';
import type { CursorMotion } from './motion.ts';
import type { PlayNote, PlayRest, RightFinger } from './timeline.ts';

/** Which hands' fingers to show. */
export interface Hands { readonly left: boolean; readonly right: boolean }
/** Resolved CSS colours, `rgb()` or `rgba()`. */
export interface Palette {
  paper: string; ink: string; soft: string; line: string; beat: string;
  /** Text on a note. */
  on: string;
  gold: string; cursor: string;
  /** The simulated player's true place, in the tracker view. */
  truth: string;
  hand: Record<RightFinger, string>;
}
/** When a note was heard (seconds on the view's clock), or that it was missed. */
export type Marks = ReadonlyMap<string, number | 'missed'>;
export interface Scene {
  cursor: CursorMotion;
  marks: Marks;
  camera: readonly [number, number];
  now: number;
  palette: Palette;
  /** Reduced motion: nothing pulses. */
  calm: boolean;
  /** Where play would start again, when that is not simply where the cursor is. */
  prompt: string | null;
  truth: Beat | null;
  hands: Hands;
}

const FONT = 'Archivo, system-ui, sans-serif';
const fade = (colour: string, alpha: number) => `rgba(${(colour.match(/[\d.]+/g) ?? ['0', '0', '0']).slice(0, 3).join()},${alpha.toFixed(3)})`;
/** SMuFL rests by the longest value that fits, in quarter notes. */
const RESTS: readonly (readonly [number, string])[] = [[4, '\uE4E3'], [2, '\uE4E4'], [1, '\uE4E5'], [0.5, '\uE4E6'], [0.25, '\uE4E7'], [0, '\uE4E8']];

export class Painter {
  private readonly g: CanvasRenderingContext2D;
  private index: { of: readonly PlayNote[]; starts: { from: Beat }[]; reach: number } | null = null;
  constructor(private readonly canvas: HTMLCanvasElement) {
    const g = canvas.getContext('2d');
    if (!g) throw new Error('This browser cannot draw the play-along view.');
    this.g = g;
  }

  paint(layout: Layout, s: Scene) {
    const { g } = this, { width, height, timeline } = layout, scale = this.canvas.width / width, C = s.palette;
    g.setTransform(scale, 0, 0, scale, 0, 0);
    g.globalAlpha = 1;
    g.fillStyle = C.paper;
    g.fillRect(0, 0, width, height);
    g.translate(-s.camera[0], -s.camera[1]);
    g.textBaseline = 'alphabetic';
    const depth = (timeline.strings.length - 1) * layout.gap;
    layout.rows.forEach((_, r) => {
      const y = layout.y(r);
      if (y - 60 < s.camera[1] + height && y + depth + 46 > s.camera[1]) this.row(layout, r, s);
    });
  }

  private line(x: number, y: number, u: number, v: number, colour: string | CanvasGradient, width: number) {
    const { g } = this;
    g.strokeStyle = colour; g.lineWidth = width;
    g.beginPath(); g.moveTo(x, y); g.lineTo(u, v); g.stroke();
  }
  private text(t: string, x: number, y: number, size: number, weight: number, colour: string, align: CanvasTextAlign = 'center') {
    const { g } = this;
    g.font = `${weight} ${size}px ${FONT}`; g.fillStyle = colour; g.textAlign = align;
    g.fillText(t, x, y);
    return g.measureText(t).width;
  }

  private row(layout: Layout, r: number, s: Scene) {
    const { g } = this, { timeline: t, gap } = layout, C = s.palette, cur = s.cursor;
    const { from, to, left, right } = layout.rows[r]!;
    const x0 = s.camera[0] - 40, x1 = s.camera[0] + layout.width + 40;
    const top = layout.y(r), bottom = top + (t.strings.length - 1) * gap;
    const lineOf = new Map(t.strings.map((n, i) => [n, top + i * gap]));
    const X = (b: Beat) => layout.x(b, r), seen = (x: number) => x > x0 && x < x1;
    const inRow = (b: Beat) => b >= from - 1e-6 && b < to - 1e-6;

    this.range(layout, r, s);
    for (const ghost of cur.ghosts) if (inRow(ghost.beat)) {
      const x = X(ghost.beat);
      g.globalAlpha = clamp(ghost.alpha * 1.3, 0, 0.75);
      g.fillStyle = C.gold; g.fillRect(x - 7, top - 10, 14, bottom - top + 20);
      g.setLineDash([5, 5]); this.line(x, top - 10, x, bottom + 10, C.ink, 1.5); g.setLineDash([]);
      g.globalAlpha = 1;
    }

    // The count under the strings, and a mark at each part of a beat.
    for (let i = lastFrom(t.pulses, from); i < t.pulses.length && t.pulses[i]!.from < to - 1e-6; i++) {
      const p = t.pulses[i]!, x = X(p.from);
      if (x > x1) break;
      if (X(p.to - 1e-3) < x0) continue;
      this.line(x, top - 8, x, bottom + 8, C.beat, 1.5);
      const since = cur.beat + 0.03 - p.from, on = since >= 0 && since < p.to - p.from && !cur.waiting;
      const size = on && !s.calm ? 1 + 0.45 * Math.exp(-since / 0.3) : 1;
      this.text(String(p.count), x, bottom + 31, 14 * size, on ? 800 : 500, on ? C.ink : C.soft);
      if (p.divisions > 6) continue;
      for (let k = 1; k < p.divisions; k++) {
        g.fillStyle = C.soft;
        g.beginPath(); g.arc(X(p.from + ((p.to - p.from) * k) / p.divisions), bottom + 26, k * 2 === p.divisions ? 2.6 : 1.7, 0, 7); g.fill();
      }
    }
    for (const y of lineOf.values()) this.line(Math.max(left, x0), y, Math.min(right, x1), y, C.line, 1);
    this.bars(layout, r, s, top, bottom, x0, x1);

    // What rings, how long and how it dies away.
    const { starts, reach } = this.indexOf(t.notes), struck: number[] = [];
    for (let i = lastFrom(starts, from - reach); i < t.notes.length && t.notes[i]!.beat < to - 1e-6; i++) {
      const n = t.notes[i]!, stop = n.beat + n.duration;
      if (stop <= from + 1e-6) continue;
      const p = X(Math.max(n.beat, from)), q = X(Math.min(stop, to));
      if (p > x1) break;
      if (q < x0) continue;
      if (inRow(n.beat)) struck.push(i);
      if (q - p < 1) continue;
      const y = lineOf.get(n.string)!, hand = s.hands.right && n.right ? C.hand[n.right] : C.ink;
      const level = s.marks.get(n.id) === 'missed' ? 0.12 : n.beat < cur.beat - 0.05 ? 0.5 : 0.85;
      const at = (b: Beat) => level * (0.62 - 0.5 * clamp((b - n.beat) / Math.max(1e-6, n.duration), 0, 1));
      const ring = g.createLinearGradient(p, 0, q, 0);
      ring.addColorStop(0, fade(hand, at(Math.max(n.beat, from))));
      ring.addColorStop(1, fade(hand, at(Math.min(stop, to))));
      this.line(p, y, q, y, ring, gap * 0.32);
    }
    for (const rest of t.rests) if (inRow(rest.beat) && seen(X(rest.beat))) this.rest(rest, X(rest.beat), (top + bottom) / 2, gap, C);

    // The cursor lies over the ringing and under the notes.
    if (cur.leaving) this.cursor(layout, r, cur.leaving.beat, cur.leaving.alpha, 0, s);
    this.cursor(layout, r, cur.beat, cur.alpha, cur.doubt, s);
    if (s.truth !== null && inRow(s.truth)) {
      const x = X(s.truth);
      g.fillStyle = C.truth;
      g.beginPath(); g.moveTo(x, bottom + 7); g.lineTo(x - 7, bottom + 19); g.lineTo(x + 7, bottom + 19); g.fill();
    }
    for (const i of struck) this.note(layout, r, i, X(t.notes[i]!.beat), lineOf.get(t.notes[i]!.string)!, s);
  }

  private bars(layout: Layout, r: number, s: Scene, top: number, bottom: number, x0: number, x1: number) {
    const { g } = this, C = s.palette, cur = s.cursor, t = layout.timeline, row = layout.rows[r]!;
    const [first, last] = barsIn(layout, r);
    const here = barAt(t.bars, cur.beat + 0.03);
    for (let i = first; i <= last; i++) {
      const bar = t.bars[i]!, start = layout.x(bar.from, r), edge = i === first ? row.left : start - 14;
      const until = i === last ? row.right : layout.x(t.bars[i + 1]!.from, r) - 14;
      if (edge > x1) break;
      if (until < x0) continue;
      if (i > first || bar.from > 0) this.line(edge, top, edge, bottom, C.ink, 1.5);
      let x = start - 8;
      const y = top - 44;
      if (s.prompt && i === here && cur.stoppedFor > 0.9) {
        // They have stopped: show where to pick it up again.
        g.font = `600 14px ${FONT}`;
        const wide = g.measureText(s.prompt).width;
        g.globalAlpha = clamp((cur.stoppedFor - 0.9) * 3, 0, 1);
        g.fillStyle = C.gold;
        g.beginPath(); g.roundRect(x - 2, y - 15, wide + 20, 21, 10.5); g.fill();
        this.text(s.prompt, x + 8, y, 14, 600, '#151515', 'left');
        g.globalAlpha = 1;
      } else {
        if (bar.section) x += this.text(bar.section, x, y, 14, 800, C.ink, 'left') + 8;
        x += this.text(bar.label, x, y, 13, 500, C.soft, 'left') + 8;
        if (bar.meter) this.text(bar.meter, x, y, 13, 800, C.ink, 'left');
      }
      let clear = -Infinity;
      for (const chord of bar.chords) {
        const at = Math.max(clear, layout.x(chord.beat, r) - 8);
        clear = at + this.text(chord.text, at, top - 22, 19, 800, C.ink, 'left') + 10;
      }
    }
    if (row.to >= t.end - 1e-6 && row.right < x1) this.line(row.right, top, row.right, bottom, C.ink, 3);
    else if (row.right < x1) this.line(row.right, top, row.right, bottom, C.line, 1);
  }

  private note(layout: Layout, r: number, index: number, x: number, y: number, s: Scene) {
    const { g } = this, C = s.palette, { gap, timeline: t } = layout, n = t.notes[index]!;
    const mark = s.marks.get(n.id), age = typeof mark === 'number' ? s.now - mark : 9;
    const size = Math.min(gap * 0.5, Math.max(8.5, layout.room(n.beat) * 0.47), 12.5)
      * (n.same ? 0.62 : 1) * (s.calm ? 1 : 1 + 0.35 * Math.exp(-age / 0.16));
    const right = s.hands.right ? n.right : null, hand = right ? C.hand[right] : C.ink;
    if (n.slurredFrom) {
      const from = t.notes[index - n.slurredFrom]!, row = layout.rows[r]!;
      const p = from.beat >= row.from - 1e-6 ? layout.x(from.beat, r) : row.left;
      g.strokeStyle = C.ink; g.lineWidth = 1.5;
      g.beginPath(); g.moveTo(p, y - 13); g.quadraticCurveTo((p + x) / 2, y - 25, x, y - 13); g.stroke();
    }
    // The thumb is square and the fingers round, so the hand reads without the colour.
    const shape = (inset: number) => {
      g.beginPath();
      if (right === 'p') g.roundRect(x - size + inset, y - size + inset, 2 * (size - inset), 2 * (size - inset), 1.5);
      else g.arc(x, y, size - inset, 0, 7);
    };
    const print = size * (n.text.length > 1 ? 1.15 : 1.4);
    shape(0); g.fillStyle = C.paper; g.fill();
    if (mark === 'missed') {
      shape(0.8);
      g.setLineDash([3, 2.5]); g.strokeStyle = C.soft; g.lineWidth = 1.6; g.stroke(); g.setLineDash([]);
      if (!n.same) this.text(n.text, x, y + print * 0.35, print, 600, C.soft);
    } else {
      g.globalAlpha = mark === undefined ? 1 : 0.42 + 0.58 * Math.exp(-age / 0.7);
      shape(0); g.fillStyle = hand; g.fill();
      if (!n.same) this.text(n.text, x, y + print * 0.35, print, 800, C.on);
      g.globalAlpha = 1;
    }
    // The finger that holds it, small beside the fret: bold where the score writes it, light where it is a guess.
    if (s.hands.left && n.left && !n.same) this.text(n.left, x + size + 2, y + size + 3, 12, n.guessed.left ? 500 : 800, n.guessed.left ? C.soft : C.ink, 'left');
    // Named until it is drawn: a bend shown as a plain note would be a wrong note.
    if (n.techniques.length) this.text(n.techniques.join(', '), x + size + 2, y - size * 0.55, 11, 600, C.ink, 'left');
  }

  private rest(rest: PlayRest, x: number, y: number, gap: number, C: Palette) {
    const { g } = this;
    g.font = `${gap * 2.4}px Bravura`; g.fillStyle = C.soft; g.textAlign = 'center';
    g.fillText(RESTS.find(([length]) => rest.duration >= length - 1e-6)![1], x, y);
  }

  /** Where the player may be, under the music. */
  private range(layout: Layout, r: number, s: Scene) {
    const { g } = this, { cursor: cur, palette: C } = s, { from, to } = layout.rows[r]!;
    const lo = cur.beat - cur.back, hi = cur.beat + cur.ahead, spread = clamp((hi - lo) / 0.1, 0, 1);
    if (spread < 0.02 || hi < from || lo >= to) return;
    const alpha = cur.alpha * spread * (0.55 + 0.2 * cur.doubt), end = to >= layout.timeline.end - 1e-6;
    const opens = lo >= from, closes = hi < to || end;
    const p = layout.x(clamp(lo, from, to), r) - (opens ? 9 : 0), q = layout.x(clamp(hi, from, to), r) + (closes ? 9 : 0);
    if (q - p < 1) return;
    const soft = Math.min(34, (q - p) * 0.45) / (q - p), band = g.createLinearGradient(p, 0, q, 0);
    band.addColorStop(0, fade(C.gold, opens ? 0 : alpha));
    band.addColorStop(soft, fade(C.gold, alpha));
    band.addColorStop(1 - soft, fade(C.gold, alpha));
    band.addColorStop(1, fade(C.gold, closes ? 0 : alpha));
    g.fillStyle = band;
    g.fillRect(p, layout.y(r) - 10, q - p, (layout.timeline.strings.length - 1) * layout.gap + 20);
  }

  private cursor(layout: Layout, r: number, beat: Beat, alpha: number, doubt: number, s: Scene) {
    if (layout.row(beat) !== r) return;
    const { g } = this, x = layout.x(beat, r), y = layout.y(r) - 11;
    const height = (layout.timeline.strings.length - 1) * layout.gap + 22, width = 3 + 9 * doubt;
    g.globalAlpha = alpha * (1 - 0.72 * doubt);
    g.fillStyle = s.palette.cursor;
    g.beginPath(); g.roundRect(x - width / 2, y, width, height, width / 2); g.fill();
    // The handle turns into a pause sign when the player stops.
    g.beginPath();
    if (s.cursor.stoppedFor < 0.12) g.arc(x, y, 6.5, 0, 7);
    else { g.roundRect(x - 7, y - 8, 5, 15, 1.5); g.roundRect(x + 2, y - 8, 5, 15, 1.5); }
    g.fill();
    g.globalAlpha = 1;
  }

  /** When each note starts, and the longest any rings: how far back to look for one still sounding. */
  private indexOf(notes: readonly PlayNote[]) {
    if (this.index?.of !== notes)
      this.index = { of: notes, starts: notes.map(n => ({ from: n.beat })), reach: notes.reduce((m, n) => Math.max(m, n.duration), 0) };
    return this.index;
  }
}
