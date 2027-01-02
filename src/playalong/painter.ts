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
import { TARGET, targetWord, type TargetPicture } from './targetBeat.ts';
import type { PlayNote, PlayRest, PlayRoll, Technique } from './timeline.ts';

/** What the player has chosen to see. */
export interface Show {
  /** Colour by left-hand finger; otherwise plain ink. */
  readonly colour: boolean;
  /** The number of the finger that plucks each note, beside it. */
  readonly right: boolean;
  /** Where each finger rests and travels. */
  readonly tracks: boolean;
  /** The shape of each chord, above its bar. */
  readonly boxes: boolean;
  /** The words of the verse being sung, under the count. */
  readonly lyrics: boolean;
}
/** Resolved CSS colours, `rgb()` or `rgba()`. */
export interface Palette {
  paper: string; ink: string; soft: string; line: string; beat: string;
  /** Text on a note. */
  on: string;
  gold: string; cursor: string;
  /** With the beat, off it, and while it waits. */
  good: string; warn: string; idle: string;
  /** The simulated player's true place, in the tracker view. */
  truth: string;
  finger: Record<LeftFinger | 'open', string>;
}
/** When a note was heard (seconds on the view's clock), or that it was missed. */
export type Marks = ReadonlyMap<string, number | 'missed'>;
export interface Scene {
  cursor: CursorMotion;
  /** A take's beat, drawn together with where they are in place of the plain cursor. */
  target: TargetPicture | null;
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
  /** The tempo play is set to, at the score's opening one. */
  bpm: number;
  /** Whose fingers these are, a line for each hand. */
  source: readonly string[];
  show: Show;
}

/** The right hand numbered as the left is: T for the thumb, 1 for the index finger. */
const PLUCKS: Readonly<Record<RightFinger, string>> = { p: 'T', i: '1', m: '2', a: '3', c: '4' };
const FONT = 'Archivo, system-ui, sans-serif';
const fade = (colour: string, alpha: number) => `rgba(${(colour.match(/[\d.]+/g) ?? ['0', '0', '0']).slice(0, 3).join()},${alpha.toFixed(3)})`;
/** How far to push a string, in tones, as tab books write it. */
export const bendLabel = (up: number) => {
  const quarters = Math.round(up * 2), whole = Math.floor(quarters / 4);
  return quarters === 4 ? 'full' : `${whole || ''}${['', '¼', '½', '¾'][quarters % 4]}`;
};
const HARMONICS: Readonly<Record<NonNullable<Technique['harmonic']>, string>> = { natural: '', artificial: 'A.H.', pinch: 'P.H.', tap: 'T.H.', semi: 'S.H.', feedback: 'fdbk.' };
/** The size of the words. */
const WORD = 17;
/** The width before the strings for what each is tuned to. */
const PEGS = 20;
/** The radius of a finger in a chord box, and of a fingertip in the key. */
const DOT = 7.5;
/** The left hand from behind, fingers spread: each from its knuckle to its tip. */
const HAND = {
  wide: 68, high: 58, palm: 'M23 38L45 38L43 53Q34 56 26 53Z',
  fingers: [['4', 24, 40, 8, 25], ['3', 30, 37, 24, 10], ['2', 37, 37, 42, 8], ['1', 44, 39, 57, 19], ['T', 41, 49, 60, 41]] as const,
};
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
  private index: { of: readonly PlayNote[]; starts: { from: Beat }[]; reach: number; joined: number[]; muted: { from: Beat; to: Beat }[] } | null = null;
  private sung: { of: Layout; probe: number; places: readonly { x: number; wide: number }[] } | null = null;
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

    if (s.target) this.whereabouts(layout, s, s.target); else this.range(layout, s);
    for (const ghost of cur.ghosts) {
      const x = X(ghost.beat);
      g.globalAlpha = clamp(ghost.alpha * 1.3, 0, 0.75);
      g.fillStyle = C.gold; g.fillRect(x - 7, top - 10, 14, bottom - top + 20);
      g.setLineDash([5, 5]); this.line(x, top - 10, x, bottom + 10, C.ink, 1.5); g.setLineDash([]);
      g.globalAlpha = 1;
    }

    // The count under the strings, and a mark at each part of a beat. The first beat of a bar says which bar.
    for (let i = lastFrom(t.pulses, (s.camera - 200) / Math.max(1, X(1) - X(0))); i < t.pulses.length; i++) {
      const p = t.pulses[i]!, x = X(p.from);
      if (x > x1) break;
      if (X(p.to) < x0) continue;
      g.setLineDash([2, 5]); this.line(x, top - 8, x, bottom + 8, C.beat, 1.5); g.setLineDash([]);
      const since = cur.beat + 0.03 - p.from, on = since >= 0 && since < p.to - p.from && (!cur.waiting || !!s.target?.you);
      const size = on && !s.calm ? 1 + 0.45 * Math.exp(-since / 0.3) : 1;
      const bar = t.bars[barAt(t.bars, p.from)]!, first = Math.abs(bar.from - p.from) < 1e-6;
      this.text(first ? `${bar.number}.${p.count}` : String(p.count), x, bottom + 31, 14 * size, on || first ? 800 : 500, on || first ? C.ink : C.soft);
      if (p.divisions > 6) continue;
      for (let k = 1; k < p.divisions; k++) {
        g.fillStyle = C.soft;
        g.beginPath(); g.arc(X(p.from + ((p.to - p.from) * k) / p.divisions), bottom + 26, k * 2 === p.divisions ? 2.6 : 1.7, 0, 7); g.fill();
      }
    }
    for (const y of lineOf.values()) this.line(Math.max(0, x0), y, Math.min(layout.right, x1), y, C.line, 1);
    this.bars(layout, s, bottom, x0, x1);
    this.pegs(layout, lineOf, C);
    this.legend(layout, s, bottom);
    this.timing(layout, s, bottom + 50, x0, x1);
    if (layout.words) this.words(layout, s, bottom + 76, x0, x1);
    if (layout.box) for (const box of t.hand.boxes) if (X(box.beat) < x1 && X(box.beat + box.room) > x0) this.box(layout, box, s);
    if (s.show.tracks) this.tracks(layout, lineOf, s, x0, x1);

    // What rings, how long and how it dies away.
    const { starts, reach, joined, muted } = this.indexOf(t.notes), struck: number[] = [];
    for (let i = lastFrom(starts, (x0 - X(0)) / (X(1) - X(0)) - reach); i < t.notes.length; i++) {
      const n = t.notes[i]!, stop = n.beat + n.duration, p = X(n.beat - n.rolled), q = X(stop);
      if (p > x1) break;
      if (q < x0) continue;
      struck.push(i);
      if (q - p < 1) continue;
      const y = lineOf.get(n.string)!, colour = this.colourOf(n, s), level = s.marks.get(n.id) === 'missed' ? 0.12 : n.beat < cur.beat - 0.05 ? 0.5 : 0.85;
      const ring = g.createLinearGradient(p, 0, q, 0);
      ring.addColorStop(0, fade(colour, level * 0.62));
      ring.addColorStop(1, fade(colour, level * 0.12));
      this.ring(n, p, q, y, ring, gap, C);
    }
    for (const run of muted) if (X(run.from) < x1 && X(run.to) > x0) this.muted(X(run.from), X(run.to), top - 13, C);
    for (const rest of t.rests) if (seen(X(rest.beat))) this.rest(rest, X(rest.beat), (top + bottom) / 2, gap, C);

    // The cursor lies over the ringing and under the notes.
    if (s.target) this.beat(layout, s, s.target);
    else {
      if (cur.leaving) this.cursor(layout, cur.leaving.beat, cur.leaving.alpha, 0, s);
      this.cursor(layout, cur.beat, cur.alpha, cur.doubt, s);
    }
    if (s.truth !== null) {
      const x = X(s.truth);
      g.fillStyle = C.truth;
      g.beginPath(); g.moveTo(x, bottom + 7); g.lineTo(x - 7, bottom + 19); g.lineTo(x + 7, bottom + 19); g.fill();
    }
    for (const roll of t.rolls) if (seen(X(roll.beat))) this.roll(layout, roll, lineOf, s);
    for (const i of joined) this.join(layout, i, lineOf.get(t.notes[i]!.string)!, C, x0, x1);
    for (const i of struck) this.note(layout, i, this.place(layout, i), lineOf.get(t.notes[i]!.string)!, s);
    this.setup(layout, s);
  }

  /** What rings, bent and shaken as the string is, so when to push and when to let go can be read off the beat. */
  private ring(n: PlayNote, p: number, q: number, y: number, fill: CanvasGradient, gap: number, C: Palette) {
    const { g } = this, { bend, vibrato } = n.technique, rise = (up: number) => Math.min(1.5, up * 0.42) * gap;
    if (!bend.length && !vibrato) { this.line(p, y, q, y, fill, gap * 0.32); return; }
    const points: [number, number][] = bend.map(b => [p + (q - p) * b.at, y - rise(b.up)]);
    if (!points.length || points[0]![0] > p + 1) points.unshift([p, points.length && bend[0]!.at > 0.02 ? y : points[0]?.[1] ?? y]);
    if (points.at(-1)![0] < q - 1) points.push([q, points.at(-1)![1]]);
    // A bent string is held steady until it is let go; what shakes is shaken once it has sounded.
    const path = () => {
      g.beginPath(); g.moveTo(...points[0]!);
      for (let i = 1; i < points.length; i++) {
        const [a, b] = points[i - 1]!, [c, d] = points[i]!;
        if (!vibrato) { const m = (a + c) / 2; g.bezierCurveTo(m, b, m, d, c, d); continue; }
        for (let x = a; x < c; x += 2) g.lineTo(x, b + ((d - b) * (x - a)) / (c - a) + (x > p + 14 ? Math.sin((x - p - 14) / 3.2) * 3.5 : 0));
        g.lineTo(c, d);
      }
    };
    g.lineJoin = 'round';
    path(); g.strokeStyle = fill; g.lineWidth = gap * 0.32; g.stroke();
    path(); g.strokeStyle = C.ink; g.lineWidth = 1.5; g.stroke();
    bend.forEach((b, i) => {
      const before = bend[i - 1]?.up ?? 0, after = bend[i + 1]?.up ?? 0, x = p + (q - p) * b.at, top = y - rise(b.up);
      if (b.up <= before + 0.1 || after > b.up + 0.1) return;
      // Bent before it is plucked: straight up from the note.
      if (b.at < 0.02) this.line(x, y, x, top, C.ink, 1.5);
      g.fillStyle = C.ink; g.beginPath(); g.moveTo(x, top - 5); g.lineTo(x - 4, top + 3); g.lineTo(x + 4, top + 3); g.fill();
      this.over(bendLabel(b.up), x, top - 8, 12, C);
    });
  }
  /** Small text that stays readable across a string. */
  private over(t: string, x: number, y: number, size: number, C: Palette, align: CanvasTextAlign = 'center') {
    const { g } = this;
    g.font = `700 ${size}px ${FONT}`; g.textAlign = align; g.strokeStyle = C.paper; g.lineWidth = 3; g.lineJoin = 'round';
    g.strokeText(t, x, y);
    this.text(t, x, y, size, 700, C.ink, align);
  }
  /** One label for a run of notes played under the palm. */
  private muted(from: number, to: number, y: number, C: Palette) {
    const { g } = this, x = from - 8;
    this.over('P.M.', x, y + 4, 11, C, 'left');
    if (to - x < 40) return;
    g.setLineDash([4, 4]); this.line(x + 30, y, to + 6, y, C.ink, 1.2); g.setLineDash([]);
    this.line(to + 6, y, to + 6, y + 6, C.ink, 1.2);
  }
  /** From one note to the next on its string without a pluck: an arc, and a line where the finger slides. */
  private join(layout: Layout, index: number, y: number, C: Palette, x0: number, x1: number) {
    const { g } = this, { notes } = layout.timeline, n = notes[index]!, from = index - (n.slurredFrom || n.slidFrom), was = notes[from]!;
    const p = this.place(layout, from), x = this.place(layout, index);
    if (p > x1 || x < x0) return;
    const up = Math.sign((n.fret ?? 0) - (was.fret ?? 0));
    if (n.slidFrom) this.line(p, y + 6 * up, x, y - 6 * up, C.ink, 2);
    if (n.slidFrom && !n.legato) return;
    g.strokeStyle = C.ink; g.lineWidth = 1.5;
    g.beginPath(); g.moveTo(p, y - 13); g.quadraticCurveTo((p + x) / 2, y - 25, x, y - 13); g.stroke();
    if (n.slurredFrom && up && x - p > 26) this.over(up > 0 ? 'H' : 'P', (p + x) / 2, y - 21, 10, C);
  }
  /** Where a note is drawn: at its beat, or its chord's if that is rolled, but a grace note stands clear of the one it leans on. */
  private place(layout: Layout, index: number): number {
    const { notes } = layout.timeline, n = notes[index]!, at = layout.x(n.beat - n.rolled);
    if (!n.grace) return at;
    if (n.early) return at - 4 - 17 * n.early;
    let next = index + 1;
    while (next < notes.length && notes[next]!.beat <= n.beat + 1e-6) next++;
    return next < notes.length ? Math.min(at, this.place(layout, next) - (notes[next]!.grace ? 17 : 21)) : at;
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
      if (i) this.line(edge, top - 10, edge, bottom + 10, C.ink, 2);
      const x = start - 8;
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
      } else if (bar.section) this.text(bar.section, x, y, 14, 800, C.ink, 'left');
      let clear = -Infinity;
      for (const chord of bar.chords) {
        const at = Math.max(clear, layout.x(chord.beat) - 8);
        clear = at + this.text(chord.text, at, head - 22, 19, 800, C.ink, 'left') + 10;
      }
    }
    if (layout.right < x1) this.line(layout.right, top, layout.right, bottom, C.ink, 3);
  }

  /** What each string is tuned to, where its line begins: bold where it is not as on a guitar in standard tuning. */
  private pegs(layout: Layout, lineOf: ReadonlyMap<number, number>, C: Palette) {
    for (const { string, letter, moved } of layout.timeline.setup.pegs) this.text(letter, -PEGS / 2, lineOf.get(string)! + 4.5, 13, moved ? 800 : 500, moved ? C.ink : C.soft);
  }
  /** The capo and the tuning, in the corner wherever the music is: a piece is not always opened at its first bar. Short of reaching the cursor, what does not fit is left out, the tuning first. */
  private setup(layout: Layout, s: Scene) {
    const { g } = this, C = s.palette, { words } = layout.timeline.setup, room = layout.x(0) - layout.camera(0) - 24;
    g.font = `700 13px ${FONT}`;
    const fits = [words.join(' · '), words[0] ?? ''].find(line => line && g.measureText(line).width + 16 <= room);
    if (!fits) return;
    g.fillStyle = C.paper; g.strokeStyle = C.line; g.lineWidth = 1;
    g.beginPath(); g.roundRect(s.camera + 8, 6, g.measureText(fits).width + 16, 22, 11); g.fill(); g.stroke();
    this.text(fits, s.camera + 16, 21.5, 13, 700, C.ink, 'left');
  }

  /** Before the first bar, level with the chord boxes: the left hand as its owner sees it, each fingertip in the colour of its notes. */
  private legend(layout: Layout, s: Scene, bottom: number) {
    const { g } = this, C = s.palette, room = -layout.camera(0) - 16 - PEGS;
    if (s.camera > 0 || room < 40 || !(s.show.colour || s.source.length)) return;
    const x = Math.max(-12 - PEGS - Math.min(room, 160) / 2, layout.camera(0) + HAND.wide / 2 + 3);
    const lines: string[] = [];
    g.font = `500 12px ${FONT}`;
    for (const sentence of s.source) {
      let line = '';
      for (const word of sentence.split(' ')) {
        const longer = line ? `${line} ${word}` : word;
        if (line && g.measureText(longer).width > Math.min(room, 160)) { lines.push(line); line = word; } else line = longer;
      }
      lines.push(line);
    }
    const high = (s.show.colour ? HAND.high + 8 : 0) + lines.length * 15;
    const top = Math.max(6, layout.box ? layout.boxTop - 10 : (layout.top + bottom - high) / 2);
    lines.forEach((line, i) => this.text(line, x, top + high - (lines.length - i) * 15 + 12, 12, 500, C.soft));
    if (!s.show.colour) return;
    g.save();
    g.translate(x - HAND.wide / 2, top); g.lineCap = g.lineJoin = 'round';
    // Drawn twice, the second time a little thinner, so that one line runs round the whole hand.
    const palm = new Path2D(HAND.palm);
    for (const [colour, extra] of [[C.soft, 1.3], [C.paper, 0]] as const) {
      g.strokeStyle = g.fillStyle = colour;
      g.lineWidth = 6 + 2 * extra; g.stroke(palm); g.fill(palm);
      for (const [, u, v, tip, end] of HAND.fingers) this.line(u, v, tip, end, colour, 9 + 2 * extra);
    }
    for (const [finger, , , u, v] of HAND.fingers) {
      g.fillStyle = C.finger[finger]; g.beginPath(); g.arc(u, v, DOT, 0, 7); g.fill();
      this.text(finger, u, v + 4.3, 12, 700, C.on);
    }
    g.restore();
  }

  /** Under the count: the time signature and the tempo where they change, and which time through a repeat this is. */
  private timing(layout: Layout, s: Scene, y: number, x0: number, x1: number) {
    const C = s.palette, { timeline: t } = layout, taken: [number, number][] = [];
    for (const bar of t.bars) {
      let x = layout.x(bar.from) - 8;
      if (x > x1 + 200) break;
      if (layout.x(bar.to) < x0 - 200 || !(bar.meter || bar.pass)) continue;
      const from = x;
      if (bar.meter) x += this.text(bar.meter, x, y, 13, 800, C.ink, 'left') + 8;
      if (bar.pass) x += this.text(bar.pass, x, y, 13, 500, C.soft, 'left') + 8;
      taken.push([from, x]);
    }
    // A tempo gives way to those: after a short pickup it stands past the next bar's time signature.
    const tempo = [...(t.tempo[0]?.beat === 0 ? [] : [{ beat: 0, scale: 1 }]), ...t.tempo];
    for (const { beat, scale } of tempo) {
      let x = layout.x(beat) - 8;
      if (x > x1 + 200 || x < x0 - 200) continue;
      const text = `${Math.round(s.bpm * scale)} bpm`;
      this.g.font = `500 13px ${FONT}`;
      const wide = this.g.measureText(text).width + 8;
      for (const [from, to] of taken) if (x < to && x + wide > from) x = to;
      taken.push([x, x + wide]);
      taken.sort((a, b) => a[0] - b[0]);
      this.text(text, x, y, 13, 500, C.soft, 'left');
    }
  }

  /** The verse this time through, each syllable under its note and moved on only where it would run into the one before. The one being sung is bold. */
  private words(layout: Layout, s: Scene, y: number, x0: number, x1: number) {
    const C = s.palette, { words } = layout.timeline, { beat, waiting } = s.cursor;
    const spaced = this.spaced(layout);
    for (const [i, word] of words.entries()) {
      const { x, wide } = spaced[i]!, next = spaced[i + 1];
      if (x - wide / 2 > x1) break;
      if ((next?.x ?? x + wide) < x0) continue;
      const sung = !waiting && beat + 0.03 >= word.from && beat + 0.03 < word.to;
      this.text(word.text, x, y, WORD, sung ? 800 : 500, beat + 0.03 < word.to ? C.ink : C.soft);
      if (!word.continues || !next) continue;
      const from = x + wide / 2, to = next.x - next.wide / 2;
      if (to - from > 5) this.text('-', (from + to) / 2, y, WORD, 500, C.soft);
    }
  }
  /** Where each syllable stands in this layout: by its boldest, so that being sung moves nothing. */
  private spaced(layout: Layout) {
    const { g } = this;
    g.font = `800 ${WORD}px ${FONT}`;
    // The font may arrive after the first frame, and is another width.
    const probe = g.measureText('mnx').width;
    if (this.sung?.of === layout && this.sung.probe === probe) return this.sung.places;
    let clear = -Infinity;
    const places = layout.timeline.words.map(word => {
      const wide = g.measureText(word.text).width, x = Math.max(layout.x(word.from), clear + wide / 2);
      clear = x + wide / 2 + (word.continues ? 11 : 6);
      return { x, wide };
    });
    this.sung = { of: layout, probe, places };
    return places;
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
    const { g } = this, C = s.palette, { strings } = layout.timeline, left = layout.x(box.beat) + 8, top = layout.boxTop;
    // Chords that change every beat get narrower boxes, not overlapping ones.
    const wide = clamp((layout.x(box.beat + box.room) - left - 34) / box.frets, 11, 22), size = Math.min(DOT, wide / 2 + 1);
    const Y = (string: number) => top + strings.indexOf(string) * BOX_GAP, X = (fret: number) => left + (fret - box.at + 0.5) * wide;
    const last = Y(strings.at(-1)!);
    for (const string of strings) this.line(left, Y(string), left + box.frets * wide, Y(string), C.line, 1);
    for (let i = 0; i <= box.frets; i++) {
      const nut = i === 0 && box.at === 1;
      this.line(left + i * wide, top, left + i * wide, last, nut ? C.ink : C.line, nut ? 4 : 1.5);
    }
    // Which fret each column is. Two figures do not fit over the narrowest columns, so those number every other one.
    const every = wide < 15 && box.at + box.frets > 10 ? 2 : 1;
    for (let i = 0; i < box.frets; i += every) this.text(String(box.at + i), X(box.at + i), top - 12, 11, 600, C.soft);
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
  }

  private note(layout: Layout, index: number, x: number, y: number, s: Scene) {
    const { g } = this, C = s.palette, { gap, timeline: t } = layout, n = t.notes[index]!;
    const mark = s.marks.get(n.id), age = typeof mark === 'number' ? s.now - mark : 9;
    const size = Math.min(gap * 0.5, Math.max(8.5, layout.room(n.beat - n.rolled) * 0.47), 12.5)
      * (n.grace ? 0.7 : 1) * (s.calm ? 1 : 1 + 0.35 * Math.exp(-age / 0.16));
    const colour = this.colourOf(n, s);
    // The shape is the voice, so the parts of the music read apart whatever the colours say.
    const shape = (inset: number) => { g.beginPath(); outline(g, n.voice, x, y, size - inset); };
    const print = size * (n.text.length > 1 ? 1.15 : 1.4);
    shape(0); g.fillStyle = C.paper; g.fill();
    if (mark === 'missed') {
      shape(0.8);
      g.setLineDash([3, 2.5]); g.strokeStyle = C.soft; g.lineWidth = 1.6; g.stroke(); g.setLineDash([]);
      this.text(n.text, x, y + print * 0.35, print, 600, C.soft);
    } else {
      g.globalAlpha = mark === undefined ? 1 : 0.42 + 0.58 * Math.exp(-age / 0.7);
      shape(0); g.fillStyle = colour; g.fill();
      this.text(n.text, x, y + print * 0.35, print, 800, C.on);
      g.globalAlpha = 1;
    }
    // The finger that plucks it, small beside it: bold where the score writes it, light where guessed.
    if (s.show.right && n.right) {
      const weight = n.guessed.right ? 500 : 800;
      // Under a grace note, as the one before it may be where the number would go.
      const u = n.grace ? x + 3.5 : x - size - 2, v = n.grace ? y + size + 11 : y - size + 5;
      // Kept readable where it falls on a bar line.
      g.font = `${weight} 12px ${FONT}`; g.textAlign = 'right'; g.strokeStyle = C.paper; g.lineWidth = 3; g.lineJoin = 'round';
      g.strokeText(PLUCKS[n.right], u, v);
      this.text(PLUCKS[n.right], u, v, 12, weight, n.guessed.right ? C.soft : C.ink, 'right');
    }
    const { slideIn, slideOut, harmonic } = n.technique, edge = size + 2;
    if (slideIn) this.line(x - edge - 13, y + 7 * slideIn, x - edge, y + slideIn, C.ink, 2);
    if (slideOut) this.line(x + edge, y - slideOut, x + edge + 13, y - 7 * slideOut, C.ink, 2);
    if (harmonic) {
      // Between angle brackets, as tab books print one: the shape of the note already says whose voice it is.
      g.strokeStyle = C.ink; g.lineWidth = 1.8; g.lineJoin = 'round';
      for (const side of [-1, 1]) { g.beginPath(); g.moveTo(x + side * edge, y - 7); g.lineTo(x + side * (edge + 4.5), y); g.lineTo(x + side * edge, y + 7); g.stroke(); }
      if (HARMONICS[harmonic]) this.over(HARMONICS[harmonic], x + edge + 1, y - size * 0.7, 10, C, 'left');
    }
  }

  /** A chord to roll or strum: a wave, or for a strum a straight line, before it across its strings, with a head at the string to end on. */
  private roll(layout: Layout, { beat, high, low, way, strum }: PlayRoll, lineOf: ReadonlyMap<number, number>, s: Scene) {
    const { g } = this, C = s.palette, { notes } = layout.timeline;
    // Clear of the plucking fingers, which stand in the same place.
    const plucked = s.show.right && notes.some(n => n.right && Math.abs(n.beat - n.rolled - beat) < 1e-6 && n.string >= high && n.string <= low);
    const x = layout.x(beat) - (plucked ? 31 : 24), top = lineOf.get(high)! - 9, foot = lineOf.get(low)! + 9, head = 8;
    const from = top + (way === 'up' ? head : 0), to = foot - (way === 'down' ? head : 0), halves = Math.max(2, Math.round((to - from) / 7)), step = (to - from) / halves;
    const path = new Path2D();
    path.moveTo(x, from);
    if (strum) path.lineTo(x, to);
    else for (let i = 0; i < halves; i++) { const side = x + (i % 2 ? -5 : 5), y = from + i * step; path.bezierCurveTo(side, y + step / 3, side, y + (2 * step) / 3, x, y + step); }
    const tip = new Path2D();
    if (way) { const end = way === 'up' ? top - 2 : foot + 2, back = way === 'up' ? from + 2 : to - 2; tip.moveTo(x, end); tip.lineTo(x - 6, back); tip.lineTo(x + 6, back); tip.closePath(); }
    g.lineJoin = g.lineCap = 'round';
    g.strokeStyle = C.paper; g.lineWidth = 6; g.stroke(path); g.stroke(tip);
    g.strokeStyle = g.fillStyle = C.ink; g.lineWidth = 2; g.stroke(path); g.fill(tip);
    g.lineCap = 'butt';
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

  /** A take: the band is where they are. It is green with the beat, amber off it and grey while the beat waits, and goes back, paler, to the last note heard. */
  private whereabouts(layout: Layout, s: Scene, target: TargetPicture) {
    const { g } = this, { cursor: cur, palette: C } = s, { end, pulses, strings } = layout.timeline, X = (b: Beat) => layout.x(clamp(b, 0, end));
    const y = layout.top - 10, height = (strings.length - 1) * layout.gap + 20, pulse = pulses[lastFrom(pulses, cur.beat)], near = TARGET.band * (pulse ? pulse.to - pulse.from : 1);
    const quiet = target.mood === 'quiet', colour = quiet ? C.idle : target.mood === 'off' ? C.warn : C.good;
    const band = (from: Beat, to: Beat, alpha: number) => { g.fillStyle = fade(colour, alpha * cur.alpha); g.beginPath(); g.roundRect(X(from), y, Math.max(0, X(to) - X(from)), height, 8); g.fill(); };
    if (target.since !== null && target.since < cur.beat - near) band(target.since - near, cur.beat + near, 0.2);
    band(cur.beat - (quiet ? Math.max(near, cur.back) : near), cur.beat + (quiet ? Math.max(near, cur.ahead) : near), quiet ? 0.3 : 0.45);
    // What there is to make up, over the strings.
    if (target.mood === 'off' && target.line !== null) this.line(X(Math.min(target.line, cur.beat)), y - 6, X(Math.max(target.line, cur.beat)), y - 6, fade(C.warn, 0.95 * target.alpha), 5);
    const word = targetWord(target);
    if (word) this.over(word, X(cur.beat), y - 14, 15, C, 'center');
  }
  /** A take: the beat itself, or, while it waits, where they are and where it will come back. */
  private beat(layout: Layout, s: Scene, target: TargetPicture) {
    const { g } = this, { cursor: cur, palette: C } = s, { pulses, strings } = layout.timeline, y = layout.top - 12, foot = layout.top + (strings.length - 1) * layout.gap + 12;
    if (target.due !== null) {
      const x = layout.x(target.due);
      g.globalAlpha = 0.35 + 0.65 * target.ready;
      g.setLineDash([3, 5]); this.line(x, y, x, foot, C.ink, 2.5); g.setLineDash([]);
      this.over('beat returns', x + 7, y - 3, 13, C, 'left');
      g.globalAlpha = 1;
    }
    if (target.line !== null) {
      const x = layout.x(target.line), pulse = pulses[lastFrom(pulses, target.line + 1e-6)], since = pulse ? (target.line - pulse.from) / (pulse.to - pulse.from) : 1;
      g.globalAlpha = target.alpha;
      g.fillStyle = C.ink;
      g.beginPath(); g.roundRect(x - 1.75, y, 3.5, foot - y, 1.75); g.fill();
      g.beginPath(); g.arc(x, y - 1, 5.5 + (s.calm ? 0 : 3.5 * Math.exp(-since / 0.16)), 0, 7); g.fill();
    }
    if (target.mood === 'quiet') {
      const x = layout.x(cur.beat);
      g.globalAlpha = (1 - target.alpha) * cur.alpha;
      g.fillStyle = C.idle;
      g.fillRect(x - 1, y, 2, foot - y);
      g.beginPath();
      if (cur.stoppedFor < 0.12 && !cur.waiting) g.arc(x, y - 1, 5.5, 0, 7);
      else { g.roundRect(x - 7, y - 9, 5, 15, 1.5); g.roundRect(x + 2, y - 9, 5, 15, 1.5); }
      g.fill();
    }
    g.globalAlpha = 1;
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
    if (this.index?.of !== notes) {
      const muted: { from: Beat; to: Beat }[] = [], runs = new Map<number, { from: Beat; to: Beat }>();
      for (const n of notes) {
        const run = runs.get(n.voice);
        if (!n.technique.palmMute) { if (run && n.beat > run.to + 1e-6) runs.delete(n.voice); }
        else if (run) run.to = n.beat;
        else { const next = { from: n.beat, to: n.beat }; runs.set(n.voice, next); muted.push(next); }
      }
      this.index = { muted, joined: notes.flatMap((n, i) => (n.slurredFrom || n.slidFrom ? [i] : [])), of: notes, starts: notes.map(n => ({ from: n.beat })), reach: notes.reduce((m, n) => Math.max(m, n.duration), 0) };
    }
    return this.index;
  }
}
