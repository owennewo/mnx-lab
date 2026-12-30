/**
 * Paints one frame of the play-along view on a 2D canvas (docs/play-along.md). It is given
 * everything it draws and keeps nothing between frames.
 */
import type { Beat } from '../follow/contract.ts';
import { barAt } from '../follow/contract.ts';
import type { LeftFinger, RightFinger } from './fingering.ts';
import type { ChordBox } from './hand.ts';
import { BOX_GAP, clamp, lastFrom, type Layout } from './layout.ts';
import type { CursorMotion } from './motion.ts';
import type { PlayNote, PlayRest } from './timeline.ts';

/** What the player has chosen to see. */
export interface Show {
  /** Colour by left-hand finger; otherwise plain ink. */
  readonly colour: boolean;
  /** The number of the finger that holds each note, below it, and of the one that plucks it, above. */
  readonly left: boolean;
  readonly right: boolean;
  /** Where each finger rests and travels. */
  readonly tracks: boolean;
  /** The shape of each chord, above its bar. */
  readonly boxes: boolean;
}
/** Resolved CSS colours, `rgb()` or `rgba()`. */
export interface Palette {
  paper: string; ink: string; soft: string; line: string; beat: string;
  /** Text on a note. */
  on: string;
  gold: string; cursor: string;
  /** The simulated player's true place, in the tracker view. */
  truth: string;
  finger: Record<LeftFinger | 'open', string>;
}
/** When a note was heard (seconds on the view's clock), or that it was missed. */
export type Marks = ReadonlyMap<string, number | 'missed'>;
export interface Scene {
  cursor: CursorMotion;
  marks: Marks;
  /** How far the music has scrolled, in pixels. */
  camera: number;
  now: number;
  palette: Palette;
  /** Reduced motion: nothing pulses. */
  calm: boolean;
  /** Where play would start again, when that is not simply where the cursor is. */
  prompt: string | null;
  truth: Beat | null;
  show: Show;
}

/** The right hand numbered as the left is: T for the thumb, 1 for the index finger. */
const PLUCKS: Readonly<Record<RightFinger, string>> = { p: 'T', i: '1', m: '2', a: '3', c: '4' };
const FONT = 'Archivo, system-ui, sans-serif';
const fade = (colour: string, alpha: number) => `rgba(${(colour.match(/[\d.]+/g) ?? ['0', '0', '0']).slice(0, 3).join()},${alpha.toFixed(3)})`;
/** SMuFL rests by the longest value that fits, in quarter notes. */
const RESTS: readonly (readonly [number, string])[] = [[4, '\uE4E3'], [2, '\uE4E4'], [1, '\uE4E5'], [0.5, '\uE4E6'], [0.25, '\uE4E7'], [0, '\uE4E8']];

/** Voices as circle, square, pentagon and hexagon, all taking about the same room; any more share the last. */
function outline(g: CanvasRenderingContext2D, voice: number, x: number, y: number, size: number) {
  if (voice === 0) { g.arc(x, y, size, 0, 7); return; }
  if (voice === 1) { g.roundRect(x - size, y - size, 2 * size, 2 * size, 1.5); return; }
  const sides = voice === 2 ? 5 : 6, reach = size * (sides === 5 ? 1.2 : 1.13), middle = sides === 5 ? y + size * 0.08 : y;
  for (let k = 0; k < sides; k++) {
    // A corner at the top for the pentagon, a flat top for the hexagon: easier told apart when small.
    const angle = (2 * Math.PI * k) / sides - (sides === 5 ? Math.PI / 2 : 0);
    g.lineTo(x + reach * Math.cos(angle), middle + reach * Math.sin(angle));
  }
  g.closePath();
}

export class Painter {
  private readonly g: CanvasRenderingContext2D;
  private index: { of: readonly PlayNote[]; starts: { from: Beat }[]; reach: number } | null = null;
  constructor(private readonly canvas: HTMLCanvasElement) {
    const g = canvas.getContext('2d');
    if (!g) throw new Error('This browser cannot draw the play-along view.');
    this.g = g;
  }

  paint(layout: Layout, s: Scene) {
    const { g } = this, { width, height, timeline: t, gap, top } = layout, scale = this.canvas.width / width, C = s.palette, cur = s.cursor;
    g.setTransform(scale, 0, 0, scale, 0, 0);
    g.globalAlpha = 1;
    g.fillStyle = C.paper;
    g.fillRect(0, 0, width, height);
    g.translate(-s.camera, 0);
    g.textBaseline = 'alphabetic';
    const x0 = s.camera - 40, x1 = s.camera + width + 40, X = (b: Beat) => layout.x(b), seen = (x: number) => x > x0 && x < x1;
    const bottom = top + (t.strings.length - 1) * gap, lineOf = new Map(t.strings.map((n, i) => [n, top + i * gap]));

    this.range(layout, s);
    for (const ghost of cur.ghosts) {
      const x = X(ghost.beat);
      g.globalAlpha = clamp(ghost.alpha * 1.3, 0, 0.75);
      g.fillStyle = C.gold; g.fillRect(x - 7, top - 10, 14, bottom - top + 20);
      g.setLineDash([5, 5]); this.line(x, top - 10, x, bottom + 10, C.ink, 1.5); g.setLineDash([]);
      g.globalAlpha = 1;
    }

    // The count under the strings, and a mark at each part of a beat.
    for (let i = lastFrom(t.pulses, (s.camera - 200) / Math.max(1, X(1) - X(0))); i < t.pulses.length; i++) {
      const p = t.pulses[i]!, x = X(p.from);
      if (x > x1) break;
      if (X(p.to) < x0) continue;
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
    for (const y of lineOf.values()) this.line(Math.max(0, x0), y, Math.min(layout.right, x1), y, C.line, 1);
    this.bars(layout, s, bottom, x0, x1);
    if (layout.box) for (const box of t.hand.boxes) if (X(box.beat) < x1 && X(box.beat + box.room) > x0) this.box(layout, box, s);
    if (s.show.tracks) this.tracks(layout, lineOf, s, x0, x1);

    // What rings, how long and how it dies away.
    const { starts, reach } = this.indexOf(t.notes), struck: number[] = [];
    for (let i = lastFrom(starts, (x0 - X(0)) / (X(1) - X(0)) - reach); i < t.notes.length; i++) {
      const n = t.notes[i]!, stop = n.beat + n.duration, p = X(n.beat), q = X(stop);
      if (p > x1) break;
      if (q < x0) continue;
      struck.push(i);
      if (q - p < 1) continue;
      const y = lineOf.get(n.string)!, colour = this.colourOf(n, s), level = s.marks.get(n.id) === 'missed' ? 0.12 : n.beat < cur.beat - 0.05 ? 0.5 : 0.85;
      const ring = g.createLinearGradient(p, 0, q, 0);
      ring.addColorStop(0, fade(colour, level * 0.62));
      ring.addColorStop(1, fade(colour, level * 0.12));
      this.line(p, y, q, y, ring, gap * 0.32);
    }
    for (const rest of t.rests) if (seen(X(rest.beat))) this.rest(rest, X(rest.beat), (top + bottom) / 2, gap, C);

    // The cursor lies over the ringing and under the notes.
    if (cur.leaving) this.cursor(layout, cur.leaving.beat, cur.leaving.alpha, 0, s);
    this.cursor(layout, cur.beat, cur.alpha, cur.doubt, s);
    if (s.truth !== null) {
      const x = X(s.truth);
      g.fillStyle = C.truth;
      g.beginPath(); g.moveTo(x, bottom + 7); g.lineTo(x - 7, bottom + 19); g.lineTo(x + 7, bottom + 19); g.fill();
    }
    for (const i of struck) this.note(layout, i, X(t.notes[i]!.beat), lineOf.get(t.notes[i]!.string)!, s);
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

  /** By the finger that holds it, so a colour means one finger wherever it is. */
  private colourOf(n: PlayNote, { show, palette: C }: Scene): string {
    if (!show.colour) return C.ink;
    return n.fret === 0 ? C.finger.open : n.left ? C.finger[n.left] : C.ink;
  }

  private bars(layout: Layout, s: Scene, bottom: number, x0: number, x1: number) {
    const { g } = this, C = s.palette, cur = s.cursor, { timeline: t, top } = layout, head = top - layout.box;
    const here = barAt(t.bars, cur.beat + 0.03);
    for (const [i, bar] of t.bars.entries()) {
      const start = layout.x(bar.from), edge = start - 14;
      if (edge > x1) break;
      if (layout.x(bar.to) < x0) continue;
      if (i) this.line(edge, top, edge, bottom, C.ink, 1.5);
      let x = start - 8;
      const y = head - 44;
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
        const at = Math.max(clear, layout.x(chord.beat) - 8);
        clear = at + this.text(chord.text, at, head - 22, 19, 800, C.ink, 'left') + 10;
      }
    }
    if (layout.right < x1) this.line(layout.right, top, layout.right, bottom, C.ink, 3);
  }

  /** A pale line where a finger is down and its string is silent, and a diagonal where it changes string. */
  private tracks(layout: Layout, lineOf: ReadonlyMap<number, number>, s: Scene, x0: number, x1: number) {
    const { g } = this, { gap, timeline: { hand } } = layout, C = s.palette, X = (b: Beat) => layout.x(b);
    const colour = (finger: LeftFinger) => (s.show.colour ? C.finger[finger] : C.soft);
    for (const p of hand.presses) {
      const a = X(p.from), z = X(p.to);
      if (a > x1) break;
      if (z < x0) continue;
      const y = lineOf.get(p.high)!, v = lineOf.get(p.low)!;
      if (p.high === p.low) { this.line(a, y, z, y, fade(colour(p.finger), 0.2), gap * 0.32); continue; }
      g.fillStyle = fade(colour(p.finger), 0.12);
      g.fillRect(a, y - gap * 0.35, z - a, v - y + gap * 0.7);
      this.line(a, y, a, v, fade(colour(p.finger), 0.5), 6);
    }
    for (const m of hand.moves) {
      const a = X(m.from), z = X(m.to);
      if (a > x1) break;
      if (z >= x0) this.line(a, lineOf.get(m.fromString)!, z, lineOf.get(m.toString)!, fade(colour(m.finger), 0.45), gap * 0.32);
    }
  }

  /** A chord's shape: the strings the same way up as the tab, the nut drawn thick. */
  private box(layout: Layout, box: ChordBox, s: Scene) {
    const { g } = this, C = s.palette, { strings } = layout.timeline, left = layout.x(box.beat) + 8, top = layout.top - layout.box + 2;
    // Chords that change every beat get narrower boxes, not overlapping ones.
    const wide = clamp((layout.x(box.beat + box.room) - left - 34) / box.frets, 11, 22), size = Math.min(7.5, wide / 2 + 1);
    const Y = (string: number) => top + strings.indexOf(string) * BOX_GAP, X = (fret: number) => left + (fret - box.at + 0.5) * wide;
    const last = Y(strings.at(-1)!);
    for (const string of strings) this.line(left, Y(string), left + box.frets * wide, Y(string), C.line, 1);
    for (let i = 0; i <= box.frets; i++) {
      const nut = i === 0 && box.at === 1;
      this.line(left + i * wide, top, left + i * wide, last, nut ? C.ink : C.line, nut ? 4 : 1.5);
    }
    for (const string of box.open) {
      g.strokeStyle = s.show.colour ? C.finger.open : C.ink; g.lineWidth = 1.8;
      g.beginPath(); g.arc(left - 9, Y(string), 3.6, 0, 7); g.stroke();
    }
    for (const d of box.dots) {
      const x = X(d.fret), y = Y(d.high), v = Y(d.low), colour = s.show.colour ? C.finger[d.finger] : C.ink;
      g.beginPath(); g.roundRect(x - size, y - size, 2 * size, v - y + 2 * size, size);
      if (d.later) { g.fillStyle = C.paper; g.fill(); g.setLineDash([3, 2]); g.strokeStyle = colour; g.lineWidth = 1.5; g.stroke(); g.setLineDash([]); }
      else { g.fillStyle = colour; g.fill(); }
      this.text(d.finger, x, (y + v) / 2 + 4.3, 12, 700, d.later ? colour : C.on);
    }
    if (box.at > 1) this.text(`fret ${box.at}`, left + box.frets * wide + 6, top + 5, 12, 500, C.soft, 'left');
  }

  private note(layout: Layout, index: number, x: number, y: number, s: Scene) {
    const { g } = this, C = s.palette, { gap, timeline: t } = layout, n = t.notes[index]!;
    const mark = s.marks.get(n.id), age = typeof mark === 'number' ? s.now - mark : 9;
    const size = Math.min(gap * 0.5, Math.max(8.5, layout.room(n.beat) * 0.47), 12.5)
      * (n.same ? 0.62 : 1) * (s.calm ? 1 : 1 + 0.35 * Math.exp(-age / 0.16));
    const colour = this.colourOf(n, s);
    if (n.slurredFrom) {
      const p = layout.x(t.notes[index - n.slurredFrom]!.beat);
      g.strokeStyle = C.ink; g.lineWidth = 1.5;
      g.beginPath(); g.moveTo(p, y - 13); g.quadraticCurveTo((p + x) / 2, y - 25, x, y - 13); g.stroke();
    }
    // The shape is the voice, so the parts of the music read apart whatever the colours say.
    const shape = (inset: number) => { g.beginPath(); outline(g, n.voice, x, y, size - inset); };
    const print = size * (n.text.length > 1 ? 1.15 : 1.4);
    shape(0); g.fillStyle = C.paper; g.fill();
    if (mark === 'missed') {
      shape(0.8);
      g.setLineDash([3, 2.5]); g.strokeStyle = C.soft; g.lineWidth = 1.6; g.stroke(); g.setLineDash([]);
      if (!n.same) this.text(n.text, x, y + print * 0.35, print, 600, C.soft);
    } else {
      g.globalAlpha = mark === undefined ? 1 : 0.42 + 0.58 * Math.exp(-age / 0.7);
      shape(0); g.fillStyle = colour; g.fill();
      if (!n.same) this.text(n.text, x, y + print * 0.35, print, 800, C.on);
      g.globalAlpha = 1;
    }
    // Its fingers, small beside it, the plucking hand above and the holding hand below: bold where the score writes them, light where guessed.
    if (s.show.right && n.right) {
      const weight = n.guessed.right ? 500 : 800, u = x - size - 2, v = y - size + 5;
      // Kept readable where it falls on a bar line.
      g.font = `${weight} 12px ${FONT}`; g.textAlign = 'right'; g.strokeStyle = C.paper; g.lineWidth = 3; g.lineJoin = 'round';
      g.strokeText(PLUCKS[n.right], u, v);
      this.text(PLUCKS[n.right], u, v, 12, weight, n.guessed.right ? C.soft : C.ink, 'right');
    }
    if (s.show.left && n.left && !n.same) this.text(n.left, x + size + 2, y + size + 3, 12, n.guessed.left ? 500 : 800, n.guessed.left ? C.soft : C.ink, 'left');
    // Named until it is drawn: a bend shown as a plain note would be a wrong note.
    if (n.techniques.length) this.text(n.techniques.join(', '), x + size + 2, y - size * 0.55, 11, 600, C.ink, 'left');
  }

  private rest(rest: PlayRest, x: number, y: number, gap: number, C: Palette) {
    const { g } = this;
    g.font = `${gap * 2.4}px Bravura`; g.fillStyle = C.soft; g.textAlign = 'center';
    g.fillText(RESTS.find(([length]) => rest.duration >= length - 1e-6)![1], x, y);
  }

  /** Where the player may be, under the music. */
  private range(layout: Layout, s: Scene) {
    const { g } = this, { cursor: cur, palette: C } = s, { end } = layout.timeline;
    const lo = cur.beat - cur.back, hi = cur.beat + cur.ahead, spread = clamp((hi - lo) / 0.1, 0, 1);
    if (spread < 0.02) return;
    const alpha = cur.alpha * spread * (0.55 + 0.2 * cur.doubt);
    const p = layout.x(clamp(lo, 0, end)) - 9, q = layout.x(clamp(hi, 0, end)) + 9;
    const soft = Math.min(34, (q - p) * 0.45) / (q - p), band = g.createLinearGradient(p, 0, q, 0);
    band.addColorStop(0, fade(C.gold, 0));
    band.addColorStop(soft, fade(C.gold, alpha));
    band.addColorStop(1 - soft, fade(C.gold, alpha));
    band.addColorStop(1, fade(C.gold, 0));
    g.fillStyle = band;
    g.fillRect(p, layout.top - 10, q - p, (layout.timeline.strings.length - 1) * layout.gap + 20);
  }

  private cursor(layout: Layout, beat: Beat, alpha: number, doubt: number, s: Scene) {
    const { g } = this, x = layout.x(beat), y = layout.top - 11;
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
