// Does a sync play what the recording plays? The search's own numbers score the bar lines it
// proposed; this scores what the PLAYER would do with the sync as stored — its segments read
// against the bars as they are now, through its own map — note by note against what was heard.
// Run 9 is why: copied bars of 12 eighths over segments of 8 played 1.5× fast from bar 80 while
// every number the search reported looked fine, and it took the owner's ears to find it.
import { linearizePasses } from '../../src/model/passes.ts';
import { decodeSyncSegments, playingSyncpoints, staleSegmentBars, type SyncSegments } from '../../src/model/syncSegments.ts';
import { compilePerformance } from '../../src/audio/performance.ts';
import { createRecordingSync, performedBarBeats } from '../../src/audio/recordingSync.ts';
import { ZERO, subtract, compare, add } from '../../src/audio/time.ts';
import type { MnxStructure } from '../../src/model/mnx.ts';

export interface VerifiedBar { ordinal: number; bar: number; seconds: number | null; notes: number; found: number }
export interface SyncProblem { code: 'no-sync' | 'stale-segments' | 'bar-lines' | 'weak-run' | 'past-the-end'; message: string; bars: number[] }
export interface SyncVerdict {
  ok: boolean;
  bars: VerifiedBar[];
  /** Written notes (dead notes aside: a slap has no pitch to find) answered by a heard note of their pitch class. */
  found: number; notes: number; foundFraction: number;
  /** The same, with the sync slid off by a few tenths of a second: what lookalike music scores anyway. */
  chance: number;
  problems: SyncProblem[];
}
/**
 * What was heard, in the score's pitch: a recording whose stored tuning is a semitone or more off the
 * score (the capo 2 take of a capo 1 score carries +100 cents) sounds that far up, so its notes come
 * down by the tuning in whole semitones, less what `transcribe --retune` already took off (its
 * `retune.semitones`). Under half a semitone moves nothing: those notes round to the score's names.
 */
export function heardInScorePitch<T extends { pitch: number }>(heard: readonly T[], tuningCents: number | null, alreadyShifted = 0): { heard: T[]; semitones: number } {
  const semitones = (Math.round((tuningCents ?? 0) / 100) - alreadyShifted) || 0;   // never -0
  return { heard: semitones ? heard.map(h => ({ ...h, pitch: h.pitch - semitones })) : [...heard], semitones };
}
const TOLERANCE = 0.07;                // seconds: a heard note answers a written one (the search's)
const BAR_LINE_TOLERANCE = 0.08;       // seconds: the owner does not notice under this (RUNS.md)
const WEAK = 0.5, WEAK_RUN = 4;        // a stretch this long, this far under, has left the recording
const SHIFTS = [-0.9, -0.65, -0.4, 0.35, 0.6, 0.85];
/** Seconds a sync keeps clear of the download's end. The player is told the length by the stream it
 *  plays, and one video's streams disagree: wdfaJ4ZXYc4's run 160.320–160.449 s, its download 160.334 s
 *  — the shortest 0.014 s under it. Its stored sync ends at 160.30 s and plays. */
const MEDIA_END_MARGIN = 0.03;

/**
 * `mediaSeconds`: how long the recording is. The player refuses a sync any of whose times lies past
 * the end of its media (`recordingBackend.ts`: score following is then off for the WHOLE recording),
 * so a bar line there fails the verdict. Little Drummer Boy's tag was placed by hand to 161.30 s —
 * where the transcription's last notes ended — on a 160.33 s download of a video YouTube calls 160.36 s;
 * verify said OK and the cursor never moved. The transcription is not the clock: the audio file is.
 */
export function verifySync(input: { document: MnxStructure; sync: { syncpoints: unknown; syncSegments?: unknown }; heard: readonly { start: number; pitch: number }[]; mediaSeconds?: number }): SyncVerdict {
  const { document, sync } = input;
  const heard = [...input.heard].sort((a, b) => a.start - b.start), starts = heard.map(h => h.start);
  const answered = (t: number, pc: number) => {
    let lo = 0, hi = starts.length;
    while (lo < hi) { const mid = (lo + hi) >>> 1; if (starts[mid] < t - TOLERANCE) lo = mid + 1; else hi = mid; }
    for (; lo < starts.length && starts[lo] <= t + TOLERANCE; lo++) if (heard[lo].pitch % 12 === pc) return true;
    return false;
  };
  const verdict = (bars: VerifiedBar[], chance: number, problems: SyncProblem[]): SyncVerdict => {
    const notes = bars.reduce((sum, b) => sum + b.notes, 0), found = bars.reduce((sum, b) => sum + b.found, 0);
    return { ok: !problems.length, bars, found, notes, foundFraction: notes ? found / notes : 0, chance, problems };
  };
  const passes = linearizePasses(document), compiled = compilePerformance(document, passes);
  if (!compiled.ok) return verdict([], 0, [{ code: 'no-sync', message: `the score does not compile: ${JSON.stringify(compiled.diagnostics)}`, bars: [] }]);
  const { performance } = compiled;
  const beatsOf = (segments: SyncSegments) => performedBarBeats(performance, compiled.writtenBarDurations, segments);
  const playing = playingSyncpoints(sync, beatsOf);
  const map = createRecordingSync(playing.syncpoints, compiled, passes);
  if (!map.ok) return verdict([], 0, [{ code: 'no-sync', message: map.diagnostic.message, bars: [] }]);

  // Every written attack, as the player places it: the map's time for its place in its bar.
  const bars: VerifiedBar[] = [], attacks: { bar: number; time: number; pc: number }[] = [];
  for (const m of performance.measures) {
    const at = map.value.secondsAt({ ordinal: m.ordinal, metricOffset: ZERO });
    const row: VerifiedBar = { ordinal: m.ordinal, bar: m.measureIndex + 1, seconds: at.ok ? at.value : null, notes: 0, found: 0 };
    bars.push(row);
    if (!at.ok) continue;
    const end = add(m.position, m.duration);
    for (const s of performance.sounding) {
      if (compare(s.position, m.position) < 0 || compare(s.position, end) >= 0 || s.damped || s.noReattack) continue;
      const time = map.value.secondsAt({ ordinal: m.ordinal, metricOffset: subtract(s.position, m.position) });
      if (!time.ok) continue;
      row.notes++;
      if (answered(time.value, s.midi % 12)) row.found++;
      attacks.push({ bar: row.ordinal, time: time.value, pc: s.midi % 12 });
    }
  }
  const chance = attacks.length ? SHIFTS.reduce((sum, d) => sum + attacks.filter(a => answered(a.time + d, a.pc)).length / attacks.length, 0) / SHIFTS.length : 0;

  const problems: SyncProblem[] = [];
  if (input.mediaSeconds !== undefined) {
    const points = (Array.isArray(playing.syncpoints) ? playing.syncpoints : []) as unknown[];
    const late = points.filter((p): p is number[] => Array.isArray(p) && typeof p[1] === 'number' && p[1] > input.mediaSeconds! - MEDIA_END_MARGIN);
    if (late.length) problems.push({ code: 'past-the-end', bars: late.map(p => p[0] + 1),
      message: `${late.length} sync times lie past the recording's end (${input.mediaSeconds.toFixed(2)} s, less ${MEDIA_END_MARGIN} s for the streams' disagreement; the last at ${Math.max(...late.map(p => p[1])).toFixed(2)} s): the player turns score following off for the whole recording` });
  }
  const decoded = sync.syncSegments == null ? null : decodeSyncSegments(sync.syncSegments);
  if (decoded?.ok) {
    const stale = staleSegmentBars(decoded.value, beatsOf(decoded.value));
    if (stale.length) problems.push({ code: 'stale-segments', bars: stale.map(i => i + 1), message: `${stale.length} performed bars are not as long as the sync's segments count: the player runs them at the wrong speed` });
    // A sync of one segment a bar says exactly where each bar starts: the player must agree.
    if (decoded.value.segments.every(s => /^Bar \d+/.test(s.name))) {
      const off = bars.filter(b => b.seconds !== null && b.ordinal < decoded.value.cuts.length && Math.abs(b.seconds - decoded.value.cuts[b.ordinal]) > BAR_LINE_TOLERANCE);
      if (off.length) problems.push({ code: 'bar-lines', bars: off.map(b => b.ordinal + 1), message: `${off.length} bar lines play more than ${BAR_LINE_TOLERANCE * 1000} ms from where the sync cuts them` });
    }
  }
  // A long stretch the recording does not answer: bars without written notes neither count nor break it.
  let run: VerifiedBar[] = [];
  const close = () => {
    if (run.length >= WEAK_RUN) problems.push({ code: 'weak-run', bars: run.map(b => b.ordinal + 1), message: `performed bars ${run[0].ordinal + 1}–${run.at(-1)!.ordinal + 1}: under ${WEAK * 100}% of the written notes heard, ${run.length} bars running` });
    run = [];
  };
  for (const b of bars) {
    if (b.notes < 3) continue;
    if (b.found / b.notes < WEAK) run.push(b); else close();
  }
  close();
  return verdict(bars, chance, problems);
}

/** The verdict in lines, and whether it passed: what `sync` and `verify` print. */
export function verdictLines(v: SyncVerdict): string[] {
  const placed = v.bars.filter(b => b.seconds !== null).length;
  return [
    `verify: ${v.ok ? 'OK' : 'FAILED'} — as the player would play it, ${(v.foundFraction * 100).toFixed(0)}% of ${v.notes} written notes heard against ${(v.chance * 100).toFixed(0)}% by chance; ${placed} of ${v.bars.length} performed bars placed`,
    ...v.problems.map(p => `  ✗ ${p.message}${p.bars.length ? ` (bars ${p.bars.length > 12 ? `${p.bars.slice(0, 12).join(' ')} …` : p.bars.join(' ')})` : ''}`),
  ];
}

/** A PCM WAV's length in seconds, from its header: the `fmt ` chunk's byte rate and the `data` chunk's size. */
export function wavSeconds(bytes: Uint8Array): number | undefined {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const tag = (at: number) => String.fromCharCode(...bytes.subarray(at, at + 4));
  if (bytes.length < 12 || tag(0) !== 'RIFF' || tag(8) !== 'WAVE') return undefined;
  let byteRate: number | undefined;
  for (let at = 12; at + 8 <= bytes.length;) {
    const size = view.getUint32(at + 4, true);
    if (tag(at) === 'fmt ') byteRate = view.getUint32(at + 16, true);
    else if (tag(at) === 'data') return byteRate ? Math.min(size, bytes.length - at - 8) / byteRate : undefined;
    at += 8 + size + (size & 1);
  }
  return undefined;
}
