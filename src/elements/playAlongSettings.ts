/** How the reader follows a score, and what is drawn over the strings: plain data, so a shell can hold it without the views that use it. */
import type { Show } from '../playalong/painter.ts';

export { LAG_RANGE } from '../follow/lag.ts';
export type PlayAlongMode = 'keep-up' | 'microphone' | 'simulated' | 'loopback';
export interface PlayAlongSettings extends Show {
  mode: PlayAlongMode;
  /** Show where the simulated player, or the synth in Loopback, truly is. */
  truth: boolean;
  /** Loopback: seconds the synth is heard late, as last calibrated; null until then. */
  lag: number | null;
  /** Microphone: seconds the microphone alone is late, as last calibrated; null until then. */
  micLag: number | null;
}
export const DEFAULT_PLAY_ALONG: Readonly<PlayAlongSettings> = Object.freeze({ mode: 'keep-up', truth: false, lag: null, micLag: null, colour: true, right: true, tracks: true, boxes: true });
