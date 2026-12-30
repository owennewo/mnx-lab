/** The practice passages the play-along page opens without a library: real documents, four bars played twice. The last two are for a ukulele (G C E A, with the high G). */
import type { MnxStructure } from '../model/mnx.ts';

export interface Passage {
  readonly id: string;
  readonly title: string;
  load(): Promise<MnxStructure>;
}
const document = (loaded: Promise<{ default: unknown }>) => loaded.then(module => module.default as MnxStructure);

export const PASSAGES: readonly Passage[] = [
  { id: 'repeating-pattern', title: 'Repeating pattern', load: () => document(import('./passages/repeating-pattern.mnx.json')) },
  { id: 'moving-hand', title: 'Moving hand', load: () => document(import('./passages/moving-hand.mnx.json')) },
  { id: 'slow-thumb-busy-fingers', title: 'Slow thumb, busy fingers', load: () => document(import('./passages/slow-thumb-busy-fingers.mnx.json')) },
  { id: 'semiquavers-and-triplets', title: 'Semiquavers and triplets', load: () => document(import('./passages/semiquavers-and-triplets.mnx.json')) },
  { id: 'ukulele-picking', title: 'Ukulele picking', load: () => document(import('./passages/ukulele-picking.mnx.json')) },
  { id: 'ukulele-techniques', title: 'Ukulele techniques', load: () => document(import('./passages/ukulele-techniques.mnx.json')) },
];
