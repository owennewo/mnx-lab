/**
 * Follows note by note: which written note was the last one played. Pure.
 *
 * Time hardly counts. Belief moves only when something is heard, to the next note most often, so a player may take
 * as long as they like over it. Between notes the place runs on at the speed they have been playing,
 * and waits just before the next note for them to play it.
 */
import { barAt, tempoScaleAt, type Estimate, type HeardNote, type NoteResult, type Place, type Start } from '../../src/follow/contract.ts';

interface Chord { readonly beat: number; readonly ids: readonly { id: string; midi: number }[]; readonly pitches: ReadonlySet<number> }
const TOGETHER = 0.09;
export const NOTE_BY_NOTE = {
  /** Where the next note heard comes from: the one after, further on, the same again; a bar's start: this one, the last, the one after; the top, and that from the last note; anywhere. */
  next: 0.8, second: 0.12, third: 0.04, fourth: 0.008, same: 0.06, barAgain: 0.03, barBefore: 0.02, barAfter: 0.01, top: 0.001, topFromEnd: 0.5, anywhere: 0.0002,
  /** After a silence several times too long, going back is this many times likelier. */
  afterStop: 2,
  /** A note that is not in the chord they are at: after moving to it, and while staying. */
  misheard: 0.02, stray: 0.05,
  /** How much each new gap counts towards the tempo. */
  learn: 0.35,
};
export class NoteFollower {
  private readonly chords: Chord[] = [];
  private belief: Float64Array;
  private readonly struck: Float64Array;
  private readonly barOf: Int32Array;
  private readonly barFirst: number[];
  private readonly first: number;
  private started = false;
  private lastHeard = -Infinity;
  private best = -1;
  /** Log of playing speed over the target, and how much it varies. */
  private pace = 0;
  private varies = 0.05;
  private entry = -1;
  private readonly decided = new Set<string>();
  /** Heard, and not yet matched to a written note. */
  private loose: HeardNote[] = [];
  /** When the note they were last surely at was struck. */
  private judged = -Infinity;
  private readonly options: typeof NOTE_BY_NOTE;
  constructor(private readonly start: Start, options: Partial<typeof NOTE_BY_NOTE> = {}) {
    this.options = { ...NOTE_BY_NOTE, ...options };
    const { score, from } = start, chords: { beat: number; ids: { id: string; midi: number }[]; pitches: Set<number> }[] = [];
    for (const n of score.notes) { if (n.faint) continue; const last = chords.at(-1); if (last && n.beat - last.beat < 0.02) { last.ids.push(n); last.pitches.add(n.midi); } else chords.push({ beat: n.beat, ids: [n], pitches: new Set([n.midi]) }); }
    this.chords = chords;
    this.belief = new Float64Array(chords.length); this.struck = new Float64Array(chords.length);
    this.barFirst = score.bars.map(b => chords.findIndex(c => c.beat >= b.from - 0.01)).map(i => i < 0 ? chords.length - 1 : i);
    this.barOf = Int32Array.from(chords, c => barAt(score.bars, c.beat + 0.01));
    this.first = Math.max(0, chords.findIndex(c => c.beat >= from - 0.01));
  }
  private speedAt(beat: number) { return this.start.bpm / 60 * tempoScaleAt(this.start.score, beat) * Math.exp(this.pace); }

  hear(until: number, notes: readonly HeardNote[]): Estimate {
    const results: NoteResult[] = [];
    for (const n of notes) this.note(n, results);
    const places: Place[] = [], { chords, belief } = this;
    if (!this.started) { const beat = chords[this.first]?.beat ?? this.start.from; return { audioTime: until, phase: 'waiting', stopped: 1, places: [{ beat, from: beat, to: beat, probability: 0.99, beatsPerSecond: this.speedAt(beat) }], notes: results }; }
    // Neighbouring notes are one place.
    let stopped = 0;
    for (let i = 0; i < belief.length; i++) {
      if (belief[i]! < 0.02) continue;
      const from = i; let p = 0, top = i; for (; i < belief.length && belief[i]! >= 0.02 && chords[i]!.beat - chords[from]!.beat < 2; i++) { p += belief[i]!; if (belief[i]! > belief[top]!) top = i; } i--;
      const at = this.running(top, until);
      if (p > 0.04) places.push({ beat: at.beat, from: Math.min(chords[from]!.beat, at.beat), to: Math.max(at.beat, chords[i]!.beat), probability: p, beatsPerSecond: at.speed });
      stopped += p * at.stopped;
    }
    places.sort((a, b) => b.probability - a.probability);
    // Tight about the cursor while the notes come when they should.
    const [main] = places; if (main && belief[this.best]! > 0.8) places[0] = { ...main, from: main.beat - 0.1, to: main.beat + 0.1 };
    return { audioTime: until, phase: 'following', stopped: Math.min(1, stopped), places: places.slice(0, 4), notes: results };
  }
  /** Where they are now if chord `i` was the last they played. */
  private running(i: number, now: number): { beat: number; speed: number; stopped: number } {
    const { chords } = this, chord = chords[i]!, end = this.start.score.end, speed = this.speedAt(chord.beat), gone = (now - this.struck[i]!) * speed;
    // A steady player whose next note is not heard has most likely played it: run on over one or two.
    const steady = this.varies < 0.03, limit = steady ? Math.min(chords[i + 2]?.beat ?? end, chord.beat + 1.5) : chords[i + 1]?.beat ?? end;
    const room = Math.max(0.05, limit - 0.06 - chord.beat), over = gone / Math.max(room, 0.25);
    const wait = Math.max(0, (now - this.struck[i]!) - (steady ? 1.5 : 3) * Math.max(room, 0.25) / speed);
    return { beat: chord.beat + Math.min(room, gone), speed: over >= 1 ? 0 : speed, stopped: wait > 0 ? 1 - Math.exp(-wait / 1) : 0 };
  }

  private note({ time, midi }: HeardNote, results: NoteResult[]) {
    // A few of the latest: until the place is sure again, they wait to be matched.
    this.loose = [...this.loose.slice(-7), { time, midi }];
    const o = this.options, { chords, struck, barFirst, barOf } = this, N = chords.length; if (!N) return;
    const together = time - this.lastHeard < TOGETHER, was = this.started ? this.belief : null, now = new Float64Array(N), from = new Float64Array(N), at = struck.slice();
    const add = (j: number, mass: number) => { if (j >= 0 && j < N && mass > 0) { now[j]! += mass * (chords[j]!.pitches.has(midi) ? 1 / Math.sqrt(chords[j]!.pitches.size) : o.misheard); from[j]! += mass; } };
    if (!was) { add(this.first, 0.95); for (const b of barFirst) add(b, 0.05 / barFirst.length); now.forEach((_, i) => { at[i] = time; }); }
    else {
      const moved = new Float64Array(N);
      for (let i = 0; i < N; i++) {
        const m = was[i]!; if (m < 1e-6) continue;
        if (together) { now[i]! += m * (chords[i]!.pitches.has(midi) ? 1 : 0.1); const j = i + 1; if (j < N && chords[j]!.pitches.has(midi)) { moved[j]! += m * 0.05; } continue; }
        const speed = this.speedAt(chords[i]!.beat), gone = (time - struck[i]!) * speed, loose = 0.25 + this.varies;
        // How well the time taken fits: it can speak against a skip, never for a wrong note.
        const fit = (j: number) => j < N ? 0.3 + 0.7 * Math.exp(-0.5 * Math.log(Math.max(gone, 0.02) / (chords[j]!.beat - chords[i]!.beat)) ** 2 / loose) : 0;
        const back = gone > 3 * ((chords[i + 1]?.beat ?? chords[i]!.beat + 1) - chords[i]!.beat) && time - struck[i]! > 1.2 ? o.afterStop : 1, bar = barOf[i]!;
        const go = (j: number | undefined, w: number) => { if (j !== undefined && j >= 0 && j < N) moved[j]! += m * w * (chords[j]!.pitches.has(midi) ? 1 / Math.sqrt(chords[j]!.pitches.size) : o.misheard); };
        go(i + 1, o.next * fit(i + 1)); go(i + 2, o.second * fit(i + 2)); go(i + 3, o.third * fit(i + 3)); go(i + 4, o.fourth * fit(i + 4));
        go(barFirst[bar], o.barAgain * back); go(barFirst[bar - 1], o.barBefore * back); go(barFirst[bar + 1], o.barAfter * back); go(this.first, i === N - 1 ? o.topFromEnd : o.top * back); go(i, o.same * back / 2);
        now[i]! += m * o.stray * (chords[i]!.pitches.has(midi) ? 0.5 : 0.35);
      }
      if (!together) for (let j = 0; j < N; j++) if (chords[j]!.pitches.has(midi)) moved[j]! += o.anywhere / Math.sqrt(chords[j]!.pitches.size);
      for (let j = 0; j < N; j++) if (moved[j]) { if (moved[j]! > now[j]!) at[j] = time; now[j]! += moved[j]!; }
    }
    let sum = 0, best = 0; for (let i = 0; i < N; i++) { sum += now[i]!; if (now[i]! > now[best]!) best = i; }
    if (!sum) return;
    for (let i = 0; i < N; i++) now[i]! /= sum;
    const before = this.best, left = before >= 0 ? struck[before]! : 0;
    this.belief = now; struck.set(at); if (!together) this.lastHeard = time;
    this.started = true; this.best = best;
    // The tempo, from the time a move on of a note or a few took.
    if (before >= 0 && best > before && best <= before + 4 && now[best]! > 0.5 && at[best] === time) {
      const took = (chords[best]!.beat - chords[before]!.beat) / Math.max(0.03, time - left), off = Math.log(took / this.speedAt(chords[before]!.beat));
      this.varies += 0.25 * (Math.min(off * off, 2) - this.varies);
      this.pace = Math.max(-3.5, Math.min(1.2, this.pace + o.learn * off));
    }
    if (now[best]! < 0.6) return;
    if (this.entry < 0 || best < before || best > before + 4) { this.entry = best; if (best < before) for (let i = best; i < N; i++) for (const { id } of chords[i]!.ids) this.decided.delete(id); }
    const match = (id: string, m: number, sure: boolean, since: number) => {
      if (this.decided.has(id)) return;
      let k = this.loose.length - 1;
      while (k >= 0 && this.loose[k]!.midi !== m) k--;
      if (k >= 0 && this.loose[k]!.time < since - TOGETHER) k = -1;
      if (k < 0 && !sure) return;
      this.decided.add(id);
      results.push(k < 0 ? { id, result: 'missed' } : { id, result: 'heard', at: this.loose.splice(k, 1)[0]!.time });
    };
    for (const { id, midi: m } of chords[best]!.ids) match(id, m, false, at[best]!);
    for (let i = best - 1; i >= this.entry; i--) for (const { id, midi: m } of chords[i]!.ids) match(id, m, true, this.judged);
    this.judged = at[best]!;
    // Anything older belongs to nothing still to come.
    this.loose = this.loose.filter(n => n.time > at[best]! - TOGETHER);
  }
}
