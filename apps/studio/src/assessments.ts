// Stars for the takes of a piece (src/follow/assessment.ts; docs/play-along.md, Stars): gets each one's log out of
// its file and what the listener heard in the original, and has a worker put them together. Nothing of a score is
// kept in the library: this browser remembers it until the build, the original or its sync is another.
import type { MnxStructure } from '../../../src/model/mnx.ts';
import { decodeRecordingSync } from '../../../src/model/recordingSync.ts';
import { ASSESSMENT, syncLines, type Assessment, type Original } from '../../../src/follow/assessment.ts';
import type { AssessorMessage, AssessorReply } from '../../../src/follow/assessor.worker.ts';
import type { FollowBar } from '../../../src/follow/contract.ts';
import { earsFor, packNotes, unpackNotes } from '../../../src/follow/ears.ts';
import type { LibraryClient } from '../../../src/storage/libraryClient.ts';
import { BUILD } from './build.ts';
import { readTakeLog, type Take } from './takes.ts';

/** `marked`: the score's opening tempo, which a rate is a share of. */
export interface NamedBar extends FollowBar { readonly label: string; readonly marked: number }
/** The bars of a score as a take knows them: repeats written out, in beats. */
export async function barsOf(document: MnxStructure | null): Promise<NamedBar[]> {
  if (!document) return [];
  const [{ compilePerformance }, { makeTimeline }] = await Promise.all([import('../../../src/audio/performance.ts'), import('../../../src/playalong/timeline.ts')]);
  const compiled = compilePerformance(document), made = compiled.ok ? makeTimeline(document, compiled.performance) : null;
  return made?.ok ? made.timeline.bars.map(({ from, to, label }) => ({ from, to, marked: made.timeline.bpm, label: label.replace(/^Bar /, '').replace(/, (.*)$/, ' ($1)') })) : [];
}
export interface OriginalRecording { readonly id: string; readonly kind: string; readonly syncpoints: unknown; readonly cents: number }
/** `original`: what there was to judge it by. `unheard`: a synced recording that nobody has listened to. `different`: it was heard, and did not serve. */
export interface Scored { readonly assessment: Assessment | null; readonly original: 'none' | 'unheard' | 'different' | 'heard' }
/** `done`: how much of it, from 0 to 1, where that is known. */
export interface Progress { working(what: string, done?: number): void; scored(id: string, scored: Scored): void }
/** More than the longest recording anybody plays along to, in seconds. */
const LONGEST = 20 * 60;

export class Assessor {
  private worker: Worker | null = null;
  private closed = false;
  private readonly client: LibraryClient;
  private readonly piece: string;
  constructor(client: LibraryClient, piece: string) { this.client = client; this.piece = piece; }
  close() { this.closed = true; this.worker?.terminate(); this.worker = null; }
  private ask(message: AssessorMessage, transfer: Transferable[] = [], progress: (done: number) => void = () => {}): Promise<Exclude<AssessorReply, { progress: number }>> {
    const worker = this.worker ??= new Worker(new URL('../../../src/follow/assessor.worker.ts', import.meta.url), { type: 'module' });
    return new Promise(resolve => {
      worker.onmessage = (event: MessageEvent<AssessorReply>) => { if ('progress' in event.data) progress(event.data.progress); else resolve(event.data); };
      worker.onerror = event => { event.preventDefault(); resolve({ problem: event.message || 'It could not be loaded.' }); };
      worker.postMessage(message, transfer);
    });
  }

  /** What the listener hears in a recording, from the library, or else from its sound if that is there. */
  private async heardIn({ id, kind, cents }: OriginalRecording, progress: Progress): Promise<Original['heard']> {
    const ears = earsFor(cents), { heard } = await this.client.recordingNotes(id);
    if (heard?.ears === ears) return unpackNotes(heard.notes);
    if (kind !== 'audio' || this.closed) return null;
    progress.working('Listening to the original recording, to judge by. This is done once.');
    const response = await fetch(this.client.recordingUrl(id));
    if (!response.ok) return null;
    const sound = await new OfflineAudioContext(1, 1, 48000).decodeAudioData(await response.arrayBuffer());
    if (this.closed || sound.duration > LONGEST) return null;
    const mono = new Float32Array(sound.length);
    for (let c = 0; c < sound.numberOfChannels; c++) sound.getChannelData(c).forEach((v, i) => { mono[i]! += v / sound.numberOfChannels; });
    const reply = await this.ask({ sound: mono, sampleRate: sound.sampleRate, cents }, [mono.buffer]);
    if (!('heard' in reply)) return null;
    await this.client.saveRecordingNotes(id, { ears, notes: packNotes(reply.heard) }).catch(() => {});
    return reply.heard;
  }
  /** The first synced recording that has been listened to or can be, else the first synced one. */
  private async original(recordings: readonly OriginalRecording[], bars: readonly FollowBar[], progress: Progress): Promise<Original | null> {
    let first: Original | null = null;
    for (const recording of recordings) {
      const sync = decodeRecordingSync(recording.syncpoints), lines = sync.ok ? syncLines(sync.value.points, bars) : [];
      if (lines.length < 2) continue;
      first ??= { lines, heard: null };
      const heard = await this.heardIn(recording, progress).catch(() => null);
      if (heard) return { lines, heard };
    }
    return first;
  }
  /** `all`: these are all the takes there are, so what is remembered of others can go. */
  async assess(takes: readonly Pick<Take, 'id' | 'file'>[], recordings: readonly OriginalRecording[], bars: readonly FollowBar[], progress: Progress, all = true) {
    const original = await this.original(recordings, bars, progress);
    if (this.closed) return;
    const place = `mnx-studio.stars.${this.piece}`, by = `${ASSESSMENT} ${BUILD} ${digest(JSON.stringify(original))}`, kept = remembered(place, by), now: Record<string, Scored> = all ? {} : { ...kept };
    for (const take of takes) {
      const { id } = take;
      let scored = kept[id];
      if (!scored) {
        const say = (done: number) => { if (!this.closed) progress.working('Assessing your take…', done); };
        say(0);
        try {
          const reply = await this.ask({ log: (await readTakeLog(this.client, take)).log, original }, [], say);
          const assessment = 'assessment' in reply ? reply.assessment : null;
          scored = { assessment, original: !original ? 'none' : !original.heard ? 'unheard' : assessment?.notes?.approximate ? 'different' : 'heard' };
        } catch { scored = { assessment: null, original: 'none' }; }
        if (this.closed) return;
      }
      if (scored.assessment) now[id] = scored;
      progress.scored(id, scored);
      try { localStorage.setItem(place, JSON.stringify({ by, scores: now })); } catch { /* worked out again next time */ }
    }
  }
}
function remembered(place: string, by: string): Record<string, Scored> {
  try { const kept = JSON.parse(localStorage.getItem(place) ?? 'null') as { by: string; scores: Record<string, Scored> } | null; return kept?.by === by ? kept.scores : {}; } catch { return {}; }
}
function digest(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193);
  return (h >>> 0).toString(36);
}
