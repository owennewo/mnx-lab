/**
 * Turns estimates that jump about into one smooth cursor (docs/play-along.md). Pure.
 *
 * Corrections bend the cursor's speed, never its position, so it glides; it changes place only
 * when another candidate stays clearly ahead for a moment, and then it fades out in one place and
 * in at the other. A follower that is certain (a player that knows where it is) is simply shown.
 */
import type { Beat, Estimate } from '../follow/contract.ts';
import { clamp } from './layout.ts';

export interface Ghost { beat: Beat; alpha: number }
const toward = (dt: number, tau: number) => 1 - Math.exp(-dt / tau);
/** An estimate older than this is not carried any further forward. */
const LONGEST_PREDICTION = 0.6;
/** Setting off, the player is already ahead by the time it is known: for this long (seconds) the cursor may hurry to them. */
const SETTING_OFF = 0.5;
/** The tempo is known to about this share, so the band widens by it as an estimate is carried forward. */
const TEMPO_DOUBT = 0.15;

export class CursorMotion {
  beat: Beat = 0;
  /** Beats per second. */
  speed = 0;
  /** How far the player may be behind and ahead of the cursor, in beats. */
  back = 0;
  ahead = 0;
  /** 0: sure of the place; 1: no idea. */
  doubt = 0;
  /** How sure it is that they have stopped, eased, and for how many seconds it has been. */
  stopped = 0;
  stoppedFor = 0;
  /** The first note is still to come. */
  waiting = true;
  alpha = 1;
  /** The place it has just left, fading out. */
  leaving: Ghost | null = null;
  /** Other places the player may be. */
  ghosts: Ghost[] = [];
  /** It changed place in the last frame. */
  jumped = false;
  private rival = 0;
  /** Seconds left of setting off. */
  private hurry = 0;
  private latest: Estimate | null = null;
  private seen = new Map<Ghost, number>();

  constructor(beat: Beat = 0) { this.reset(beat); }
  reset(beat: Beat) {
    this.beat = beat;
    this.speed = this.back = this.ahead = this.doubt = this.stopped = this.stoppedFor = this.rival = this.hurry = 0;
    this.waiting = true;
    this.alpha = 1;
    this.leaving = null;
    this.ghosts = [];
    this.seen.clear();
    this.latest = null;
    this.jumped = false;
  }
  receive(estimate: Estimate) { this.latest = estimate; }

  private jump(beat: Beat, speed: number) {
    this.leaving = { beat: this.beat, alpha: this.alpha };
    this.alpha = 0;
    this.jumped = true;
    this.beat = beat;
    this.speed = speed;
  }

  frame(now: number, dt: number) {
    this.jumped = false;
    const e = this.latest;
    if (!e || !e.places.length) return;
    const waiting = e.phase === 'waiting';
    this.hurry = (this.waiting && !waiting) || (this.stoppedFor > 0.3 && e.stopped < 0.3) ? SETTING_OFF : Math.max(0, this.hurry - dt);
    this.waiting = waiting;
    const age = clamp(now - e.audioTime, 0, LONGEST_PREDICTION);
    // There is always a little doubt that they have stopped, and heeding it would leave the cursor behind.
    const going = 1 - clamp((e.stopped - 0.1) / 0.8, 0, 1);
    const places = e.places.map(p => ({ ...p, now: p.beat + p.beatsPerSecond * age * going }));
    this.stopped += (e.stopped - this.stopped) * toward(dt, 0.12);
    this.stoppedFor = this.stopped > 0.5 && !this.waiting ? this.stoppedFor + dt : 0;
    const best = places[0]!;

    if (places.length === 1 && best.probability >= 1 && best.to - best.from <= 0) {
      // Certain: no smoothing, which could only make it late.
      const moved = best.now - this.beat;
      if (moved < -0.05 || moved > 1) this.jump(best.now, best.beatsPerSecond);
      this.beat = best.now;
      this.speed = best.beatsPerSecond * (1 - e.stopped);
      this.back = this.ahead = this.doubt = this.rival = 0;
      this.settle(dt, []);
      return;
    }

    const away = (p: { now: number }) => Math.abs(p.now - this.beat);
    let main: (typeof places)[number] | null = places.reduce((a, p) => (away(p) < away(a) ? p : a));
    if (away(main) > Math.max(1.2, main.to - main.from)) main = null;
    // When the player stops, the likeliest place is the last note played, just behind. That is a halt, not a move.
    const lead = this.beat - best.now;
    if (e.stopped > 0.4 && lead > 0 && lead < 4) main = best;
    const held = main?.probability ?? 0;
    this.rival = best !== main && best.probability > held + 0.2 ? this.rival + dt : 0;
    if (this.rival > (held < 0.08 ? 0.1 : 0.25)) {
      if (away(best) > 1) this.jump(best.now, best.beatsPerSecond * (1 - e.stopped));
      main = best;
      this.rival = 0;
    }
    if (main) {
      const error = main.now - this.beat, halt = this.stopped > 0.5, hurry = this.hurry > 0;
      // It moves backwards only to settle on the last note after a stop.
      const want = halt ? (this.stoppedFor > 0.7 || error > 0 ? error * 4 : 0) : main.beatsPerSecond * going + error * (hurry ? 12 : 3);
      this.speed += (clamp(want, halt ? -3 : 0, main.beatsPerSecond * 1.9 + (hurry ? 20 : 0.3)) - this.speed) * toward(dt, hurry ? 0.03 : 0.09);
      const k = toward(dt, 0.2);
      // The band is where the player may be, wherever the cursor has got to. Before the first note is heard they may already have begun.
      const carried = main.beatsPerSecond * age, more = carried * going * TEMPO_DOUBT;
      const back = main.now - main.from - (e.stopped < 0.5 ? carried : 0) + more - error, ahead = main.to - main.beat + more + error + (waiting ? carried * (1 - going) : 0);
      const ease = (from: number, to: number) => (Math.max(0, to) - from) * (hurry && to > from ? toward(dt, 0.04) : k);
      this.back += ease(this.back, back);
      this.ahead += ease(this.ahead, ahead);
      const doubt = clamp((main.to - main.from - 0.4) / 1.5, 0, 0.7) + clamp((0.9 - main.probability) * 0.7, 0, 0.6);
      this.doubt = clamp(this.doubt + (doubt - this.doubt) * k, 0, 1);
    } else {
      this.speed *= 1 - toward(dt, 0.3);
      this.doubt += (1 - this.doubt) * toward(dt, 0.2);
    }
    this.beat += this.speed * dt;
    this.settle(dt, places.filter(p => p !== main && p.probability > 0.07));
  }

  /** Fades: the cursor in, the place it left out, and the other candidates in and out, so nothing blinks. */
  private settle(dt: number, others: readonly { now: number; probability: number }[]) {
    this.alpha += (1 - this.alpha) * toward(dt, 0.09);
    if (this.leaving && (this.leaving.alpha *= Math.exp(-dt / 0.12)) < 0.02) this.leaving = null;
    this.seen.clear();
    for (const p of others) {
      let ghost = this.ghosts.find(g => Math.abs(g.beat - p.now) < 1);
      if (ghost) ghost.beat += (p.now - ghost.beat) * toward(dt, 0.1);
      else this.ghosts.push((ghost = { beat: p.now, alpha: 0 }));
      this.seen.set(ghost, p.probability);
    }
    this.ghosts = this.ghosts.filter(g => {
      g.alpha += ((this.seen.get(g) ?? 0) - g.alpha) * toward(dt, 0.18);
      return g.alpha > 0.015 && Math.abs(g.beat - this.beat) > 0.8;
    });
  }
}
