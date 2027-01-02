/** How the instrument is set up before the first note: its tuning and capo (docs/play-along.md). Pure. */
import { GUITAR_TUNING, midiOfMnxPitch, type TabPositionContext } from '../engine/tab/guitarPositions.ts';
import { tuningName } from '../model/libraryTags.ts';

export interface Peg {
  readonly string: number;
  /** The note it is tuned to without the capo, as printed tab names one: no octave. */
  readonly letter: string;
  /** Not where standard guitar has it. Only ever so of six strings: nothing else has a standard to differ from. */
  readonly moved: boolean;
}
export interface Setup {
  /** Top line first. */
  readonly pegs: readonly Peg[];
  /** What to do before playing, the capo first; empty for a standard tuning with no capo. */
  readonly words: readonly string[];
}

export function setupOf({ strings, capo }: TabPositionContext): Setup {
  const guitar = strings.length === GUITAR_TUNING.length;
  const pegs = [...strings].sort((a, b) => a.string - b.string).map(({ string, pitch }): Peg => {
    const alter = pitch.alter ?? 0;
    return { string, letter: pitch.step + (alter > 0 ? '#' : 'b').repeat(Math.abs(alter)), moved: guitar && GUITAR_TUNING[string - 1] !== midiOfMnxPitch(pitch) };
  });
  const name = tuningName(strings) ?? (!guitar || pegs.some(p => p.moved) ? pegs.map(p => p.letter).reverse().join('') : 'standard');
  return { pegs, words: [...(capo > 0 ? [`Capo ${capo}`] : []), ...(/\bstandard$/.test(name) ? [] : [name[0]!.toUpperCase() + name.slice(1)])] };
}
