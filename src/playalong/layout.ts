/**
 * Where each beat sits in the play-along view: the cursor stays still and the music moves under it.
 * Knows nothing about drawing or motion. Pure.
 */
import type { Beat } from '../follow/contract.ts';
import type { Pulse, Timeline } from './timeline.ts';

export const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** Room above the top string for the section and chords, and below the last for the count, the time signature and the tempo. */
export const HEAD = 62, FOOT = 60;
/** Under those, for the words. */
const WORDS = 26;
/** Between the strings of a chord box, and the box with the space around it. */
export const BOX_GAP = 16;
/** Past this a pulse is given no more room: a run of 64ths would push everything else off the screen. */
const FINEST = 6;
const LEFT = 30;
/** Where the cursor stands, across the view. */
const CURSOR = 0.3;
const TIGHTEST = 16, WIDEST = 30;
/** The least there is between a chord box and the strings, and what a view with height to spare adds around the box. */
const UNDER_BOX = 24, EASE = 20;

/** The index of the last item starting at or before `beat`. */
export function lastFrom(items: readonly { readonly from: Beat }[], beat: Beat): number {
  let lo = 0, hi = items.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (items[mid]!.from <= beat + 1e-6) lo = mid;
    else hi = mid - 1;
  }
  return Math.max(0, lo);
}
const parts = (p: Pulse) => Math.min(FINEST, p.divisions);

export class Layout {
  /** Pixels between strings. */
  readonly gap: number;
  /** The top string. */
  readonly top: number;
  /** The height given to chord boxes; 0 when they are off or do not fit. */
  readonly box: number;
  /** There is a line for the words: they are wanted, the piece has some and they fit. */
  readonly words: boolean;
  /** The top line of the chord boxes. The fret numbers are just above it. */
  readonly boxTop: number;
  /** Where the last bar ends. */
  readonly right: number;
  private readonly perBeat: number;
  constructor(readonly timeline: Timeline, readonly width: number, readonly height: number, boxes = false, words = false) {
    const spaces = Math.max(1, timeline.strings.length - 1), box = BOX_GAP * spaces + UNDER_BOX + 2;
    this.words = words && timeline.words.length > 0 && height >= HEAD + TIGHTEST * spaces + FOOT + WORDS;
    const foot = FOOT + (this.words ? WORDS : 0);
    const spare = height - (HEAD + box + TIGHTEST * spaces + foot), ease = clamp(spare / 2, 0, EASE);
    this.box = boxes && spare >= 0 ? box + ease : 0;
    const head = HEAD + this.box;
    this.gap = clamp((height - head - foot - 20) / spaces, TIGHTEST, WIDEST);
    this.top = head + Math.max(0, (height - head - this.gap * spaces - foot) / 2);
    this.boxTop = this.top - BOX_GAP * spaces - UNDER_BOX - ease * 0.7;
    // Every beat is the same width, so a steady tempo is a steady scroll.
    const densest = Math.max(...timeline.pulses.map(p => parts(p) / Math.max(1e-6, p.to - p.from)));
    this.perBeat = clamp(densest * 25, Math.max(88, width / 9), 170);
    this.right = this.x(timeline.end);
  }
  x(beat: Beat): number { return LEFT + beat * this.perBeat; }
  /** How much music a distance across the view holds. */
  beats(pixels: number): Beat { return pixels / this.perBeat; }
  /** What the view scrolls to when the cursor is at this beat. */
  camera(beat: Beat): number { return this.x(beat) - this.width * CURSOR; }
  /** The room one note of the pulse at this beat has, in pixels. */
  room(beat: Beat): number {
    const p = this.timeline.pulses[lastFrom(this.timeline.pulses, beat)]!;
    return ((p.to - p.from) * this.perBeat) / p.divisions;
  }
}
