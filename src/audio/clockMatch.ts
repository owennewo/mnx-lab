/**
 * Finds what one clock reads when another does, from messages that carry the first and arrive on
 * the second (docs/play-along.md). Pure.
 *
 * The usual difference over the last few seconds, not the least: an audio thread that has been held
 * up catches up in a burst, and for a moment its clock runs ahead of what it has truly done. It
 * keeps only a few seconds, because two crystals drift apart.
 */
/** Samples from the microphone, and the frame of its clock just after the last of them. */
export interface MicrophoneBlock { readonly end: number; readonly samples: Float32Array<ArrayBuffer> }

export class ClockMatch {
  /** The latest differences, oldest first, and when each was seen. */
  private readonly recent: { at: number; ahead: number }[] = [];
  constructor(private readonly keep = 4) {}
  /** Returns how far the arrival clock is ahead of the sent one. */
  observe(sent: number, arrived: number): number {
    const { recent, keep } = this;
    recent.push({ at: arrived, ahead: arrived - sent });
    while (recent[0]!.at < arrived - keep) recent.shift();
    return recent.map(r => r.ahead).sort((a, b) => a - b)[recent.length >> 1]!;
  }
}
