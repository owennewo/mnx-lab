/**
 * A stand-in for a real player and a real follower, to judge how the view feels when someone
 * speeds up, hesitates, stops or goes back (docs/play-along.md). Pure.
 *
 * `SimulatedPlayer` plucks the score's notes with human faults. `StandInTracker` hears only their
 * pitches and times: like any follower it is told the score, the bar and the tempo at the start
 * and nothing after. It is a small thing that behaves plausibly, not the follower to ship.
 */
import { barAt, tempoScaleAt, type Beat, type Estimate, type FollowNote, type FollowScore, type Place, type Start } from '../follow/contract.ts';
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
const total = (values: ArrayLike<number>) => { let sum = 0; for (let i = 0; i < values.length; i++) sum += values[i]!; return sum; };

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
    const { bars } = this.start.score;
    this.to = clamp((this.to ?? barAt(bars, this.last)) + by, 0, bars.length - 1);
    this.finished = false;
    this.doing = by < 0 ? 'Going back a bar' : 'Going on a bar';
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

/** Places in a beat the tracker tells apart. */
const GRID = 12;
export class StandInTracker {
  private readonly score: FollowScore;
  private readonly onsets: Onset[];
  private readonly barStarts: Set<number>;
  private readonly size: number;
  /** The probability of moving through each place, and of having stopped at it. */
  private moving: Float64Array;
  private readonly still: Float64Array;
  private heardAt: Float64Array;
  private readonly sinceNote: Float64Array;
  private readonly slack: Float64Array;
  private readonly due: Float64Array;
  private speed: number;
  private at: Beat;
  private lastHeard: number | null = null;
  private previous: { beat: Beat; time: number } | null = null;
  /** Notes are judged from here on. */
  private judged: Beat;
  private place: Beat;
  private readonly decided = new Set<string>();
  constructor(start: Start) {
    const { score } = start;
    this.score = score;
    this.onsets = onsetsOf(score);
    this.barStarts = new Set(score.bars.map(b => Math.round(b.from * GRID)));
    const size = this.size = Math.round(score.end * GRID) + 1;
    this.speed = (start.bpm / 60) * tempoScaleAt(score, start.from);
    this.moving = new Float64Array(size);
    this.still = new Float64Array(size);
    this.sinceNote = new Float64Array(size);
    this.slack = new Float64Array(size);
    this.due = new Float64Array(size);
    let k = -1;
    for (let x = 0; x < size; x++) {
      while (this.onsets[k + 1] && this.onsets[k + 1]!.beat * GRID <= x + 0.01) k++;
      const here = this.onsets[k], next = this.onsets[k + 1];
      this.sinceNote[x] = here ? x / GRID - here.beat : 0;
      this.slack[x] = 0.22 + (k > 0 ? 0.3 * (here!.beat - this.onsets[k - 1]!.beat) : 0);
      this.due[x] = Math.round(((next ?? here)?.beat ?? 0) * GRID);
    }
    const centre = Math.round(start.from * GRID);
    for (let i = -2; i <= 2; i++) this.still[clamp(centre + i, 0, size - 1)]! += [1, 3, 5, 3, 1][i + 2]! / 13;
    this.heardAt = Float64Array.from(this.still);
    this.at = this.place = start.from;
    this.judged = start.from - 0.01;
  }

  step(time: number, dt: number, plucks: readonly Pluck[]): Estimate {
    this.carryOn(time, dt);
    const notes: { id: string; result: 'heard' | 'missed' }[] = [];
    for (const pluck of plucks) for (const n of this.hear(pluck)) { this.decided.add(n.id); notes.push({ id: n.id, result: 'heard' }); }
    const places = this.places(), stopped = total(this.still), best = places[0];
    if (best && this.lastHeard !== null) {
      if (best.beat < this.place - 0.5) {
        // Gone back: what lies ahead is to be played again.
        for (const n of this.score.notes) if (n.beat > best.beat + 0.15) this.decided.delete(n.id);
        this.judged = best.beat - 0.3;
      } else if (best.beat > this.place + 1.5) this.judged = best.beat - 0.3;
      this.place = best.beat;
      if (stopped < 0.4 && best.probability > 0.5)
        for (const n of this.score.notes) {
          if (n.beat >= best.beat - 0.45) break;
          if (n.beat >= this.judged && !this.decided.has(n.id)) { this.decided.add(n.id); notes.push({ id: n.id, result: 'missed' }); }
        }
    }
    return { audioTime: time, phase: this.lastHeard === null ? 'waiting' : 'following', stopped, places, notes };
  }

  /** On at a steady pace; silence where a note was due counts towards having stopped at the last one. */
  private carryOn(time: number, dt: number) {
    const { size, moving, still } = this, shift = this.speed * dt * GRID, whole = Math.floor(shift), part = shift - whole;
    const next = new Float64Array(size);
    for (let x = 0; x < size; x++) {
      const p = moving[x]!;
      if (p < 1e-12) continue;
      next[Math.min(size - 1, x + whole)]! += p * (1 - part);
      next[Math.min(size - 1, x + whole + 1)]! += p * part;
    }
    const quiet = this.lastHeard === null ? 0 : (time - this.lastHeard) * this.speed, leak = 1 - Math.exp(-dt * 0.15);
    let sum = 0;
    for (let x = 0; x < size; x++) {
      const over = quiet - this.sinceNote[x]!, slack = this.slack[x]!;
      if (over > slack) next[x]! *= Math.exp(-dt * 7 * Math.min(1, (over - slack) / 0.4));
      sum += next[x]!;
    }
    for (let x = 0; x < size; x++) { still[x]! += sum * leak * this.heardAt[x]!; next[x]! *= 1 - leak; }
    this.moving = next;
    this.normalise();
  }

  /** Weigh every place by the notes just heard; returns those matched. */
  private hear(pluck: Pluck): readonly FollowNote[] {
    const { size, moving, still } = this, pitches = new Set(pluck.notes.map(n => n.midi)), stopped = total(still);
    const jump = new Float64Array(size), fits = new Float64Array(size).fill(0.04);
    let jumps = 0;
    for (const onset of this.onsets) {
      const centre = Math.round(onset.beat * GRID), away = onset.beat - this.at;
      const j = ((this.barStarts.has(centre) ? 6 : 1) / (1 + Math.abs(away) / 4)) * (away > 1 ? 0.25 : 1);
      jump[centre]! += j;
      jumps += j;
      const hits = onset.notes.filter(n => pitches.has(n.midi)).length;
      if (!hits) continue;
      const fit = 0.15 + (0.85 * hits * hits) / pitches.size / onset.notes.length;
      for (let i = -5; i <= 5; i++) if (centre + i >= 0 && centre + i < size) fits[centre + i]! += fit * Math.exp(-0.5 * (i / 1.5) ** 2);
    }
    // Starting again after a stop: at the last note, or the one that was due.
    const near = new Float64Array(size);
    for (let x = 0; x < size; x++) {
      const p = still[x]!;
      if (p <= 1e-9) continue;
      for (let i = -3; i <= 3; i++) {
        if (x + i >= 0 && x + i < size) near[x + i]! += p * 0.1;
        const y = this.due[x]! + i;
        if (y >= 0 && y < size) near[y]! += p * 0.15;
      }
    }
    for (let x = 0; x < size; x++) {
      moving[x] = (moving[x]! * 0.994 + ((0.006 * (1 - stopped) + 0.35 * stopped) * jump[x]!) / jumps + 0.6 * near[x]!) * fits[x]!;
      still[x]! *= 0.02;
    }
    this.normalise();
    this.heardAt = moving.map((p, x) => p + still[x]!);
    this.lastHeard = pluck.time;
    const place = this.places()[0];
    if (!place || place.probability <= 0.5) return [];
    const onset = this.onsets.reduce((a, b) => (Math.abs(b.beat - place.beat) < Math.abs(a.beat - place.beat) ? b : a));
    const hit = Math.abs(onset.beat - place.beat) < 0.3 ? onset.notes.filter(n => pitches.has(n.midi)) : [];
    if (!hit.length) return [];
    const before = this.previous, moved = before ? onset.beat - before.beat : 0;
    if (before && stopped < 0.5 && moved > 0 && moved < 2.1) {
      const now = clamp(moved / (pluck.time - before.time), this.speed * 0.5, this.speed * 1.8);
      this.speed = clamp(this.speed + (now - this.speed) * (1 - Math.exp(-moved * 0.55)), 0.35, 8);
    }
    this.previous = { beat: onset.beat, time: pluck.time };
    this.at = onset.beat;
    return hit;
  }

  private normalise() {
    const sum = total(this.moving) + total(this.still);
    if (!(sum > 0)) return;
    for (let x = 0; x < this.size; x++) { this.moving[x]! /= sum; this.still[x]! /= sum; }
  }

  /** The separate places it might be, likeliest first. */
  private places(): Place[] {
    const { size, moving, still } = this, at = (x: number) => moving[x]! + still[x]!, found: Place[] = [];
    let most = 0;
    for (let x = 0; x < size; x++) most = Math.max(most, at(x));
    let first = -1, quiet = 0;
    const close = (last: number) => {
      let probability = 0, mean = 0;
      for (let x = first; x <= last; x++) { probability += at(x); mean += at(x) * x; }
      if (probability > 0.04) {
        let sum = 0, from = first, to = last;
        for (let x = first; x <= last; x++) {
          const next = sum + at(x);
          if (sum < probability * 0.1 && next >= probability * 0.1) from = x;
          if (sum < probability * 0.9 && next >= probability * 0.9) to = x;
          sum = next;
        }
        found.push({ beat: mean / probability / GRID, from: from / GRID, to: to / GRID, probability, beatsPerSecond: this.speed });
      }
      first = -1;
    };
    for (let x = 0; x < size; x++) {
      if (at(x) > most * 0.03) { if (first < 0) first = x; quiet = 0; }
      else if (first >= 0 && ++quiet > 3) close(x);
    }
    if (first >= 0) close(size - 1);
    return found.sort((a, b) => b.probability - a.probability).slice(0, 4);
  }
}

/** What the player does when left alone: seconds to wait, then an action. */
const ROUTINE: readonly (readonly [number, PlayerAction])[] = [[5, 'faster'], [4.5, 'slower'], [1.5, 'slower'], [4.5, 'steady'], [4, 'hesitate'],
  [4.5, 'wrong'], [5, 'stop'], [3.5, 'carry'], [5, 'back'], [6, 'stop'], [3, 'back'], [5, 'steady']];

/** The two of them on one clock. */
export class Rehearsal {
  readonly player: SimulatedPlayer;
  /** Working through the routine by itself. */
  auto = true;
  private readonly tracker: StandInTracker;
  private queue: Pluck[] = [];
  private tracked = 0;
  private turn = 0;
  private nextAt = ROUTINE[0]![0];
  constructor(start: Start, random?: () => number, private readonly delay = 0.06) {
    this.player = new SimulatedPlayer(start, random);
    this.tracker = new StandInTracker(start);
  }
  /** Take over from the routine. */
  act(action: PlayerAction) { this.auto = false; this.player.act(action); }
  /** Go to another bar, playing or not as before; nobody tells the tracker. */
  step(bars: number) { this.auto = false; this.player.step(bars); }
  /** Hand back to it. */
  demo(now: number) {
    this.auto = true;
    this.nextAt = now + 2;
    if (this.player.halted) this.player.act('carry');
  }
  /** `ahead`: how early a pluck is announced, so its sound can leave on time. */
  tick(now: number, ahead: number, onPluck: (pluck: Pluck) => void, onEstimate: (estimate: Estimate) => void) {
    if (this.auto && now >= this.nextAt && !this.player.busy) {
      this.player.act(ROUTINE[this.turn]![1]);
      this.turn = (this.turn + 1) % ROUTINE.length;
      this.nextAt = now + ROUTINE[this.turn]![0];
    }
    this.player.advance(now + ahead, pluck => { this.queue.push(pluck); onPluck(pluck); });
    const dt = 1 / 30;
    while (this.tracked + dt <= now - this.delay) {
      this.tracked += dt;
      const heard = this.queue.filter(p => p.time <= this.tracked);
      this.queue = this.queue.filter(p => p.time > this.tracked);
      onEstimate(this.tracker.step(this.tracked, dt, heard));
    }
  }
}
