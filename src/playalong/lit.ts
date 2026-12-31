/** What is written at a place in the performance, for a view that lights notes rather than moving a line to them. Pure. */
import type { Performance } from '../audio/performanceTypes.ts';
import { scorePositionAt } from '../audio/scorePosition.ts';
import { rational, type Rational } from '../audio/time.ts';
import type { MnxStructure } from '../model/mnx.ts';
import { restSpansOf, restsAt } from '../model/restSpans.ts';
import type { Beat } from '../follow/contract.ts';

export interface LitNote { readonly noteKey: string; readonly ordinal: number }
const beats = (at: Rational): Beat => (Number(at.num) / Number(at.den)) * 4;
/** Places are told apart this finely, in parts of a quarter note: every written triplet and semiquaver, and no more work than that. */
const GRAIN = 48;

/** The notes, and the rests, that are sounding at a beat. */
export function litAt(performance: Performance, document: MnxStructure): (beat: Beat) => readonly LitNote[] {
  const notes = performance.written.map(({ noteKey, ordinal, position, duration }) => ({ noteKey, ordinal, from: beats(position), to: beats(position) + beats(duration) }));
  const rests = restSpansOf(document);
  let last = -1, lit: readonly LitNote[] = [];
  return beat => {
    const grain = Math.max(0, Math.floor(beat * GRAIN + 0.5));
    if (grain === last) return lit;
    last = grain;
    // Half a grain on, so that a note ends where the next begins.
    const at = (grain + 0.5) / GRAIN, place = scorePositionAt(performance, rational(BigInt(2 * grain + 1), BigInt(8 * GRAIN)));
    const measure = place.ok ? performance.measures[place.value.ordinal] : undefined;
    return lit = [
      ...notes.filter(n => n.from <= at && at < n.to).map(({ noteKey, ordinal }) => ({ noteKey, ordinal })),
      ...(place.ok && measure ? restsAt(rests, measure.measureIndex, place.value.metricOffset).map(span => ({ noteKey: span.key, ordinal: place.value.ordinal })) : []),
    ];
  };
}
