/**
 * A stand-in for a real player and the listener between them and the follower, to judge the
 * following and how it feels before a microphone is involved (docs/play-along.md). Pure.
 *
 * `SimulatedPlayer` plucks the score's notes with human faults. `Rehearsal` passes them to a
 * follower as a listener would: late, as pitches and times, and with some never heard. The
 * follower is the real one, and is told nothing else.
 */
import { barAt, tempoScaleAt, type Beat, type FollowNote, type FollowScore, type HeardNote, type Listening, type Start } from '../follow/contract.ts';
import { clamp } from './layout.ts';

export type PlayerAction = 'faster' | 'slower' | 'steady' | 'hesitate' | 'wrong' | 'stop' | 'carry' | 'back';
export interface Pluck { readonly time: number; readonly notes: readonly { readonly midi: number; readonly seconds: number; readonly loud: number }[] }
interface Onset { readonly beat: Beat; readonly notes: readonly FollowNote[] }

function onsetsOf(score: FollowScore): Onset[] {
  const onsets: { beat: Beat; notes: FollowNote[] }[] = [];
  for (const n of score.notes) {
    const last = onsets.at(-1);
    if (last && Math.abs(last.beat - n.beat) < 0.02) last.notes.push(n);
    else onsets.push({ beat: n.beat, notes: [n] });
  }
  return onsets;
}

export class SimulatedPlayer {
  /** What it is doing, for the page to say. */
  doing = 'Steady';
  halted = false;
  finished = false;
  private readonly onsets: Onset[];
  private next = 0;
  private beat = 0;
  private time = 0;
  private pace = 1;
  private goal = 1;
  private wrong = 0;
  private wait = 0;
  private hesitating = false;
  /** The bar it is about to go to. */
  private to: number | null = null;
  private then: (() => void) | null = null;
  private readonly trail: number[] = [];
  constructor(private readonly start: Start, private readonly random: () => number = Math.random) {
    this.onsets = onsetsOf(start.score);
    this.go(start.from);
    // A moment to get the hands in place.
    this.beat = start.from - 0.8;
  }
  get busy() { return this.then !== null; }
  private go(beat: Beat) {
    this.beat = beat;
    const at = this.onsets.findIndex(o => o.beat >= beat - 0.01);
    this.next = at < 0 ? this.onsets.length : at;
  }
  private get last(): Beat { return this.onsets[Math.max(0, this.next - 1)]?.beat ?? 0; }
  private readonly arrive = () => {
    if (this.to !== null) this.go(this.start.score.bars[this.to]!.from);
    this.to = null;
  };
  /** The bar it will play next, when that is not simply where it is. */
  get heading(): number | null { return this.to; }
  /** Go back or on by whole bars, playing or stopped as it was. */
  step(by: number) {
    this.goTo((this.to ?? barAt(this.start.score.bars, this.last)) + by);
    this.doing = by < 0 ? 'Going back a bar' : 'Going on a bar';
  }
  /** To any bar, by its place in the performance, in the same way. */
  goTo(bar: number) {
    const { bars } = this.start.score;
    this.to = clamp(bar, 0, bars.length - 1);
    this.finished = false;
    this.doing = 'Going to another bar';
    this.wait = 0.4;
    this.then = this.arrive;
  }
  act(action: PlayerAction) {
    switch (action) {
      case 'faster': this.goal = Math.min(1.7, this.goal * 1.3); this.doing = 'Speeding up'; break;
      case 'slower': this.goal = Math.max(0.5, this.goal / 1.3); this.doing = 'Slowing down'; break;
      case 'steady': this.goal = 1; this.doing = 'Back to the set tempo'; break;
      case 'hesitate': this.hesitating = true; this.doing = 'Hesitating before a note'; break;
      case 'wrong': this.wrong = 3; this.doing = 'Playing three wrong notes'; break;
      case 'stop': this.halted = true; this.doing = 'Stopped'; break;
      case 'carry': 
        this.halted = false; this.wait = 0; this.then = null;
        if (this.to === null) { this.go(this.last); this.doing = 'Carrying on from the last note'; }
        else { this.arrive(); this.doing = 'Carrying on from another bar'; }
        break;
      case 'back': this.halted = false; this.step(-1); break;
    }
  }
  /** Play on to a time, plucking as it goes. */
  advance(to: number, pluck: (event: Pluck) => void) {
    const step = 0.004, { score, bpm } = this.start;
    while (this.time + step <= to && !this.finished) {
      this.time += step;
      if (this.wait > 0 && !this.halted) {
        this.wait -= step;
        if (this.wait <= 0 && this.then) { this.then(); this.then = null; }
      } else if (!this.halted) {
        this.pace += ((this.goal - this.pace) * step) / 0.6;
        const speed = (bpm / 60) * this.pace * tempoScaleAt(score, Math.max(0, this.beat));
        this.beat += speed * step;
        const onset = this.onsets[this.next];
        if (onset && this.beat >= onset.beat) {
          if (this.hesitating) { this.hesitating = false; this.wait = 0.8; this.beat = onset.beat - 0.001; }
          else {
            this.next++;
            const off = this.wrong ? [1, -1, 2][--this.wrong]! : 0;
            const top = Math.max(...onset.notes.map(n => n.midi));
            pluck({
              time: this.time + (this.random() - 0.5) * 0.03,
              notes: onset.notes.map(n => ({ midi: n.midi + off, seconds: n.duration / speed, loud: n.midi === top ? 0.45 : 0.3 })),
            });
          }
        }
        if (this.beat >= score.end) { this.finished = true; this.doing = 'Finished'; }
      }
      this.trail.push(this.time, this.beat);
      if (this.trail.length > 800) this.trail.splice(0, 400);
    }
  }
  /** Where it truly was at a time a moment ago, for the tracker view only. */
  at(time: number): Beat {
    for (let i = this.trail.length - 2; i >= 0; i -= 2) if (this.trail[i]! <= time) return this.trail[i + 1]!;
    return this.trail[1] ?? this.beat;
  }
}

/**
 * What a listener would make of the plucks: pitches and times and nothing else, some of them
 * never heard. The delay is what a microphone and a transcriber are expected to take.
 */
export const LISTENER = { delay: 0.4, unheard: 0.1 };
/** Seconds between its reports. */
const EVERY = 0.05;

/** What the player does when left alone: seconds to wait, then an action. */
const ROUTINE: readonly (readonly [number, PlayerAction])[] = [[5, 'faster'], [4.5, 'slower'], [1.5, 'slower'], [4.5, 'steady'], [4, 'hesitate'],
  [4.5, 'wrong'], [5, 'stop'], [3.5, 'carry'], [5, 'back'], [6, 'stop'], [3, 'back'], [5, 'steady']];

/** The player on a clock, with the follower listening. */
export class Rehearsal {
  readonly player: SimulatedPlayer;
  /** Working through the routine by itself. */
  auto = true;
  private queue: HeardNote[] = [];
  /** Up to when the follower has been told what was heard. */
  private told = 0;
  private ended = 0;
  private turn = 0;
  private nextAt = ROUTINE[0]![0];
  constructor(start: Start, private readonly follower: Listening, private readonly random: () => number = Math.random, private readonly listener = LISTENER) {
    this.player = new SimulatedPlayer(start, random);
  }
  /** Take over from the routine. */
  act(action: PlayerAction) { this.auto = false; this.player.act(action); }
  /** Go to another bar, playing or not as before; nobody tells the follower. */
  step(bars: number) { this.auto = false; this.player.step(bars); }
  goTo(bar: number) { this.auto = false; this.player.goTo(bar); }
  /** Hand back to it. */
  demo(now: number) {
    this.auto = true;
    this.nextAt = now + 2;
    if (this.player.halted) this.player.act('carry');
  }
  /** The player has finished, and the follower has heard the end. */
  get over() { return this.player.finished && this.told >= this.ended; }
  /** `ahead`: how early a pluck is announced, so its sound can leave on time. */
  tick(now: number, ahead: number, onPluck: (pluck: Pluck) => void) {
    if (this.auto && now >= this.nextAt && !this.player.busy) {
      this.player.act(ROUTINE[this.turn]![1]);
      this.turn = (this.turn + 1) % ROUTINE.length;
      this.nextAt = now + ROUTINE[this.turn]![0];
    }
    if (!this.player.finished) this.ended = now + ahead;
    this.player.advance(now + ahead, pluck => {
      for (const { midi } of pluck.notes) if (this.random() >= this.listener.unheard) this.queue.push({ time: pluck.time, midi });
      onPluck(pluck);
    });
    const until = now - this.listener.delay;
    if (until < this.told + EVERY) return;
    this.told = until;
    this.follower.hear(until, this.queue.filter(n => n.time < until));
    this.queue = this.queue.filter(n => n.time >= until);
  }
}
