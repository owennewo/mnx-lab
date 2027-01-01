/** Media-clock playback; browser mechanics are injected through MediaPort. */
import { AUDIO_CAPABILITIES, type BackendSnapshot, type PlaybackBackend, type ScoreLoop, type ScorePosition } from './playbackBackend.ts';
import type { RecordingSyncMap } from './recordingSync.ts';
import type { Performance, WrittenOccurrence } from './performanceTypes.ts';
import { add, compare } from './time.ts';
export type MediaEvent = 'time' | 'playing' | 'pause' | 'waiting' | 'seeking' | 'seeked' | 'ended' | 'rate' | 'error';
export interface MediaPort {
  readonly currentTime: number;
  readonly duration: number;
  readonly paused: boolean;
  readonly ended: boolean;
  readonly seeking: boolean;
  readonly rate: number;
  readonly volume: number;
  readonly error: string | undefined;
  readonly kind?: 'audio' | 'youtube';
  readonly capabilities?: import('./playbackBackend.ts').PlaybackCapabilities;
  readonly clockReliable?: boolean;
  readonly clockIssue?: string;
  subscribe(listener: (event: MediaEvent) => void): () => void;
  prepare(): Promise<void>;
  play(): Promise<void>;
  pause(): void;
  seek(seconds: number): Promise<void>;
  setRate(rate: number): number;
  setVolume(volume: number): number;
  dispose(): void;
}
export class RecordingBackend implements PlaybackBackend {
  get capabilities() { return this.media.capabilities ?? AUDIO_CAPABILITIES; }
  get resumeOnSelect() { return this.media.kind !== 'youtube'; }
  private listeners = new Set<() => void>();
  private unsubscribe: () => void;
  private closed = false;
  private stopped = true;
  private waiting = false;
  private intent = false;
  private prepared = false;
  private generation = 0;
  private loop?: { start: number; end: number };
  private wrapping = false;
  private issue?: string;
  private invalidSync?: string;
  private written: WrittenByVisit = new Map();
  /** The master volume, and the recording's own level under it (studio-mix-layers.md). */
  private volume: number;
  private level = 1;
  constructor(readonly id: string, private readonly media: MediaPort, performance: Performance,
    private sync: RecordingSyncMap | null, syncIssue?: string) {
    this.invalidSync = syncIssue;
    this.volume = media.volume;
    this.index(performance);
    this.unsubscribe = media.subscribe(event => this.onMedia(event));
  }
  private index(performance: Performance) {
    this.written = writtenByVisit(performance);
  }
  /** An edit: a new performance for the same media. The written index is
   *  rebuilt and the sync swapped; the port — an element, an iframe — is not
   *  touched, and position is media time, so nothing moves. */
  replacePerformance(performance: Performance, sync: RecordingSyncMap | null, syncIssue?: string) {
    if (this.closed) return;
    this.index(performance);
    this.replaceSync(sync, syncIssue);
  }
  subscribe(listener: () => void) { this.listeners.add(listener); return () => { this.listeners.delete(listener); }; }
  private emit() { if (!this.closed) for (const listener of this.listeners) listener(); }
  private onMedia(event: MediaEvent) {
    if (this.closed) return;
    if (event === 'waiting' || event === 'seeking') this.waiting = true;
    if (event === 'playing' || event === 'seeked' || event === 'pause') this.waiting = false;
    if (event === 'playing') { this.stopped = false; this.intent = true; this.issue = undefined; }
    if (event === 'pause') this.intent = false;
    if (event === 'error') { this.issue = this.media.error || 'The audio could not be loaded.'; this.intent = false; this.media.pause(); }
    if (this.loop && this.intent && this.media.currentTime >= this.loop.end && !this.wrapping) {
      void this.wrap();
    } else if (event === 'ended' && !this.wrapping) {
      this.stopped = true; this.intent = false;
    }
    this.emit();
  }
  /** The media's time, to look up in the sync. Media keep whole microseconds, so sent to the first anchor they can stand just short of it. */
  private scoreTime({ bounds }: RecordingSyncMap) {
    const at = this.media.currentTime;
    return at < bounds.startSeconds && bounds.startSeconds - at < 1e-3 ? bounds.startSeconds : at;
  }
  get snapshot(): BackendSnapshot {
    const location = this.sync && !this.invalidSync && this.media.clockReliable !== false ? this.sync.positionAt(this.scoreTime(this.sync)) : null;
    const position = location?.ok ? location.value.position : null;
    const hidden = location?.ok ? location.value.hidePlayhead : false;
    const mediaPhase = !this.sync || this.invalidSync || this.media.clockReliable === false
      ? 'unmapped'
      : location?.ok
        ? 'mapped'
        : this.scoreTime(this.sync) < this.sync.bounds.startSeconds ? 'pre-roll' : 'post-roll';
    const durationSeconds = this.prepared && Number.isFinite(this.media.duration) && this.media.duration > 0
      ? this.media.duration : undefined;
    const state = this.stopped ? 'stopped' : this.media.paused ? 'paused'
      : this.waiting || this.media.seeking ? 'buffering' : 'playing';
    const highlight = !position || hidden || state === 'stopped' ? [] : soundingAt(this.written, position);
    return { sourceId: this.id, kind: this.media.kind ?? 'audio', state, scorePosition: position, highlight, hidePlayhead: hidden,
      rate: this.media.rate, volume: this.volume, mediaTime: this.media.currentTime,
      mediaPhase,
      ...(this.sync ? { mediaBounds: { startSeconds: this.sync.bounds.startSeconds,
        endSeconds: this.sync.bounds.endSeconds, ...(durationSeconds === undefined ? {} : { durationSeconds }) } } : {}),
      ...(durationSeconds === undefined ? {} : { mediaDuration: durationSeconds }),
      syncIssue: this.media.clockIssue || this.invalidSync,
      error: this.issue || this.media.error };
  }
  async prepare() {
    if (this.closed) throw new Error('Audio source is disposed.');
    await this.media.prepare();
    if (this.closed) return;
    if (this.media.kind !== 'youtube' && (!Number.isFinite(this.media.duration) || this.media.duration <= 0)) throw new Error('This audio has no finite playable duration.');
    this.prepared = true;
    if (this.sync && this.media.duration > 0 && this.sync.bounds.endSeconds > this.media.duration + 0.001)
      this.invalidSync = 'Sync timings extend beyond this audio file. Score following is unavailable.';
  }
  async play() {
    if (this.intent && !this.media.paused && !this.media.ended) return;
    const generation = ++this.generation;
    this.issue = undefined;
    this.intent = true;
    await this.prepare();
    if (this.closed || generation !== this.generation || !this.intent) return;
    if (this.media.ended || this.stopped) {
      await this.media.seek(this.loop?.start ?? 0);
      if (this.closed || generation !== this.generation || !this.intent) return;
    }
    this.stopped = false;
    this.waiting = true;
    try { await this.media.play(); }
    catch (error) {
      if (!this.closed && generation === this.generation) { this.intent = false; this.waiting = false; this.media.pause(); this.emit(); }
      throw error;
    }
    if (this.closed) return;
    if (generation === this.generation) this.emit();
  }
  pause() {
    if (this.closed) return;
    ++this.generation; this.intent = false; this.waiting = false; this.media.pause(); this.emit();
  }
  stop() {
    if (this.closed) return;
    this.pause(); this.stopped = true; this.issue = undefined;
    if (this.prepared) {
      const generation = this.generation;
      void this.media.seek(0).then(() => this.emit(), error => {
        if (!this.closed && generation === this.generation) { this.issue = String(error); this.emit(); }
      });
    }
    this.emit();
  }
  canSeek(position: ScorePosition) {
    if (!this.sync || this.invalidSync) return this.invalidSync || 'This recording has no usable sync data.';
    const time = this.sync.secondsAt(position);
    if (!time.ok) return time.diagnostic.message;
    if (this.prepared && this.media.duration > 0 && time.value > this.media.duration) return 'The requested score position is outside this audio file.';
    return null;
  }
  async seek(position: ScorePosition) {
    const problem = this.canSeek(position); if (problem) throw new Error(problem);
    const time = this.sync!.secondsAt(position);
    if (!time.ok) throw new Error(time.diagnostic.message);
    ++this.generation; this.issue = undefined; this.stopped = false;
    const seconds = this.loop && (time.value < this.loop.start || time.value >= this.loop.end) ? this.loop.start : time.value;
    await this.media.seek(seconds); this.emit();
  }
  /** Media-time seek, for a host that edits the sync itself: it cannot go
   *  through score positions, because the map is what is being made. */
  async seekMedia(seconds: number) {
    if (this.closed || !Number.isFinite(seconds)) return;
    ++this.generation; this.issue = undefined;
    await this.prepare();
    if (this.closed) return;
    this.stopped = false;
    const end = this.media.duration > 0 ? this.media.duration : Infinity;
    await this.media.seek(Math.min(Math.max(0, seconds), end)); this.emit();
  }
  /** A loop in media seconds; shares the score loop's wrap. */
  setMediaLoop(loop?: { start: number; end: number }) {
    ++this.generation;
    if (!loop) { this.loop = undefined; return; }
    if (!(loop.end - loop.start >= 0.001) || loop.start < 0) throw new Error('A media loop must cover at least one millisecond.');
    this.loop = { start: loop.start, end: loop.end };
    if (this.media.currentTime < loop.start || this.media.currentTime >= loop.end) void this.seekMedia(loop.start).catch(() => {});
  }
  /** Swap the sync map in place: the score follows an edit without the source
   *  being torn down and cued again. A loop is held in media seconds, so it
   *  stays where it was heard. */
  replaceSync(sync: RecordingSyncMap | null, syncIssue?: string) {
    if (this.closed) return;
    this.sync = sync;
    this.invalidSync = sync && this.prepared && this.media.duration > 0 && sync.bounds.endSeconds > this.media.duration + 0.001
      ? 'Sync timings extend beyond this audio file. Score following is unavailable.' : syncIssue;
    this.emit();
  }
  setRate(rate: number) { const value = this.media.setRate(rate); this.emit(); return value; }
  setVolume(volume: number) { this.volume = volume; this.media.setVolume(volume * this.level); this.emit(); return volume; }
  /** The recording's level under the master, 0–1. */
  setLevel(level: number) { this.level = Math.min(1, Math.max(0, level)); this.media.setVolume(this.volume * this.level); }
  /** The sync the score follows, when it has a usable one: what the synth plays along to. */
  get syncMap(): RecordingSyncMap | null { return this.invalidSync ? null : this.sync; }
  setLoop(loop?: ScoreLoop) {
    ++this.generation;
    if (!loop) { this.loop = undefined; return; }
    const problem = this.canSeek(loop.start) || this.canSeek(loop.end); if (problem) throw new Error(problem);
    const start = this.sync!.secondsAt(loop.start), end = this.sync!.secondsAt(loop.end);
    if (!start.ok || !end.ok || end.value - start.value < 0.001) throw new Error('An audio loop must cover at least one millisecond of mapped time.');
    this.loop = { start: start.value, end: end.value };
    if (this.media.currentTime < start.value || this.media.currentTime >= end.value) {
      const generation = this.generation;
      void this.seek(loop.start).catch(error => { if (!this.closed && this.generation === generation + 1) { this.issue = String(error); this.emit(); } });
    }
  }
  private async wrap() {
    if (!this.loop) return;
    this.wrapping = true; this.waiting = true;
    const generation = this.generation, start = this.loop.start;
    try {
      await this.media.seek(start);
      if (this.closed || generation !== this.generation || !this.intent) return;
      if (this.media.paused) await this.media.play();
    } catch (error) {
      if (!this.closed && generation === this.generation) { this.issue = String(error); this.pause(); }
    } finally {
      this.wrapping = false;
      if (!this.closed) this.emit();
    }
  }
  dispose() {
    if (this.closed) return;
    this.closed = true; ++this.generation; this.intent = false;
    this.unsubscribe(); this.listeners.clear(); this.media.dispose();
  }
}

/** A performance's written notes grouped by the performed visit they sound in. */
export type WrittenByVisit = ReadonlyMap<number, readonly WrittenOccurrence[]>;

export function writtenByVisit(performance: Performance): WrittenByVisit {
  const byVisit = new Map<number, WrittenOccurrence[]>();
  for (const w of performance.written) {
    const group = byVisit.get(w.ordinal) ?? [];
    group.push(w); byVisit.set(w.ordinal, group);
  }
  return byVisit;
}

/** The notes sounding at a place in the score: begun there or earlier in the visit, not yet released. */
export function soundingAt(written: WrittenByVisit, position: ScorePosition): { noteKey: string; ordinal: number }[] {
  return (written.get(position.ordinal) ?? [])
    .filter(w => compare(position.metricOffset, w.metricOffset) >= 0 && compare(position.metricOffset, add(w.metricOffset, w.metricDuration)) < 0)
    .map(w => ({ noteKey: w.noteKey, ordinal: w.ordinal }));
}
