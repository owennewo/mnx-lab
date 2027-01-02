/**
 * The target beat of a take (docs/play-along.md, The target beat): it leads at the tempo chosen, holds steady while the
 * player is a little off it, goes quiet when they are lost, and comes back at a bar line where they are. Pure.
 *
 * It is no part of the follower, which is never told of it. It compares when the notes heard were played with when
 * it had them due. Silence says nothing either way, so the beat is given the benefit of the doubt for two beats; only
 * notes heard somewhere else, and agreeing with each other, count as being off it.
 *
 * Inside, a place is counted in beats of the opening tempo (`even`), so that the beat is a straight line in time whatever the
 * score's tempo does.
 */
import { tempoScaleAt, type Beat, type Estimate, type FollowScore, type HeardNote } from '../follow/contract.ts';

/** In beats as they are counted (a dotted quarter in 6/8), unless it says otherwise. */
export const TARGET = {
  /** On the beat within this; and, having been off it, again within this. */
  on: 0.5, back: 0.35,
  /** Lost at half a bar, but never at less than one beat or more than two. */
  lost: { least: 1, most: 2 },
  /** With nothing struck at all, not even a muffled string, this long after a note was due is a stop, if another has been due since, by this many seconds. Never less than so many seconds. */
  still: 1, another: 0.3, leastStill: 0.8, /** And where they were ahead, this long after the beat has caught up with them. */ caught: 0.5,
  /** Nothing made out for this long is one too; twice that when something is struck or heard, if not what is written. */
  silence: 2, /** And never less than this, in seconds. */ leastSilence: 1.2,
  /** A note this late may have gone unheard. */
  unheard: 0.5,
  /** Two notes this close in how far off they are agree. */
  agree: 0.3,
  /** Back at the tempo: for a bar, between these many beats, within this share of it; stricter when the beat never stopped, or it would give way to somebody dragging. */
  steady: { least: 2, most: 4, lost: 0.1, late: 0.05 },
  /** Their own tempo is said when it is this far from the one aimed for over a bar, until it is this near. */
  pace: { said: 0.12, unsaid: 0.07 },
  /** Either side of where they are, the band. */
  band: 0.28,
};
/** Seconds the beat must be known ahead, for the tick to be sent in time; that a beat takes to fade; and that a correction takes to settle. */
const NOTICE = 0.35, FADE = 0.35, SETTLE = 0.2;
/** Notes this close together (seconds) were struck together. */
const TOGETHER = 0.09;

/** The last that is so of items in order, or the first. */
function latest<T>(items: readonly T[], so: (item: T) => boolean): T {
  let lo = 0, hi = items.length - 1;
  while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (so(items[mid]!)) lo = mid; else hi = mid - 1; }
  return items[lo]!;
}

export type Mood = 'on' | 'off' | 'quiet';
/** What a view draws. */
export interface TargetPicture {
  /** The beat, and how solid it is: null once it has faded. */
  line: Beat | null;
  alpha: number;
  mood: Mood;
  /** Where the player is by the beat's own measure; null when it is quiet, and the follower says. */
  you: Beat | null;
  /** How far behind the beat they are, in counted beats; ahead is negative. */
  gap: number;
  /** The band back to the last note heard, while notes go unheard; else null. */
  since: Beat | null;
  /** While it is quiet, the bar line the beat will come back at, and how nearly they have earned it, 0 to 1. */
  due: Beat | null;
  ready: number;
  /** How fast they play against the tempo aimed for, where that is clearly faster or slower (1.25: a quarter faster); else null. */
  pace: number | null;
}
/** Which way they are off, for the score to say where they are looking; null when there is nothing to put right. */
export function targetWord({ mood, gap, pace }: TargetPicture): string | null {
  return mood === 'off' ? (gap < 0 ? 'ahead' : 'behind') : mood === 'quiet' && pace !== null ? (pace > 1 ? 'too fast' : 'too slow') : null;
}
interface Strike { readonly at: number; readonly even: number; readonly off: number }

export class TargetBeat {
  readonly picture: TargetPicture = { line: null, alpha: 0, mood: 'quiet', you: null, gap: 0, since: null, due: null, ready: 0, pace: null };
  /** Beats of the opening tempo a second. */
  private readonly pace: number;
  /** Where the tempo changes, both ways of counting. */
  private readonly turns: { beat: Beat; even: number; scale: number }[] = [];
  private readonly beatOf: Map<string, Beat>;
  /** Everything that can be heard, in order, and its pitches. */
  private readonly onsets: { beat: Beat; even: number; pitches: Set<number> }[] = [];
  private readonly ends: { from: number; to: number };
  /** The page's time at which the beat is at `even` 0; null before it has ever led. */
  private zero: number | null = null;
  private leading = false;
  /** When it went quiet. */
  private left = -Infinity;
  private joined = -Infinity;
  /** How late they are, in seconds: as last told, and as shown. */
  private late = 0;
  private shown = 0;
  private offBeat = false;
  /** The last note that counted: where, and when. */
  private last: { even: number; at: number } | null = null;
  /** The last struck, by the follower's places. */
  private strikes: Strike[] = [];
  /** Struck together, as heard: pitches, whatever the follower makes of them. */
  private sounds: { at: number; pitches: number[] }[] = [];
  /** When something was last struck, whatever it was; null when nobody listens for that. */
  private struckAt: number | null = null;
  /** Since then: where that was, and the next two notes due after it. */
  private silence: { from: number; led: boolean; here: number; first: number; second: number } | null = null;
  /** Until when what the follower says, just after a silence, is checked against what the beat had due. */
  private doubting = -Infinity;
  /** Playing at the tempo since. */
  private run: Strike[] = [];
  /** Where and when it will come back: `zero` as it will be. */
  private coming: { even: number; zero: number } | null = null;
  private heardTo = -Infinity;
  /** The last frame: what is heard is always from a while before it. */
  private clock = -Infinity;

  /** `loop`: the score is played round and round. */
  constructor(private readonly score: FollowScore, private readonly pulses: readonly { readonly from: Beat; readonly to: Beat }[], private readonly from: Beat, bpm: number, private readonly loop = false) {
    this.pace = bpm / 60;
    let even = 0, beat = 0, scale = 1;
    this.turns.push({ beat, even, scale });
    for (const t of score.tempo) { even += (t.beat - beat) / scale; ({ beat, scale } = t); this.turns.push({ beat, even, scale }); }
    this.beatOf = new Map(score.notes.map(n => [n.id, n.beat]));
    for (const n of score.notes) {
      if (n.faint) continue;
      const before = this.onsets.at(-1);
      if (before && n.beat - before.beat < 0.02) before.pitches.add(n.midi); else this.onsets.push({ beat: n.beat, even: this.even(n.beat), pitches: new Set([n.midi]) });
    }
    this.ends = { from: this.even(score.bars[0]?.from ?? 0), to: this.even(score.end) };
  }
  private even(beat: Beat): number { const t = latest(this.turns, x => x.beat <= beat + 1e-9); return t.even + (beat - t.beat) / t.scale; }
  /** Back again; round a loop as often as it takes. */
  private beat(even: number): Beat {
    even = this.inside(even);
    const t = latest(this.turns, x => x.even <= even + 1e-9);
    return t.beat + (even - t.even) * t.scale;
  }
  private get round() { return this.ends.to - this.ends.from; }
  private inside(even: number) { return this.loop && this.round > 0 ? even - Math.floor((even - this.ends.from) / this.round + 1e-9) * this.round : even; }
  /** In a loop, the playing of it that puts a place nearest another. */
  private nearest(even: number, to: number) { return this.loop && this.round > 0 ? even + Math.round((to - even) / this.round) * this.round : even; }
  /** One counted beat there, in beats of the opening tempo. */
  private pulse(even: number): number {
    const beat = this.beat(even), p = latest(this.pulses, x => x.from <= beat + 1e-6);
    return (p.to - p.from) / tempoScaleAt(this.score, beat);
  }
  private bar(even: number) { const beat = this.beat(even); return latest(this.score.bars, b => b.from <= beat + 1e-6); }
  private at(time: number, zero = this.zero!) { return (time - zero) * this.pace; }

  /** The count is over, or will be, at this time: the beat starts there, whether or not anybody does. */
  begin(time: number) {
    this.zero = time - this.even(this.from) / this.pace;
    this.leading = true;
    this.joined = time;
    this.last = null;
    this.late = this.shown = 0;
  }
  get leads() { return this.leading; }

  /** What the follower says, and what was heard, on the clock the beat is counted by. `plucks`: when anything at all was struck, where that is listened for. */
  hear(estimate: Estimate, heard: readonly HeardNote[], plucks?: readonly number[]) {
    if (plucks) this.struckAt = Math.max(this.struckAt ?? -Infinity, ...plucks, ...heard.map(n => n.time));
    const now = this.heardTo = estimate.audioTime;
    for (const n of [...heard].sort((a, b) => a.time - b.time)) {
      const before = this.sounds.at(-1);
      if (before && n.time - before.at < TOGETHER) before.pitches.push(n.midi); else this.sounds.push({ at: n.time, pitches: [n.midi] });
    }
    if (this.sounds.length > 6) this.sounds.splice(0, this.sounds.length - 6);
    const struck: Strike[] = [];
    for (const { id, at } of estimate.notes) {
      const beat = this.beatOf.get(id);
      if (at === undefined || beat === undefined) continue;
      const before = struck.at(-1) ?? this.strikes.at(-1), even = this.nearest(this.even(beat), before ? before.even + (at - before.at) * this.pace : this.zero === null ? 0 : this.at(at));
      struck.push({ at, even, off: this.zero === null ? 0 : at - this.zero - even / this.pace });
    }
    struck.sort((a, b) => a.at - b.at || a.even - b.even);
    for (const s of struck) this.strike(s);
    if (this.leading) this.judge(now);
    else if (this.run.length && now - this.run.at(-1)!.at > (this.nextDue(this.run.at(-1)!.even) - this.run.at(-1)!.even + 1.5 * this.pulse(this.run.at(-1)!.even)) / this.pace) this.run = [];
    if (!this.leading && this.still(now)) this.run = [];
    this.plan(now);
  }
  private strike(s: Strike) {
    const before = this.strikes.at(-1);
    if (before && Math.abs(before.even - s.even) < 0.02 && s.at - before.at < 0.4) return;
    this.strikes.push(s);
    if (this.strikes.length > 6) this.strikes.shift();
    const last = this.run.at(-1), off = last && (s.at - last.at) * this.pace - (s.even - last.even);
    if (last && (s.even <= last.even || Math.abs(off!) > 0.4 * this.pulse(s.even))) this.run = [];
    this.run.push(s);
  }
  /** Where the next note that can be heard is due after a place; the end where there is none. */
  private nextDue(even: number): number {
    const at = this.inside(even), next = this.onsets.find(o => o.even > at + 0.02);
    return next ? even + next.even - at : this.loop && this.onsets.length ? even + this.onsets[0]!.even + this.round - at : Infinity;
  }
  /** How late what was heard is, taken as the notes the beat had due about then; null when it is not those. */
  private fits({ at, pitches }: { at: number; pitches: number[] }): number | null {
    const place = this.at(at - this.late), near = TARGET.on * this.pulse(place);
    let best: number | null = null;
    for (const o of this.onsets) {
      const off = place - this.nearest(o.even, place);
      if (Math.abs(off) < near && pitches.some(p => o.pitches.has(p)) && (best === null || Math.abs(off) < Math.abs(best))) best = off;
    }
    return best === null ? null : best / this.pace + this.late;
  }
  /** Leading: how far off it they are, and whether they are lost. */
  private judge(now: number) {
    const mine = this.strikes.filter(s => s.at >= this.joined - 0.5), place = this.at(now), pulse = this.pulse(place), beat = pulse / this.pace;
    const sounds = this.sounds.filter(s => s.at >= this.joined - 0.5 && s.at > now - 4 * beat).slice(-3);
    const due = () => this.nextDue(this.last?.even ?? this.even(this.from) - 0.03), overdue = () => now - this.zero! - this.late - due() / this.pace;
    const fresh = mine.at(-1);
    if (fresh && (!this.last || fresh.at > this.last.at)) {
      // Something at last: the follower may have drifted back meanwhile, so what the beat had due is asked first.
      const silent = fresh.at - this.zero! - this.late - due() / this.pace;
      if (silent > TARGET.unheard * beat && now > this.doubting) this.doubting = fresh.at + 4 * beat;
      const fitting = sounds.flatMap(s => this.fits(s) ?? []), mean = (a: number[]) => a.reduce((x, y) => x + y, 0) / a.length;
      const before = mine.at(-2), agreed = before && Math.abs(before.off - fresh.off) < TARGET.agree * beat;
      if (now < this.doubting && Math.abs(fresh.off - this.late) > TARGET.on * beat) {
        if (fitting.length >= 2 && fitting.length >= sounds.length - 1) { this.late = mean(fitting); this.last = { even: this.at(fresh.at - this.late), at: fresh.at }; }
        else if (sounds.length >= 3 && agreed) { this.late = (before.off + fresh.off) / 2; this.last = fresh; }
      } else if (agreed) { this.late = (before.off + fresh.off) / 2; this.last = fresh; }
      // One alone is believed only where it was due.
      else if (Math.abs(fresh.off - this.late) < TARGET.on * beat) this.last = fresh;
    }
    const half = this.length(this.bar(place)) / 2 / pulse, lost = Math.min(TARGET.lost.most, Math.max(TARGET.lost.least, half));
    const noisy = Math.max(this.struckAt ?? -Infinity, this.sounds.at(-1)?.at ?? -Infinity) > (this.last?.at ?? this.joined) + 0.2, wait = Math.max(TARGET.leastSilence, TARGET.silence * beat) * (noisy ? 2 : 1);
    if (Math.abs(this.late) >= lost * beat - 1e-3 || overdue() > wait || this.still(now)) this.leave(now);
  }
  /** Notes have been due, and not one string was struck: they have stopped. */
  private still(now: number): boolean {
    if (this.struckAt === null) return false;
    // By the beat while it leads, and by their own playing while it waits.
    const last = this.run.at(-1);
    if (!this.leading && !last) return false;
    const from = Math.max(this.struckAt, this.leading ? this.joined - 0.05 : last!.at);
    if (this.silence?.from !== from || this.silence.led !== this.leading) {
      const here = this.leading ? this.at(from - this.late) : last!.even + (from - last!.at) * this.pace, first = this.nextDue(here + 0.2 * this.pulse(here));
      this.silence = { from, led: this.leading, here, first, second: this.nextDue(first) };
    }
    const { here, first, second } = this.silence, place = here + (now - from) * this.pace, beat = this.pulse(here);
    // Ahead of the beat, they may be letting it catch up: the band stands where they stopped until it has.
    if (this.leading && this.at(from) < here && place - first > TARGET.another * this.pace) {
      const line = this.at(now);
      this.late = Math.min(0, line - first) / this.pace;
      if (line - first < TARGET.caught * beat) return false;
    }
    return place - first > Math.max(TARGET.still * beat, TARGET.leastStill * this.pace) && place - second > TARGET.another * this.pace;
  }
  private length(bar: { from: Beat; to: Beat }) { return this.even(bar.to) - this.even(bar.from); }
  private leave(now: number) {
    this.leading = false;
    this.left = now;
    this.coming = null;
    this.doubting = -Infinity;
    // Playing on at the tempo already counts, if it was only the place that was wrong.
    this.run = this.run.filter(s => now - s.at < 2 * this.pulse(s.even) / this.pace);
  }
  /** Whether they have kept the tempo long enough for the beat to come to them, and at which bar line. */
  private plan(now: number) {
    const { run, coming } = this, last = run.at(-1), soon = Math.max(now, this.clock) + NOTICE;
    // So near that its tick has been sent: it comes.
    if (coming && !(this.leading && !this.offBeat) && coming.zero + coming.even / this.pace <= soon) return;
    this.coming = null;
    this.picture.ready = 0;
    if (!last) this.picture.pace = null;
    if (!last || (this.leading && !this.offBeat)) return;
    const pulse = this.pulse(last.even), want = Math.min(TARGET.steady.most * pulse, Math.max(TARGET.steady.least * pulse, this.length(this.bar(last.even))));
    const window = run.filter(s => s.even > last.even - want - 0.05), first = window[0]!, span = last.even - first.even;
    this.picture.ready = Math.min(1, span / (0.85 * want));
    if (window.length < 3 || span < pulse) return;
    // The straight line through them: seconds for each beat of the opening tempo, against the seconds it should be.
    const n = window.length, mx = window.reduce((a, s) => a + s.even, 0) / n, my = window.reduce((a, s) => a + s.at, 0) / n;
    const slope = window.reduce((a, s) => a + (s.even - mx) * (s.at - my), 0) / window.reduce((a, s) => a + (s.even - mx) ** 2, 0) * this.pace;
    if (slope > 0 && span >= 0.85 * want) this.picture.pace = Math.abs(Math.log(slope)) > (this.picture.pace === null ? TARGET.pace.said : TARGET.pace.unsaid) ? 1 / slope : null;
    if (!(slope > 0) || Math.abs(Math.log(slope)) > (this.leading ? TARGET.steady.late : TARGET.steady.lost)) { this.picture.ready = 0; return; }
    const late = window.slice(-4), zero = late.reduce((a, s) => a + s.at - s.even / this.pace, 0) / late.length;
    // The first bar line they will have earned it by, with time to sound the tick.
    const from = Math.max(first.even + 0.85 * want, this.at(soon, zero)), even = this.nextBar(from);
    if (even !== null) this.coming = { even, zero };
  }
  private nextBar(even: number): number | null {
    const at = this.inside(even), bar = this.score.bars.find(b => this.even(b.from) >= at - 1e-6);
    return bar ? even + this.even(bar.from) - at : this.loop ? even + this.ends.to - at : null;
  }

  frame(now: number, dt: number) {
    this.clock = now;
    const { picture: p, coming } = this;
    if (coming && now >= coming.zero + coming.even / this.pace) {
      // Led until now, it changes place, so it fades in there.
      if (this.leading) p.alpha = 0;
      this.zero = coming.zero;
      this.leading = true;
      this.joined = now;
      this.late = 0;
      if (this.picture.you === null) this.shown = 0;
      this.offBeat = false;
      this.last = this.run.at(-1) ?? null;
      this.strikes = [];
      this.sounds = [];
      this.coming = null;
      p.pace = null;
    }
    // While it is being counted in, it stands where it will start.
    const line = this.zero === null ? null : this.leading && now < this.joined ? this.even(this.from) : this.at(now);
    // The last bar has been played: nothing is left to lead.
    if (this.leading && !this.loop && line! > this.ends.to) { this.leading = false; this.left = -Infinity; }
    this.shown += (this.late - this.shown) * (1 - Math.exp(-dt / SETTLE));
    const ease = this.leading ? 1 : Math.max(0, 1 - (now - this.left) / FADE);
    p.alpha = this.leading ? Math.min(1, Math.max(p.alpha, 0.2) + dt / FADE) : ease;
    const showing = line !== null && p.alpha > 0 && line >= this.ends.from - 1e-6 && (this.loop || line <= this.ends.to);
    p.line = showing ? this.beat(line) : null;
    p.due = !this.leading && this.coming ? this.beat(this.coming.even) : null;
    if (!this.leading) { p.mood = 'quiet'; p.you = p.since = null; p.gap = 0; this.offBeat = false; return; }
    const pulse = this.pulse(line!), gap = this.shown * this.pace / pulse, told = Math.abs(this.late) * this.pace / pulse;
    this.offBeat = told > (this.offBeat ? TARGET.back : TARGET.on);
    p.mood = this.offBeat ? 'off' : 'on';
    p.gap = gap;
    const you = Math.max(line! - this.shown * this.pace, this.loop ? -Infinity : this.ends.from), last = this.last?.even ?? this.even(this.from);
    p.you = this.beat(you);
    const silent = this.at(this.heardTo) - this.late * this.pace - this.nextDue(this.last ? last : last - 0.03) > TARGET.unheard * pulse;
    p.since = silent && this.inside(last) <= this.inside(you) ? this.beat(last) : null;
  }

  /** When the tick is due between two times: on the beat, and on the one that is coming back. */
  ticks(from: number, to: number): number[] {
    const { coming } = this, turn = coming ? coming.zero + coming.even / this.pace : Infinity, out: number[] = [];
    const along = (zero: number, a: number, b: number) => {
      for (const p of this.pulses) {
        const even = this.even(p.from);
        if (even < this.ends.from - 1e-6 || even > this.ends.to - 1e-6) continue;
        for (let k = this.loop ? Math.floor((this.at(a, zero) - even) / this.round) : 0; ; k++) {
          const time = zero + (even + k * this.round) / this.pace;
          if (time >= b) break;
          if (time >= a) out.push(time);
          if (!this.loop) break;
        }
      }
    };
    if (this.leading) along(this.zero!, Math.max(from, this.joined - 1e-3), Math.min(to, turn - 0.4 * (coming ? this.pulse(coming.even) / this.pace : 0)));
    if (coming) along(coming.zero, Math.max(from, turn - 1e-3), to);
    return out.sort((a, b) => a - b);
  }
}
