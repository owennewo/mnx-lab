/**
 * Finds what one clock reads when another does, from messages that carry the first and arrive on
 * the second (docs/play-along.md). Pure.
 *
 * Messages are late by a varying amount and never early, so the least late one is the best
 * witness. Older ones are let go in turns, because two crystals drift apart.
 */
/** Samples from the microphone, and the frame of its clock just after the last of them. */
export interface MicrophoneBlock { readonly end: number; readonly samples: Float32Array<ArrayBuffer> }

export class ClockMatch {
  private readonly best: number[] = [];
  private since = 0;
  constructor(private readonly keep = 10) {}
  /** Returns how far the arrival clock is ahead of the sent one. */
  observe(sent: number, arrived: number): number {
    if (!this.best.length || arrived - this.since > this.keep) { this.best.unshift(Infinity); this.best.length = Math.min(2, this.best.length); this.since = arrived; }
    this.best[0] = Math.min(this.best[0]!, arrived - sent);
    return Math.min(...this.best);
  }
}
