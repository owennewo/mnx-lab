/**
 * A best-effort guess at which finger plays each note (docs/play-along.md). Pure.
 *
 * Each hand is the cheapest path through the piece, one onset at a time, keeping the few
 * cheapest ways so far. The costs are seconds-aware: a finger that has only just let go is a
 * worse choice than one that has had time to move. A finger the score writes is a fact the
 * guess works around, and nothing here goes back into the document.
 *
 * Where it has no sensible answer (a shape no hand reaches, a strum) it says null.
 */
import type { Beat } from '../follow/contract.ts';

export type RightFinger = 'p' | 'i' | 'm' | 'a' | 'c';
export type LeftFinger = '1' | '2' | '3' | '4' | 'T';
export interface FingerNote {
  readonly beat: Beat;
  readonly duration: number;
  readonly string: number;
  /** The fret the left hand holds; null when it holds none (a dead note). 0 is the open string. */
  readonly fret: number | null;
  /** Notes with the same number belong to one chord, or to one bar where no chord is named. */
  readonly grip: number;
  /** Fingers the score writes. */
  readonly left: LeftFinger | null;
  readonly right: RightFinger | null;
  /** How the string is reached from the note with this index: the right hand is not needed for either. */
  readonly from?: { readonly index: number; readonly by: 'slur' | 'slide' };
}
export interface Fingers { readonly left: LeftFinger | null; readonly right: RightFinger | null }

/** Ways kept at each onset: half as many agree less with the hand-set fingering, for half the time. */
const BEAM = 60;
/** From this many strings at once it is a strum, and no finger owns a string. */
const STRUM = 5;
/** Costs, in one currency: 1 is roughly one awkward finger. */
const L = {
  stretch: 1.2, squeeze: 0.4, little: 0.35, ring: 0.1, barre: 0.6, shift: 1.2, perFret: 0.2, height: 0.02,
  /** The finger is wanted elsewhere while its note should still ring, or just after. */
  cut: 2.2, again: 0.3, hop: 1, grip: 3, carried: 0.4, hopFades: 2.5, swap: 1.5, cross: 2, sameSlur: 3, slideSwap: 3,
  /** Fingers 2, 3 and 4 do not open past a fret apart as finger 1 does. */
  splay: 1.5,
};
const R = { repeat: 2.4, repeatSameString: 1.5, thumbRepeat: 0.5, fades: 0.3, cross: 0.6 };
/** How each finger likes strings 1 to 6; lower strings count as the 6th. */
const REACH: Readonly<Record<'p' | 'i' | 'm' | 'a', readonly number[]>> = {
  p: [5, 3, 1.3, 0, 0, 0], i: [1.1, 0.6, 0, 0.8, 2, 3], m: [0.6, 0, 0.6, 1.4, 2.6, 4], a: [0, 0.6, 1.4, 2.4, 4, 5],
};
const PLUCKERS = ['p', 'i', 'm', 'a'] as const;

interface Way<S> { readonly cost: number; readonly state: S; readonly picks: readonly (readonly [number, string])[]; readonly before: Way<S> | null }
interface Onset { readonly time: number; readonly notes: readonly number[] }

/** `notes` in time order; `secondsPerBeat` at the tempo as written. */
export function guessFingers(notes: readonly FingerNote[], secondsPerBeat: number): Fingers[] {
  const onsets: { time: number; notes: number[] }[] = [];
  notes.forEach((n, i) => {
    const time = n.beat * secondsPerBeat, last = onsets.at(-1);
    if (last && time - last.time < 1e-6) last.notes.push(i);
    else onsets.push({ time, notes: [i] });
  });
  const left = leftHand(notes, onsets, secondsPerBeat), right = rightHand(notes, onsets);
  return notes.map((n, i) => ({ left: n.left ?? (left.get(i) as LeftFinger | undefined) ?? null, right: n.right ?? (right.get(i) as RightFinger | undefined) ?? null }));
}

/** Keep the cheapest way into each distinct state, and only the cheapest few of those. */
function prune<S>(ways: Way<S>[], key: (state: S) => string): Way<S>[] {
  const best = new Map<string, Way<S>>();
  for (const way of ways.sort((a, b) => a.cost - b.cost)) {
    const k = key(way.state);
    if (!best.has(k)) best.set(k, way);
    if (best.size >= BEAM) break;
  }
  return [...best.values()];
}
function follow<S>(ways: readonly Way<S>[]): Map<number, string> {
  const fingers = new Map<number, string>();
  for (let way: Way<S> | null = ways[0] ?? null; way; way = way.before) for (const [note, finger] of way.picks) fingers.set(note, finger);
  return fingers;
}

// ── the left hand ─────────────────────────────────────────────────────────
/** What a finger last pressed: from `low` (the lower-pitched, higher-numbered string) up to `high`. */
interface Press { readonly low: number; readonly high: number; readonly fret: number; readonly at: number; readonly until: number; readonly grip: number }
interface Hand {
  /** The fret under finger 1; 0 before anything is held. */
  readonly at: number;
  readonly fingers: readonly (Press | null)[];
}
interface Shape { readonly at: number; readonly cost: number; readonly fingers: readonly number[] }

/** Every way a hand can hold these notes (sorted by fret, then from the low strings up). */
function shapes(held: readonly FingerNote[], open: readonly number[]): Shape[] {
  const found: Shape[] = [], frets = held.map(n => n.fret!);
  const from = Math.max(1, Math.min(...frets) - 4), to = Math.min(...frets) + 1;
  for (let at = from; at <= to; at++) {
    const place = (i: number, fingers: readonly number[], cost: number) => {
      const n = held[i];
      if (!n) { found.push({ at, cost, fingers }); return; }
      const last = fingers.at(-1) ?? 0;
      for (let f = 1; f <= 4; f++) {
        if (n.left && n.left !== String(f)) continue;
        const shared = f === 1 && last === 1 && held[i - 1]!.fret === n.fret && !open.some(s => s > n.string && s < held[0]!.string);
        if (f <= last && !shared) continue;
        const off = n.fret! - (at + f - 1);
        if (off > 1 || off < (f === 4 ? -2 : -1)) continue;
        // Fingers bunch up more easily than they spread, and the frets get closer together up the neck.
        const outward = f === 1 ? off < 0 : off > 0;
        const reach = !off ? 0 : outward ? L.stretch * (at >= 7 ? 0.7 : 1) : off * off * L.squeeze;
        place(i + 1, [...fingers, f], cost + reach + (shared ? L.barre : f === 4 ? L.little : f === 3 ? L.ring : 0));
      }
    };
    place(0, [], 0);
  }
  return found;
}

function leftHand(notes: readonly FingerNote[], onsets: readonly Onset[], secondsPerBeat: number): Map<number, string> {
  let ways: Way<Hand>[] = [{ cost: 0, state: { at: 0, fingers: [null, null, null, null] }, picks: [], before: null }];
  const known = new Map<string, Shape[]>();
  for (const { time, notes: struck } of onsets) {
    // The thumb over the neck is never guessed, and leaves the four fingers free when it is written.
    const held = struck.filter(i => notes[i]!.fret && notes[i]!.left !== 'T')
      .sort((a, b) => notes[a]!.fret! - notes[b]!.fret! || notes[b]!.string - notes[a]!.string);
    const open = struck.filter(i => notes[i]!.fret === 0).map(i => notes[i]!.string);
    if (open.length) ways = ways.map(way => uncover(way, open, time));
    if (!held.length) continue;
    const key = `${open.join()}|` + held.map(i => `${notes[i]!.string}.${notes[i]!.fret}.${notes[i]!.left ?? ''}`).join();
    if (!known.has(key)) known.set(key, shapes(held.map(i => notes[i]!), open));
    const next: Way<Hand>[] = [];
    for (const way of ways) for (const shape of known.get(key)!) {
      const { cost, hand } = reach(way.state, shape, held, notes, time, secondsPerBeat);
      next.push({ cost: way.cost + cost, state: hand, before: way, picks: held.map((n, k) => [n, String(shape.fingers[k])] as const) });
    }
    if (next.length) ways = prune(next, h => `${h.at}|${h.fingers.map(p => (p ? `${p.low}-${p.high}.${p.fret}.${p.at}` : '')).join()}`);
  }
  return follow(ways);
}

/** An open string cannot sound under a finger laid flat: lift it. */
function uncover(way: Way<Hand>, open: readonly number[], time: number): Way<Hand> {
  let { cost } = way;
  const fingers = way.state.fingers.map(p => {
    if (!p || p.until <= time + 1e-6 || !open.some(s => s < p.low && s >= p.high)) return p;
    cost += L.cut;
    return { ...p, until: time };
  });
  return cost === way.cost ? way : { ...way, cost, state: { ...way.state, fingers } };
}

/** What it costs a hand to take this shape now, and the hand it leaves. */
function reach(hand: Hand, shape: Shape, held: readonly number[], notes: readonly FingerNote[], time: number, secondsPerBeat: number) {
  // Striking again what is already held asks little more of the hand.
  const again = shape.fingers.every((f, k) => {
    const p = hand.fingers[f - 1], n = notes[held[k]!]!;
    return p && p.fret === n.fret && p.low >= n.string && p.high <= n.string;
  });
  let cost = shape.cost * (again ? L.again : 1) + shape.at * L.height;
  const moves = hand.at !== 0 && hand.at !== shape.at;
  if (moves) cost += L.shift + L.perFret * Math.abs(hand.at - shape.at);
  const fingers = [...hand.fingers], used = new Set(shape.fingers);
  shape.fingers.forEach((f, k) => {
    const n = notes[held[k]!]!, fret = n.fret!, until = time + n.duration * secondsPerBeat, was = hand.fingers[f - 1];
    const now = fingers[f - 1];
    if (now && now.at === time) { fingers[f - 1] = { ...now, high: n.string, until: Math.max(now.until, until) }; return; }
    let press: Press = { low: n.string, high: n.string, fret, at: time, until, grip: n.grip };
    if (was) {
      if (was.fret === fret && n.string <= was.low && n.string >= was.high) press = { ...was, at: time, grip: n.grip, until: Math.max(was.until, until) };
      else if (f === 1 && was.fret === fret && (was.until > time || was.grip === n.grip)) {
        // Laid flat to take the next string as well.
        if (was.low === was.high) cost += L.barre;
        press = { ...press, low: Math.max(was.low, n.string), high: Math.min(was.high, n.string), until: Math.max(was.until, until) };
      } else if (n.from?.by !== 'slide') cost += was.grip === n.grip && was.high !== n.string ? L.grip : was.until > time + 1e-6 && was.high !== n.string ? L.cut : L.hop * (moves || was.grip !== n.grip ? L.carried : 1) * Math.exp((was.at - time) / L.hopFades);
    }
    fingers[f - 1] = press;
    if (n.from) {
      const source = hand.fingers.findIndex(p => p && p.low >= n.string && p.high <= n.string && p.fret === notes[n.from!.index]!.fret);
      if (n.from.by === 'slide' && source >= 0 && source !== f - 1) cost += L.slideSwap;
      if (n.from.by === 'slur' && source === f - 1) cost += L.sameSlur;
    }
  });
  // The fingers this shape leaves where they were.
  const { grip } = notes[held[0]!]!;
  hand.fingers.forEach((p, i) => {
    if (!p || used.has(i + 1)) return;
    // Once the chord has changed, a finger that is not sounding anything has nothing to stay for.
    const fades = Math.exp((p.at - time) / L.hopFades), recent = p.grip === grip ? fades : 0, rings = p.until > time + 1e-6;
    let lifted = false;
    held.forEach((index, k) => {
      const n = notes[index]!, f = shape.fingers[k]!, fret = n.fret!;
      if (p.fret === fret && p.low >= n.string && p.high <= n.string) { cost += L.swap * fades; lifted = true; return; }
      const above = f > i + 1;
      const crossed = above ? fret < p.fret || (fret === p.fret && n.string > p.low) : fret > p.fret || (fret === p.fret && n.string < p.high);
      if (crossed) { cost += L.cross * (rings ? 1 : recent); lifted = true; }
    });
    if (rings && !lifted && Math.abs(p.fret - (shape.at + i)) > 1) { cost += L.cut; lifted = true; }
    if (lifted) fingers[i] = { ...p, until: time };
  });
  for (let i = 1; i < 3; i++) for (let j = i + 1; j < 4; j++) {
    const a = fingers[i], b = fingers[j];
    if (a && b && a.until > time && b.until > time) cost += L.splay * Math.max(0, b.fret - a.fret - (j - i));
  }
  return { cost, hand: { at: shape.at, fingers } satisfies Hand };
}

// ── the right hand ────────────────────────────────────────────────────────
type Pluck = { readonly string: number; readonly at: number } | null;

function rightHand(notes: readonly FingerNote[], onsets: readonly Onset[]): Map<number, string> {
  let ways: Way<readonly Pluck[]>[] = [{ cost: 0, state: [null, null, null, null], picks: [], before: null }];
  for (const { time, notes: struck } of onsets) {
    const plucked = struck.filter(i => !notes[i]!.from && notes[i]!.right !== 'c').sort((a, b) => notes[b]!.string - notes[a]!.string);
    if (!plucked.length || plucked.length >= STRUM) continue;
    const next: Way<readonly Pluck[]>[] = [];
    for (const way of ways) {
      const place = (k: number, last: number, cost: number, state: readonly Pluck[], picks: Way<Pluck>['picks']) => {
        const index = plucked[k];
        if (index === undefined) { next.push({ cost, state, picks, before: way }); return; }
        const n = notes[index]!;
        for (let f = last + 1; f < 4; f++) {
          const finger = PLUCKERS[f]!, was = way.state[f];
          if (n.right && n.right !== finger) continue;
          let more = REACH[finger][Math.min(6, n.string) - 1]!;
          if (was) {
            const again = f === 0 ? R.thumbRepeat : was.string === n.string ? R.repeatSameString : R.repeat;
            more += again * Math.exp((was.at - time) / R.fades);
          }
          way.state.forEach((other, g) => {
            if (other && g !== f && (g < f ? other.string < n.string : other.string > n.string)) more += R.cross * Math.exp((other.at - time) / R.fades);
          });
          place(k + 1, f, cost + more, state.map((p, g) => (g === f ? { string: n.string, at: time } : p)), [...picks, [index, finger]]);
        }
      };
      place(0, -1, way.cost, way.state, []);
    }
    if (next.length) ways = prune(next, s => s.map(p => (p ? `${p.string}.${p.at}` : '')).join());
  }
  return follow(ways);
}
