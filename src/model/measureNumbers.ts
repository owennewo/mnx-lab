import type { MnxStructure } from './mnx.ts';

/** The number each written bar goes by, wherever one is named: declared numbers reset the sequence, including a declared pickup 0. */
export function displayedMeasureNumbers(mnx: Pick<MnxStructure, 'global'>): number[] {
  let number = 0;
  return mnx.global.measures.map(measure => {
    number = measure.number ?? number + 1;
    return number;
  });
}
