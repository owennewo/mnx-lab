/**
 * Turns pitch strengths, a frame at a time, into the notes that began: a pitch and when
 * (docs/play-along.md). Pure.
 *
 * The strengths come from JIT-MPE as `@effetune/dsp` runs it (`NoteSpectrogram`): for each of the
 * 88 piano pitches, five bins of how likely it is to be sounding and how loud. A pitch that has
 * been quiet and becomes likely is a new note. One already sounding is a new note only if it also
 * gets much louder at once: strings that ring together swell and fade by themselves.
 */
export interface PitchFrame {
  /** The end of the frame, in seconds. */
  readonly time: number;
  /** Five to a semitone, from `FIRST_MIDI` up: probability, and loudness in dB. */
  readonly levels: ArrayLike<number>;
  readonly volumeDb: ArrayLike<number>;
}
export interface Onset { readonly time: number; readonly midi: number }

/** Tuned on mnx-lab's synth playing seven scores, clean and through a simulated small speaker and room. */
export const ONSET = {
  /** A pitch this likely sounds; for it to be new it was less likely than `quiet` in one of the last `before` frames. */
  sounding: 0.75, quiet: 0.3, before: 4,
  /** Frames after the first that it must go on sounding. */
  confirm: 2,
  /** A pitch already sounding is struck again if it grows by this many dB in about two frames. */
  struckAgain: 12,
  /** Frames before the same pitch can begin again. */
  rest: 4,
  /** A frame is reported this long after the note in it began, on average (seconds). */
  late: 0.037,
};
const FIRST_MIDI = 21, PITCHES = 88, BINS = 5, FRAME = 0.02;

export class OnsetDetector {
  /** The latest frames, oldest first; the one being judged is `confirm` from the end. */
  private readonly frames: { time: number; level: Float32Array; volume: Float32Array }[] = [];
  private readonly since = new Int32Array(PITCHES).fill(1e6);
  /** Every note that began before this has been reported. */
  until = -Infinity;
  push(frame: PitchFrame): Onset[] {
    const { before, confirm, sounding, quiet, struckAgain, rest, late } = ONSET, { frames, since } = this;
    const level = new Float32Array(PITCHES), volume = new Float32Array(PITCHES).fill(-200);
    for (let p = 0; p < PITCHES; p++) for (let b = p * BINS; b < (p + 1) * BINS; b++) {
      level[p] = Math.max(level[p]!, frame.levels[b]!);
      volume[p] = Math.max(volume[p]!, frame.volumeDb[b]!);
    }
    frames.push({ time: frame.time, level, volume });
    if (frames.length > before + 1 + confirm) frames.shift();
    if (frames.length < before + 1 + confirm) return [];
    const now = frames[before]!, onsets: Onset[] = [];
    this.until = now.time + FRAME - late;
    for (let p = 0; p < PITCHES; p++) {
      since[p]!++;
      if (since[p]! < rest) continue;
      let steady = true, least = 1;
      for (let i = before; i <= before + confirm; i++) steady &&= frames[i]!.level[p]! >= sounding;
      if (!steady) continue;
      for (let i = 0; i < before; i++) least = Math.min(least, frames[i]!.level[p]!);
      const rise = Math.max(now.volume[p]!, frames[before + 1]!.volume[p]!) - Math.min(frames[before - 1]!.volume[p]!, frames[before - 2]!.volume[p]!);
      if (least >= quiet && rise < struckAgain) continue;
      since[p] = 0;
      onsets.push({ time: now.time - late, midi: FIRST_MIDI + p });
    }
    return onsets;
  }
}
