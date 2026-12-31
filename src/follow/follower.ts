/**
 * Follows a player through a known score, as a probability for every position in it.
 *
 * Time moves in small steps. At each one the player is either playing (position advances at the
 * target tempo times a ratio that may drift) or paused (position holds). Heard notes arrive as a
 * Poisson process whose rate the score sets: high where a written note is due, low everywhere else.
 * That one model gives the behaviour wanted: due notes that sound sharpen the position; due notes
 * that do not sound shift belief towards "paused back there" while the playing part runs on, so
 * the zone stretches; a rest costs nothing, because nothing was due.
 *
 * Pure and DOM-free. Positions are in quarter-note beats from the start of the performed score.
 * `ScoreFollower` (./scoreFollower.ts) puts it behind the contract. Its
 * measurements on recordings are in experiments/performance-follower/.
 */
import { tempoScaleAt, type FollowScore, type HeardNote, type Place } from './contract.ts';

export type { HeardNote };
export interface ScoreNote { readonly beat: number; readonly midi: number; readonly faint?: boolean }
export interface FollowerScore { readonly notes: readonly ScoreNote[]; /** Bar starts, then the end. */ readonly bars: readonly number[]; /** Written tempo changes, relative to the opening. */ readonly tempo?: FollowScore['tempo'] }
export interface Interval { readonly from: number; readonly to: number; readonly weight: number }
export interface Belief {
  /** The smallest set of stretches holding `zoneMass` of the probability, in score order. */
  readonly zone: readonly Interval[];
  readonly width: number;
  /** Centre of the likeliest half-beat. */
  readonly best: number;
  readonly paused: number;
  /** Probability per bar. */
  readonly bars: Float64Array;
}

export const DEFAULTS = {
  step: 0.05, cellsPerBeat: 16,
  /** Tempo ratios to the target: `tempi` of them, `tempoStep` apart (log), and how often one drifts to the next (per second). */
  tempi: 11, tempoStep: 0.07, /** Tempos taken from above the target and put below it. */ slower: 0, tempoDrift: 1.2, startSpread: 0.1,
  /** How much of the belief when they first set off is that they keep to about the target, whatever `startSpread` is. */ startSteady: 0,
  /** Share of due notes the listener hears, and how tightly (seconds; a slower tail for rolled chords and rubato). */
  heard: 0.75, spread: 0.045, tail: 0.15, tailSpread: 0.14,
  /** Notes nobody wrote, per second per pitch: anywhere, and for a pitch still ringing or its octave. */
  stray: 0.012, ringing: 0.15,
  /** The same while paused: a player who has stopped makes few notes at all. */
  strayPaused: 0.004,
  /** `heard` for a note struck again within a beat, which listeners often take for the first still ringing. */
  heardAgain: 0.5,
  /** Notes are not independent evidence (a chord is misheard together): the weight of each one heard. */
  trust: 0.5,
  /** The same before anything has been played: the first note is expected, and waiting for a second to be sure of it leaves the cursor behind. */
  trustFirst: 0.8,
  /** A due chord of n notes going wholly unheard counts as n ** chord single notes doing so. */
  chord: 0.4,
  /** Per second: stopping; starting again after a stop; going back without stopping; going anywhere. */
  stop: 0.04, resume: 0.4, goBack: 0.01, anywhere: 0.0005, /** Setting off before the first note. */ begin: 0.2,
  /** Share of those who set off from some other bar than the one they said. */
  elsewhere: 0.03,
  /** Share of moves that go on to the next bar: after a stop, and without one. */
  skip: 0.08, skipPlaying: 0.15,
  /** Share of those starting again after a stop who go back to the top: anywhere, and from the end of the piece. */
  top: 0.05, topFromEnd: 0.6,
  zoneMass: 0.95,
};
export type FollowerOptions = typeof DEFAULTS;

/** Bars back, and the share that goes there. */
const AFTER_STOP = [[0, 0.2], [-1, 0.15], [-2, 0.06], [-3, 0.04]] as const, WITHOUT_STOP = [[0, 0.4], [-1, 0.4], [-2, 0.12], [-3, 0.08]] as const;

export class Follower {
  readonly options: FollowerOptions;
  readonly score: FollowerScore;
  private readonly cells: number;
  private readonly speeds: Float64Array;             // cells per step, by tempo, at the opening tempo
  private readonly pace: Float64Array;               // [cell] the written tempo there, relative to the opening one
  private readonly from: number;                     // cell play is to start from
  private readonly startTempo: Float64Array;
  private readonly toldTempo: Float64Array;
  /** Each tempo, as the log of its ratio to the target. */
  readonly ratios: Float64Array;
  private playing: Float64Array;                     // [tempo][cell]
  private scratch: Float64Array;
  private paused: Float64Array;
  private readonly silence: Float64Array;            // [tempo][cell] chance of hearing nothing while crossing the cell
  private readonly active: Uint8Array;               // blocks of one beat holding any belief worth moving
  private readonly blocks: number;
  private readonly duePitch = new Map<number, Float64Array>();
  private readonly ring = new Map<number, Uint8Array>();
  private readonly nextOnset: Int32Array;
  private readonly barOf: Int32Array;
  /** The cell of the last note. */
  private readonly lastOnset: number;
  private readonly barCell: number[];
  private readonly beatsPerSecond: number;
  /** Something has been played. */
  started = false;
  private readonly entering: Float64Array;
  private readonly leaving: Float64Array;
  private readonly mass: Float64Array;
  /** Heard, but after the last whole step. */
  private early: HeardNote[] = [];
  /** Audio time the belief describes. */
  time = 0;

  constructor(score: FollowerScore, targetBpm: number, options: Partial<FollowerOptions> = {}, from = 0) {
    const o = this.options = { ...DEFAULTS, ...options }, C = o.cellsPerBeat;
    this.score = score;
    const end = score.bars[score.bars.length - 1]!;
    this.cells = Math.ceil(end * C) + 1;
    this.beatsPerSecond = targetBpm / 60;
    this.from = Math.min(this.cells - 1, Math.max(0, Math.round(from * C)));
    this.pace = Float64Array.from({ length: this.cells }, (_, c) => score.tempo ? tempoScaleAt({ tempo: score.tempo }, c / C) : 1);
    const ratio = this.ratios = Float64Array.from({ length: o.tempi }, (_, i) => (i - (o.tempi - 1) / 2 - o.slower) * o.tempoStep);
    this.speeds = Float64Array.from(ratio, r => Math.exp(r) * this.beatsPerSecond * o.step * C);
    const near = (width: number) => { const p = Array.from(ratio, r => Math.exp(-0.5 * (r / width) ** 2)), sum = p.reduce((a, b) => a + b); return p.map(x => x / sum); };
    const steady = near(DEFAULTS.startSpread);
    this.toldTempo = Float64Array.from(near(o.startSpread));
    this.startTempo = this.toldTempo.map((x, i) => (1 - o.startSteady) * x + o.startSteady * steady[i]!);
    this.playing = new Float64Array(this.cells * o.tempi);
    this.scratch = new Float64Array(this.cells * o.tempi);
    this.paused = new Float64Array(this.cells);
    this.paused[this.from] = 1;
    this.entering = new Float64Array(this.cells); this.leaving = new Float64Array(this.cells);
    this.blocks = Math.ceil(this.cells / C); this.active = new Uint8Array(this.blocks); this.active[Math.floor(this.from / C)] = 1; this.mass = new Float64Array(this.blocks);
    const missed = new Float64Array(this.cells), together = new Map<number, number>();
    for (const n of score.notes) if (!n.faint) { const at = Math.round(n.beat * C); together.set(at, (together.get(at) ?? 0) + 1); }
    const lastStruck = new Map<number, number>();
    const bell = (d: number, s: number) => Math.exp(-0.5 * (d / s) ** 2) / (s * Math.sqrt(2 * Math.PI));
    const onsets = new Set<number>();
    for (const n of [...score.notes].sort((a, b) => a.beat - b.beat)) {
      const heard = n.beat - (lastStruck.get(n.midi) ?? -9) <= 1 ? o.heardAgain : o.heard; lastStruck.set(n.midi, n.beat);
      const row = this.row(this.duePitch, n.midi, Float64Array), at = Math.round(n.beat * C);
      const rate = this.beatsPerSecond * this.pace[Math.min(this.cells - 1, at)]!, s1 = Math.max(o.spread * rate, 1.5 / C), s2 = Math.max(o.tailSpread * rate, 3 / C);
      const reach = Math.ceil(4 * s2 * C), share = n.faint ? 0 : -Math.log(1 - heard) * together.get(at)! ** (o.chord - 1);
      onsets.add(at);
      for (let c = Math.max(0, at - reach); c <= Math.min(this.cells - 1, at + reach); c++) {
        const d = c / C - n.beat, k = (1 - o.tail) * bell(d, s1) + o.tail * bell(d, s2);
        // Crossing a due note costs `share`; hearing it pays that back.
        row[c] = row[c]! + heard * k * Math.exp(share / o.trust);
        missed[c] = missed[c]! + share * k;
      }
      for (const up of [0, 12]) {
        const ring = this.row(this.ring, n.midi + up, Uint8Array);
        ring.fill(1, at, Math.min(this.cells, at + 2 * C));
      }
    }
    this.silence = new Float64Array(this.cells * o.tempi);
    for (let t = 0; t < o.tempi; t++) for (let c = 0; c < this.cells; c++) this.silence[t * this.cells + c] = Math.exp(-missed[c]! * this.speeds[t]! * this.pace[c]! / C);
    this.nextOnset = new Int32Array(this.cells);
    for (let c = this.cells - 1, next = this.cells - 1; c >= 0; c--) { if (onsets.has(c)) next = c; this.nextOnset[c] = next; }
    this.lastOnset = Math.max(0, ...onsets);
    this.barCell = score.bars.slice(0, -1).map(b => Math.round(b * C));
    this.barOf = new Int32Array(this.cells);
    for (let c = 0, b = 0; c < this.cells; c++) { while (b + 1 < this.barCell.length && this.barCell[b + 1]! <= c) b++; this.barOf[c] = b; }
  }

  private row<T extends Float64Array | Uint8Array>(map: Map<number, T>, midi: number, make: new (n: number) => T): T {
    let r = map.get(midi); if (!r) map.set(midi, r = new make(this.cells)); return r;
  }

  /** The first note of a bar `by` bars from the one a cell is in. */
  private barNote(from: number, by: number): number {
    return this.nextOnset[this.barCell[Math.min(this.barCell.length - 1, Math.max(0, this.barOf[from]! + by))]!]!;
  }
  private send(from: number, mass: number, to: Float64Array, bars: readonly (readonly [number, number])[], skip: number): void {
    for (const [by, w] of bars) { const c = this.barNote(from, by); to[c] = to[c]! + mass * (1 - skip) * w; }
    const next = this.barNote(from, 1); to[next] = to[next]! + mass * skip;
  }
  /** Where a paused player may start again: mostly here, else the start of this bar, a recent one or the next. */
  private restart(from: number, mass: number, to: Float64Array): void {
    // Past the last note there is nothing left to go on to.
    const over = from > this.lastOnset, { skip } = this.options, top = over ? this.options.topFromEnd : this.options.top, rest = mass * (1 - top);
    for (const c of [this.nextOnset[this.from]!, this.nextOnset[0]!]) to[c] = to[c]! + mass * top / 2;
    const here = this.nextOnset[over ? this.barCell[this.barOf[from]!]! : from]!; to[here] = to[here]! + rest * (1 - skip) * 0.55;
    this.send(from, rest, to, AFTER_STOP, skip);
  }
  /** Where a player who breaks off without stopping goes. */
  private restartPlaying(from: number, mass: number, to: Float64Array): void { this.send(from, mass, to, WITHOUT_STOP, this.options.skipPlaying); }
  /** Setting off: from the bar they said, or now and then another. */
  private begin(mass: number, to: Float64Array): void {
    const c = this.nextOnset[this.from]!, { elsewhere } = this.options; to[c] = to[c]! + mass * (1 - elsewhere);
    for (const b of this.barCell) { const at = this.nextOnset[b]!; to[at] = to[at]! + mass * elsewhere / this.barCell.length; }
  }

  /** Advance to `time`, given every note heard since the last call. */
  advance(time: number, heard: readonly HeardNote[]): void {
    const queue = [...this.early, ...heard].sort((a, b) => a.time - b.time); let q = 0;
    while (this.time + this.options.step <= time + 1e-9) {
      const now: number[] = [], until = this.time + this.options.step;
      while (q < queue.length && queue[q]!.time < until) now.push(queue[q++]!.midi);
      this.tick(now);
      this.time = until;
    }
    this.early = queue.slice(q);
  }

  /** Told from outside how likely each tempo is (in the order of `ratios`): it says nothing of where they are, or of whether they have stopped. */
  weighTempi(likely: ArrayLike<number>, weight: number, restarts: number): void {
    const T = this.options.tempi, N = this.cells, C = this.options.cellsPerBeat, now = new Float64Array(T), P = this.playing;
    const each = (f: (i: number, t: number) => void) => { for (let b = 0; b < this.blocks; b++) if (this.active[b]) for (let t = 0; t < T; t++) for (let i = t * N + b * C, end = Math.min((t + 1) * N, i + C); i < end; i++) f(i, t); };
    each((i, t) => { now[t]! += P[i]!; });
    let before = 0, after = 0, all = 0; const by = new Float64Array(T);
    for (let t = 0; t < T; t++) { by[t] = Math.max(likely[t]!, 1e-4) ** weight; before += now[t]!; after += now[t]! * by[t]!; all += likely[t]!; }
    if (after > 0) each((i, t) => { P[i]! *= by[t]! * before / after; });
    if (all > 0) for (let t = 0; t < T; t++) this.startTempo[t] = this.toldTempo[t]! * (1 - restarts) + restarts * likely[t]! / all;
  }

  private tick(heard: readonly number[]): void {
    const o = this.options, N = this.cells, T = o.tempi, B = o.cellsPerBeat, P = this.playing, Q = this.scratch, H = this.paused, on = this.active;
    const stop = o.stop * o.step, back = this.started ? o.goBack * o.step : 0, drift = o.tempoDrift * o.step / 2;
    const resume = (this.started ? o.resume : o.begin) * o.step, entering = this.entering;
    // Playing: move on, sometimes stop, go back or drift in tempo.
    for (let block = 0; block < this.blocks; block++) {
      if (!on[block]) continue;
      const from = block * B, to = Math.min(N, from + B);
      for (let t = 0; t < T; t++) {
        const speed = this.speeds[t]!, base = t * N;
        const up = t + 1 < T ? N : 0, down = t > 0 ? -N : 0;
        for (let c = from; c < to; c++) {
          const m = P[base + c]!; if (m === 0) continue;
          P[base + c] = 0;
          const v = speed * this.pace[c]!, whole = Math.floor(v), part = v - whole;
          H[c]! += m * stop; this.leaving[c]! += m * back;
          const a = base + Math.min(N - 1, c + whole), b = base + Math.min(N - 1, c + whole + 1), stay = m * (1 - stop - back);
          const near = stay * (1 - part), far = stay * part, side = near * drift, wide = far * drift;
          Q[a]! += near - 2 * side; Q[b]! += far - 2 * wide;
          Q[a + up]! += side; Q[b + up]! += wide; Q[a + down]! += side; Q[b + down]! += wide;
        }
      }
      // Paused: sometimes start again; before the first note, only from the top.
      for (let c = from; c < to; c++) {
        if (this.leaving[c]) { this.restartPlaying(c, this.leaving[c]!, entering); this.leaving[c] = 0; }
        const m = H[c]!; if (m === 0) continue;
        if (this.started) this.restart(c, m * resume, entering); else this.begin(m * resume, entering);
        H[c] = m * (1 - resume);
      }
    }
    if (this.started) for (const c of this.barCell) entering[this.nextOnset[c]!]! += o.anywhere * o.step / this.barCell.length;
    for (let c = 0; c < N; c++) if (entering[c]) {
      for (let t = 0; t < T; t++) Q[t * N + c]! += entering[c]! * this.startTempo[t]!;
      entering[c] = 0; on[Math.floor(c / B)] = 1;
    }
    // Nobody plays on past the end: without this belief would gather there, where no note is ever due to count against it.
    for (let t = 0; t < T; t++) { const i = t * N + N - 1; H[N - 1]! += Q[i]!; Q[i] = 0; }
    // Belief can have crossed into the next beat.
    for (let block = this.blocks - 1; block > 0; block--) if (on[block - 1]) on[block] = 1;
    // What was heard, and what was due and was not.
    const mass = this.mass, trust = this.started ? o.trust : o.trustFirst; let sum = 0;
    const notes = heard.map(p => ({ due: this.duePitch.get(p), ring: this.ring.get(p) }));
    for (let block = 0; block < this.blocks; block++) {
      mass[block] = 0; if (!on[block]) continue;
      const from = block * B, to = Math.min(N, from + B); let here = 0;
      for (let t = 0; t < T; t++) for (let i = t * N + from, end = t * N + to; i < end; i++) if (Q[i]) Q[i]! *= this.silence[i]!;
      for (const n of notes) for (let c = from; c < to; c++) {
        const plain = o.stray + (n.ring?.[c] ? o.ringing : 0), due = n.due?.[c] ?? 0;
        H[c]! *= (o.strayPaused / o.stray) ** trust;
        // Off every due note the tempo says nothing, and one factor does for all.
        if (due < 1e-6) { const k = (plain / o.stray) ** trust; if (k !== 1) for (let t = 0; t < T; t++) Q[t * N + c]! *= k; }
        else for (let t = 0; t < T; t++) { const i = t * N + c; if (Q[i]) Q[i]! *= ((plain + due * this.speeds[t]! * this.pace[c]! / B / o.step) / o.stray) ** trust; }
      }
      for (let c = from; c < to; c++) here += H[c]!;
      for (let t = 0; t < T; t++) for (let i = t * N + from, end = t * N + to; i < end; i++) here += Q[i]!;
      mass[block] = here; sum += here;
    }
    let paused = 0;
    for (let block = 0; block < this.blocks; block++) {
      if (!on[block]) continue;
      const from = block * B, to = Math.min(N, from + B), keep = mass[block]! / sum > 1e-9, k = keep ? 1 / sum : 0;
      for (let c = from; c < to; c++) { H[c]! *= k; paused += H[c]!; }
      for (let t = 0; t < T; t++) for (let i = t * N + from, end = t * N + to; i < end; i++) { const m = Q[i]! * k; Q[i] = m > 1e-13 ? m : 0; }
      on[block] = keep ? 1 : 0;
    }
    if (!this.started && paused < 0.1) this.started = true;
    this.playing = Q; this.scratch = P;
  }

  /** The belief `ahead` seconds after the audio it has heard: a listener's delay, taken up by the tempo. */
  belief(ahead = 0): Belief {
    const o = this.options, C = o.cellsPerBeat, N = this.cells, at = new Float64Array(N);
    let paused = 0;
    for (let c = 0; c < N; c++) { at[c] = this.paused[c]!; paused += this.paused[c]!; }
    const held = []; for (let b = 0; b < this.blocks; b++) if (this.active[b]) held.push([b * C, Math.min(N, b * C + C)] as const);
    for (let t = 0; t < o.tempi; t++) {
      const speed = this.speeds[t]! / o.step * ahead;
      for (const [from, to] of held) for (let c = from; c < to; c++) { const m = this.playing[t * N + c]!; if (m > 1e-12) { const d = Math.min(N - 1, c + Math.round(speed * this.pace[c]!)); at[d] = at[d]! + m; } }
    }
    // Eighth-of-a-beat bins: fine enough to draw, coarse enough not to be speckled.
    const per = C / 8, bins = new Float64Array(Math.ceil(N / per)), bars = new Float64Array(this.barCell.length);
    for (let c = 0; c < N; c++) { const i = Math.floor(c / per); bins[i] = bins[i]! + at[c]!; bars[this.barOf[c]!] = bars[this.barOf[c]!]! + at[c]!; }
    const order = Array.from(bins.keys()).filter(i => bins[i]! > 1e-6).sort((a, b) => bins[b]! - bins[a]!), chosen = new Uint8Array(bins.length);
    let mass = 0; for (const i of order) { if (mass >= o.zoneMass) break; chosen[i] = 1; mass += bins[i]!; }
    const zone: { from: number; to: number; weight: number }[] = [];
    for (let i = 0; i < bins.length; i++) if (chosen[i]) {
      const last = zone[zone.length - 1];
      if (last && i / 8 - last.to <= 0.25) { last.to = (i + 1) / 8; last.weight += bins[i]!; } else zone.push({ from: i / 8, to: (i + 1) / 8, weight: bins[i]! });
    }
    let best = 0, top = -1;
    for (let i = 0; i < bins.length; i++) { const m = (bins[i - 1] ?? 0) + bins[i]! * 2 + (bins[i + 1] ?? 0); if (m > top) { top = m; best = (i + 0.5) / 8; } }
    return { zone, width: zone.reduce((a, z) => a + z.to - z.from, 0), best, paused, bars };
  }

  /** The probability that they have stopped. */
  get stopped(): number { let sum = 0; for (let b = 0; b < this.blocks; b++) if (this.active[b]) for (let c = b * this.options.cellsPerBeat, end = Math.min(this.cells, c + this.options.cellsPerBeat); c < end; c++) sum += this.paused[c]!; return sum; }

  /** The separate places they may be at `time`, likeliest first, and how fast they are moving through each. */
  places(): Place[] {
    const o = this.options, C = o.cellsPerBeat, N = this.cells, at = new Float64Array(N), moving = new Float64Array(N), speed = new Float64Array(N);
    let most = 0;
    for (let b = 0; b < this.blocks; b++) if (this.active[b]) for (let c = b * C, end = Math.min(N, c + C); c < end; c++) {
      for (let t = 0; t < o.tempi; t++) { const m = this.playing[t * N + c]!; moving[c]! += m; speed[c]! += m * this.speeds[t]!; }
      at[c] = moving[c]! + this.paused[c]!; most = Math.max(most, at[c]!);
    }
    const found: Place[] = [];
    let first = -1, last = -1;
    const close = () => {
      let probability = 0, mean = 0, going = 0, rate = 0;
      for (let c = first; c <= last; c++) { probability += at[c]!; mean += at[c]! * c; going += moving[c]!; rate += speed[c]!; }
      if (probability > 0.04) {
        // Eight tenths of it: the rest is a long faint tail that would only blur the picture.
        let sum = 0, from = first, to = last;
        for (let c = first; c <= last; c++) {
          const next = sum + at[c]!;
          if (sum < probability * 0.1 && next >= probability * 0.1) from = c;
          if (sum < probability * 0.9 && next >= probability * 0.9) to = c;
          sum = next;
        }
        const middle = mean / probability, beatsPerSecond = (going > 1e-6 ? rate / going / o.step / C : this.beatsPerSecond) * this.pace[Math.round(middle)]!;
        // A note is weighed at the end of the step it fell in: on average half a step late.
        const late = beatsPerSecond * o.step / 2 * (going / probability), beat = Math.min(middle / C + late, (N - 1) / C);
        found.push({ beat, from: Math.min(from / C + late, beat), to: Math.max(to / C + late, beat), probability, beatsPerSecond });
      }
      first = -1;
    };
    for (let c = 0; c < N; c++) if (at[c]! > most * 0.03) { if (first >= 0 && c - last > C / 4) close(); if (first < 0) first = c; last = c; }
    if (first >= 0) close();
    return found.sort((a, b) => b.probability - a.probability).slice(0, 4);
  }
}
