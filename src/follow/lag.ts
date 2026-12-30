/**
 * How late sound is heard: notes known to have been played against the notes a listener reported
 * (docs/play-along.md, Calibration). Pure.
 *
 * It does not need to know which heard note answers which played one. Every pair of the same pitch
 * votes for the delay between them; the true pairs agree and the others are scattered.
 */
import type { HeardNote } from './contract.ts';

/** Seconds. A heard note this much before or after a played one could be it. */
export const LAG_RANGE = { least: -0.1, most: 0.45 };
/** True pairs fall within this of each other (seconds). */
const AGREE = 0.06;
/** This share of the notes played, and this many, must agree. */
const ENOUGH = { share: 0.5, notes: 8 };

/** The usual delay in seconds, or null when too few notes were heard to tell. */
export function typicalLag(played: readonly HeardNote[], heard: readonly HeardNote[]): number | null {
  const delays = heard.flatMap(h => played.filter(p => p.midi === h.midi).map(p => h.time - p.time))
    .filter(d => d >= LAG_RANGE.least && d <= LAG_RANGE.most).sort((a, b) => a - b);
  let from = 0, count = 0;
  for (let a = 0, b = 0; a < delays.length; a++) {
    while (b < delays.length && delays[b]! - delays[a]! <= AGREE) b++;
    if (b - a > count) { count = b - a; from = a; }
  }
  if (count < Math.max(ENOUGH.notes, played.length * ENOUGH.share)) return null;
  const middle = from + (count - 1) / 2;
  return (delays[Math.floor(middle)]! + delays[Math.ceil(middle)]!) / 2;
}
