/** Which listener heard a recording, and what it heard as it is kept. Apart from the listener itself (./hearSound.ts), which brings the model with it. Pure. */
import type { HeardNote } from './contract.ts';

/** Which ears they are. What an older one heard is not to be compared with: raise it when the model, its range or `ONSET` changes. */
export const EARS = 1;
/** Who heard a recording tuned like this, for keeping with what was heard. */
export const earsFor = (cents: number) => cents ? `${EARS}${cents > 0 ? '+' : ''}${Math.round(cents)}` : String(EARS);
/** What was heard, as it is kept: milliseconds and a pitch for each note. */
export const packNotes = (heard: readonly HeardNote[]) => heard.flatMap(n => [Math.round(n.time * 1000), n.midi]);
export const unpackNotes = (packed: readonly number[]): HeardNote[] => Array.from({ length: packed.length / 2 }, (_, i) => ({ time: packed[2 * i]! / 1000, midi: packed[2 * i + 1]! }));
