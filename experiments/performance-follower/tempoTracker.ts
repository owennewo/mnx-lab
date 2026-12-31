/**
 * How fast somebody is playing, without knowing where in the score they are. Pure.
 *
 * Two notes heard one after the other are some pair in the score, and the score says how many beats
 * apart that pair is. Each pair of pitches votes for the tempos that would put them that far apart in
 * time; the true tempo gets votes from every pair, and the others are scattered.
 */
import type { FollowScore, HeardNote } from '../../src/follow/contract.ts';

/** Notes this close together were struck together (seconds). */
const TOGETHER = 0.09;
/** How exactly a tempo is known from one pair (log), how much of the past each new note leaves, and what any tempo gets for nothing. */
export const TRACKER = { sharp: 0.18, keep: 0.75, floor: 0.02, drift: 0.12 };

export class TempoTracker {
  /** How likely each tempo is; adds up to 1. */
  readonly likely: Float64Array;
  private readonly apart = new Map<string, Map<number, number>>();
  private struck: { time: number; pitches: number[] }[] = [];
  /** `ratios`: the tempos to choose between, as logs of their ratio to `bpm`. */
  constructor(score: Pick<FollowScore, 'notes'>, private readonly bpm: number, private readonly ratios: ArrayLike<number>) {
    this.likely = new Float64Array(ratios.length).fill(1 / ratios.length);
    const chords: { beat: number; pitches: Set<number> }[] = [];
    for (const n of score.notes) { if (n.faint) continue; const last = chords.at(-1); if (last && n.beat - last.beat < 0.02) last.pitches.add(n.midi); else chords.push({ beat: n.beat, pitches: new Set([n.midi]) }); }
    // The next note, or the one after if one went unheard.
    chords.forEach((a, i) => { for (const [by, weight] of [[1, 1], [2, 0.2]] as const) { const b = chords[i + by]; if (b) for (const p of a.pitches) for (const q of b.pitches) {
      const key = `${p}/${q}`, beats = Math.round((b.beat - a.beat) * 48) / 48, row = this.apart.get(key) ?? new Map<number, number>(); this.apart.set(key, row); row.set(beats, (row.get(beats) ?? 0) + weight / a.pitches.size / b.pitches.size);
    } } });
  }
  /** Told every note; true when it has learned something. */
  hear(notes: readonly HeardNote[]): boolean {
    let learned = false;
    for (const n of notes) {
      const last = this.struck.at(-1);
      if (last && n.time - last.time < TOGETHER) { last.pitches.push(n.midi); continue; }
      if (this.struck.length > 1) learned = this.learn() || learned;
      this.struck.push({ time: n.time, pitches: [n.midi] });
      if (this.struck.length > 3) this.struck.shift();
    }
    return learned;
  }
  /** From the last two to be complete. */
  private learn(): boolean {
    const [a, b] = this.struck.slice(-2) as [typeof this.struck[0], typeof this.struck[0]], seconds = b.time - a.time, votes = new Float64Array(this.ratios.length); let all = 0;
    for (const p of a.pitches) for (const q of b.pitches) for (const [beats, weight] of this.apart.get(`${p}/${q}`) ?? []) {
      const at = Math.log(beats * 60 / seconds / this.bpm); all += weight;
      for (let i = 0; i < votes.length; i++) votes[i]! += weight * Math.exp(-0.5 * ((this.ratios[i]! - at) / TRACKER.sharp) ** 2);
    }
    if (!all) return false;
    const { likely } = this, old = likely.slice(), n = likely.length; let sum = 0;
    for (let i = 0; i < n; i++) { const moved = old[i]! * (1 - 2 * TRACKER.drift) + TRACKER.drift * (old[Math.max(0, i - 1)]! + old[Math.min(n - 1, i + 1)]!); likely[i] = moved ** TRACKER.keep * (TRACKER.floor + votes[i]! / all); sum += likely[i]!; }
    for (let i = 0; i < n; i++) likely[i]! /= sum;
    return true;
  }
}
