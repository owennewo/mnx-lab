/**
 * The left hand over the whole piece, worked out from the finger on each note: how long each finger
 * stays down, where it goes next, and the shape each chord asks for (docs/play-along.md). Pure.
 *
 * Notes say when a finger is needed; this says when it can already be there. A finger goes down as
 * its chord starts, unless its string or the hand is wanted elsewhere first, and stays until then.
 */
import type { Beat } from '../follow/contract.ts';
import type { LeftFinger } from './fingering.ts';

export interface HeldNote {
  readonly beat: Beat;
  readonly duration: number;
  readonly string: number;
  readonly fret: number | null;
  readonly left: LeftFinger | null;
}
/** A stretch of the piece the hand keeps one shape for: a named chord, or a bar. */
export interface Grip { readonly from: Beat; readonly to: Beat; readonly named: boolean }
/** One finger down on one string, or flat across several (`high` to `low` by string number). */
export interface Press {
  readonly finger: LeftFinger;
  readonly high: number;
  readonly low: number;
  readonly fret: number;
  readonly from: Beat;
  readonly to: Beat;
}
/** A finger changing string: from where it lifts to where it lands. */
export interface Move { readonly finger: LeftFinger; readonly fromString: number; readonly toString: number; readonly from: Beat; readonly to: Beat }
export interface Dot { readonly finger: LeftFinger; readonly high: number; readonly low: number; readonly fret: number; /** Joins after the chord has started. */ readonly later: boolean }
export interface ChordBox {
  readonly beat: Beat;
  /** How long until the next box could start. */
  readonly room: number;
  /** The fret at its left edge, and how many it shows. */
  readonly at: number;
  readonly frets: number;
  readonly dots: readonly Dot[];
  /** Strings played open. */
  readonly open: readonly number[];
}
export interface Hand { readonly presses: readonly Press[]; readonly moves: readonly Move[]; readonly boxes: readonly ChordBox[] }

/** Frets one hand covers without moving. */
const SPAN = 3;
/** A finger that rests longer than this is not shown travelling. */
const LONGEST_MOVE = 3;
/** With no time to spare, how much of the old note a finger gives up to get to the new one. */
const HASTE = 0.35;
const SMALLEST_BOX = 4;
const near = (a: number, b: number) => Math.abs(a - b) < 1e-6;

type Draft = { -readonly [K in keyof Press]: Press[K] };

/** `notes` and `grips` in time order; the grips cover the piece. */
export function leftHand(notes: readonly HeldNote[], grips: readonly Grip[]): Hand {
  const all: Draft[] = [], boxes: ChordBox[] = [];
  let first = 0, shown = '';
  for (const grip of grips) {
    const inside: HeldNote[] = [];
    while (first < notes.length && notes[first]!.beat < grip.to - 1e-6) inside.push(notes[first++]!);
    const presses = pressesIn(inside, grip);
    const box = boxOf(presses, inside, grip), shape = box && JSON.stringify([box.at, box.dots, box.open]);
    // A bar that only carries a chord on does not repeat its box.
    if (box && (grip.named || shape !== shown)) boxes.push(box);
    if (shape) shown = shape;
    all.push(...presses);
  }
  const presses: Draft[] = [], moves: Move[] = [], last = new Map<LeftFinger, Draft>();
  for (const press of all.sort((a, b) => a.from - b.from)) {
    const before = last.get(press.finger);
    if (before && before.to > press.from) before.to = press.from;
    if (before && near(before.to, press.from) && before.fret === press.fret && before.high === press.high && before.low === press.low) { before.to = press.to; continue; }
    if (before && press.from - before.to <= LONGEST_MOVE && (before.high > press.low || before.low < press.high)) {
      const tight = near(before.to, press.from), from = tight ? press.from - Math.min(HASTE, (before.to - before.from) / 2) : before.to;
      if (tight) before.to = from;
      const up = before.high > press.low;
      moves.push({ finger: press.finger, fromString: up ? before.high : before.low, toString: up ? press.low : press.high, from, to: press.from });
    }
    presses.push(press);
    last.set(press.finger, press);
  }
  return { presses: presses.filter(p => p.to - p.from > 1e-6), moves, boxes };
}

export interface RingNote extends HeldNote { /** Damped as it is struck: it rings no longer than it is written. */ readonly short: boolean }
/**
 * How long each note can ring, in beats: until its string is played again, its finger lifts, the chord or a
 * rest ends it, and never less than it is written. Tab often writes a picked note shorter than it is meant to sound.
 */
export function ringing(notes: readonly RingNote[], hand: Hand, grips: readonly Grip[], rests: readonly { readonly beat: Beat }[]): number[] {
  const next = new Map<number, Beat>(), out = new Array<number>(notes.length);
  let g = grips.length - 1, r = rests.length;
  for (let i = notes.length - 1; i >= 0; i--) {
    const n = notes[i]!, again = next.get(n.string) ?? Infinity, written = n.beat + n.duration;
    next.set(n.string, n.beat);
    while (g > 0 && grips[g]!.from > n.beat + 1e-6) g--;
    while (r > 0 && rests[r - 1]!.beat >= n.beat - 1e-6) r--;
    const held = n.fret ? hand.presses.find(p => p.finger === n.left && p.high <= n.string && p.low >= n.string && p.from <= n.beat + 1e-6 && p.to > n.beat) : undefined;
    const lifts = n.fret === 0 ? grips[g]?.to ?? written : held?.to ?? written;
    out[i] = n.short ? n.duration : Math.max(written, Math.min(again, lifts, rests[r]?.beat ?? Infinity)) - n.beat;
  }
  return out;
}
/** Where each finger is down with no other finger's note, nor the open string, sounding on its string: one string shows one thing at a time. */
export function resting(presses: readonly Press[], notes: readonly (HeldNote & { readonly ring: number })[]): Press[] {
  return presses.flatMap(p => {
    if (p.high !== p.low) return [p];
    const out: Press[] = [];
    let from = p.from;
    for (const n of notes) {
      if (n.beat >= p.to - 1e-6) break;
      const end = n.beat + n.ring;
      if (n.string !== p.high || end <= from + 1e-6 || (n.left === p.finger && n.fret === p.fret)) continue;
      if (n.beat > from + 1e-6) out.push({ ...p, from, to: n.beat });
      from = Math.max(from, end);
    }
    if (from < p.to - 1e-6) out.push({ ...p, from });
    return out;
  }).sort((a, b) => a.from - b.from);
}

/** What each finger holds within one grip, and for how long. */
function pressesIn(notes: readonly HeldNote[], grip: Grip): Draft[] {
  const presses: Draft[] = [], down = new Map<LeftFinger, Draft>();
  notes.forEach((n, i) => {
    if (!n.left || !n.fret) return;
    const { left: finger, fret, string } = n, held = down.get(finger);
    const until = Math.max(grip.to, n.beat + n.duration);
    // Finger 1 on the same fret of another string lies flat across both.
    if (held && held.to > n.beat && held.fret === fret && (finger === '1' || held.high === string)) {
      held.high = Math.min(held.high, string);
      held.low = Math.max(held.low, string);
      held.to = Math.max(held.to, lift(notes, i, until));
      return;
    }
    let from = held ? Math.min(n.beat, Math.max(held.to, n.beat)) : grip.from;
    if (held) held.to = Math.min(held.to, n.beat);
    for (const other of notes) {
      if (other.beat >= n.beat - 1e-6) break;
      const inTheWay = (other.string === string && (other.fret ?? 0) < fret) || (other.fret && Math.abs(other.fret - fret) > SPAN);
      if (inTheWay) from = Math.max(from, Math.min(n.beat, other.beat + other.duration));
    }
    const press: Draft = { finger, high: string, low: string, fret, from, to: lift(notes, i, until) };
    down.set(finger, press);
    presses.push(press);
  });
  return presses;
}
/** When the finger on this note has to go: its string is wanted lower down, or the hand is wanted far away. */
function lift(notes: readonly HeldNote[], index: number, until: Beat): Beat {
  const n = notes[index]!;
  const next = notes.slice(index + 1).find(o => o.beat > n.beat + 1e-6
    && ((o.string === n.string && (o.fret ?? 0) < n.fret!) || (o.fret && Math.abs(o.fret - n.fret!) > SPAN)));
  return next ? Math.min(until, next.beat) : until;
}

function boxOf(presses: readonly Draft[], notes: readonly HeldNote[], grip: Grip): ChordBox | null {
  const dots: Dot[] = [];
  for (const { finger, high, low, fret, from } of presses)
    if (!dots.some(d => d.finger === finger && d.fret === fret && d.high <= high && d.low >= low)) dots.push({ finger, high, low, fret, later: from > grip.from + 1e-6 });
  if (dots.length < (grip.named ? 1 : 2)) return null;
  const frets = dots.map(d => d.fret), top = Math.max(...frets), at = top <= SMALLEST_BOX ? 1 : Math.min(...frets);
  const open = [...new Set(notes.filter(n => n.fret === 0).map(n => n.string))]
    .filter(s => !dots.some(d => !d.later && d.high <= s && d.low >= s)).sort((a, b) => a - b);
  // A hand that moves within the grip has more than one shape: show the one it starts with.
  const fits = dots.filter(d => d.fret - at < SMALLEST_BOX + 1);
  return { beat: grip.from, room: grip.to - grip.from, at, frets: Math.max(SMALLEST_BOX, Math.max(...fits.map(d => d.fret)) - at + 1), dots: fits, open };
}
