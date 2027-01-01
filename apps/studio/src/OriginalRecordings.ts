// Original, the first half of the Recordings panel: the recordings of the piece to play along with (a YouTube video or a
// sound file), which of them plays, and what is to be said of their sync. What its owner played is the other half
// (PerformancesSheet.ts). Whether one sounds, and how loud, is the Mix's (MixSheet.ts). It owns nothing: every change leaves as an event.
import { LitElement, css, html, nothing, svg } from 'lit';
import { customElement, property } from 'lit/decorators.js';
import type { LibraryRecording } from '../../../src/storage/libraryClient.ts';
import type { MnxDocument } from '../../../src/model/mnx.ts';
import type { MixLayers } from '../../../src/elements/Player.ts';
import { linearizePasses } from '../../../src/model/passes.ts';
import { compilePerformance } from '../../../src/audio/performance.ts';
import { syncSummary, type SyncSummary } from './syncSummary.ts';
import { isImportedSync, storedScoreShape, storedSyncSegments } from '../../../src/model/recordingAttachment.ts';
import { performedBarBeats } from '../../../src/audio/recordingSync.ts';
import { staleSegmentBars } from '../../../src/model/syncSegments.ts';

const line = (d: string, px: number) => svg`<svg width=${px} height=${px} viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d=${d}></path></svg>`;
const pencil = line('M4 20h4l10-10-4-4L4 16v4zM13 7l4 4', 13);
const plus = line('M12 5v14M5 12h14', 13);
const warnMark = line('M12 4l9 16H3zM12 10v4M12 17v.5', 14);
const ICON = { video: 'M5 5h14a2.5 2.5 0 0 1 2.5 2.5v9a2.5 2.5 0 0 1-2.5 2.5H5a2.5 2.5 0 0 1-2.5-2.5v-9A2.5 2.5 0 0 1 5 5zM10 9l5 3-5 3z', audio: 'M4 10v4M8 7v10M12 4v16M16 8v8M20 11v2' };

@customElement('mnx-studio-originals')
export class OriginalRecordings extends LitElement {
  /** The piece's playable recordings, as the library stores them. */
  @property({ attribute: false }) recordings: readonly LibraryRecording[] = [];
  @property({ attribute: false }) document: MnxDocument | null = null;
  /** `synth` or the id of the recording playing (or asked for). */
  @property() activeId = 'synth';
  /** The recording that plays when the layer is on: the one playing, else the last chosen. */
  @property() chosenId: string | null = null;
  @property({ attribute: false }) layers: MixLayers = { synth: true, click: false, clickLevel: 0.6, recordingLevel: 1, synthLevel: 1 };
  /** The live score-follow warning for the active recording. */
  @property() syncWarning = '';
  @property({ type: Boolean }) canAdd = false;
  /** The score as a recording sees it now; an imported sync stamped with another shape may be out of date. */
  @property() scoreShape = '';
  private compiled?: ReturnType<typeof compilePerformance>;
  private passes?: ReturnType<typeof linearizePasses>;

  static styles = css`
    :host { display: block; color: var(--ink); font-size: 14px; }
    section { display: flex; flex-direction: column; gap: 4px; padding: 4px 12px 12px; }
    h3 { margin: 0; padding: 0 6px; font-size: 13px; font-weight: 600; }
    button { font: inherit; color: inherit; background: transparent; cursor: pointer; }
    button:focus-visible { outline: 2px solid var(--accent); outline-offset: 1px; }
    button.plain { border: 0; width: 28px; height: 28px; padding: 0; display: grid; place-items: center; color: var(--ink-3, var(--ink-dim)); }
    button.plain:hover { color: var(--ink); }
    .choice { display: flex; align-items: center; }
    .pick { flex: 1; min-width: 0; display: flex; align-items: center; gap: 10px; height: 30px; padding: 0 6px; border: 0; text-align: left; font-size: 13px; color: var(--ink-2); }
    .pick > span:last-child { overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
    .pick[aria-checked='true'] { color: var(--ink); font-weight: 600; }
    .one { flex: 1; min-width: 0; display: flex; align-items: center; gap: 10px; height: 30px; padding: 0 6px; font-size: 13px; font-weight: 600; }
    .one > span { overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
    .one > .icon { display: grid; color: var(--ink-2); }
    .alarm { flex: none; display: grid; color: light-dark(#a12121, #ffb4ab); }
    .add { align-self: flex-start; display: flex; align-items: center; gap: 10px; height: 30px; padding: 0 6px; border: 0; font-size: 13px; color: var(--ink-3); }
    .add:hover { color: var(--ink); }
    .dot { width: 12px; height: 12px; flex: none; box-sizing: border-box; border-radius: 50%; border: 1.5px solid var(--ink-3); }
    [aria-checked='true'] .dot { border: 3.5px solid var(--accent); }
    .diagnostic { margin: 2px 0 4px; font-size: 13px; padding: 10px; background: light-dark(#efeeeb, #343330); line-height: 1.5; }
    .empty { margin: 0; padding: 4px 6px 2px; font-size: 13px; color: var(--ink-dim, var(--ink-3)); }
  `;

  protected willUpdate(changed: Map<PropertyKey, unknown>) {
    if (changed.has('document') && this.document) {
      this.passes = linearizePasses(this.document.mnxJson);
      this.compiled = compilePerformance(this.document.mnxJson, this.passes);
    }
  }
  private emit<T>(type: string, detail?: T) { this.dispatchEvent(new CustomEvent<T>(type, { detail, bubbles: true, composed: true })); }
  /** An imported sync whose bars have moved since it was last known good. */
  private outOfDate(row: LibraryRecording): boolean {
    const stamped = isImportedSync(row) ? storedScoreShape(row.provenance) : null;
    return !!stamped && !!this.scoreShape && stamped !== this.scoreShape;
  }
  /** Bars a one-segment-a-bar sync no longer counts right: they play at the wrong speed. */
  private staleBars(row: LibraryRecording): number[] {
    const segments = storedSyncSegments(row.provenance), compiled = this.compiled;
    return segments && compiled?.ok ? staleSegmentBars(segments, performedBarBeats(compiled.performance, compiled.writtenBarDurations, segments)) : [];
  }
  /** How a recording follows this score. */
  private follows(summary: SyncSummary, active: boolean, outOfDate = false) {
    if (summary.warning || (active && this.syncWarning)) return 'sync warning';
    if (outOfDate) return 'may be out of date';
    if (!summary.points.length) return 'no sync points';
    return summary.coverage === 'full' ? 'follows the whole score' : 'follows part of the score';
  }
  /** The one playing, else the last chosen, else the first. */
  private get chosen(): LibraryRecording | undefined {
    return this.recordings.find(r => r.id === this.activeId) ?? this.recordings.find(r => r.id === this.chosenId) ?? this.recordings[0];
  }
  render() {
    const chosen = this.chosen, on = this.activeId !== 'synth' && !!chosen;
    const icon = chosen?.kind === 'audio' ? ICON.audio : ICON.video;
    const add = this.canAdd ? html`<button class="add" type="button" aria-label="Add recording" title="Add a recording" @click=${() => this.emit('recording-add')}>${plus}<span>Add recording</span></button>` : nothing;
    return html`<section aria-label="Original">
      <h3>Original</h3>
      ${!chosen
        ? html`<p class="empty">${this.canAdd ? 'None yet: add a YouTube video or an audio file to play along to.' : 'None.'}</p>${add}`
        : html`<div>
            ${this.recordings.length > 1
              ? html`<div role="radiogroup" aria-label="Which recording">${this.recordings.map(r => html`<div class="choice">
                  <button class="pick" type="button" role="radio" aria-checked=${r.id === chosen.id} data-source=${r.id}
                    @click=${() => this.emit('recording-choose', { id: r.id })}><span class="dot"></span><span>${r.name ?? 'Unnamed recording'}</span>${this.alarmMark(r, on && r.id === chosen.id)}</button>
                  ${this.editButton(r)}
                </div>`)}</div>`
              : html`<div class="choice"><span class="one"><span class="icon">${line(icon, 15)}</span><span>${chosen.name ?? 'Unnamed recording'}</span>${this.alarmMark(chosen, on)}</span>${this.editButton(chosen)}</div>`}
            ${add}
            ${this.recordingNotes(chosen, on)}
          </div>`}
    </section>`;
  }
  private editButton(r: LibraryRecording) {
    return html`<button class="plain" type="button" data-edit=${r.id} aria-label=${`Edit ${r.name ?? 'recording'}`}
      title="Edit the recording and its sync" @click=${() => this.emit('recording-edit', { id: r.id })}>${pencil}</button>`;
  }
  /** Why a recording's sync is not to be trusted — a mark by its name, its words in the title. */
  private alarm(row: LibraryRecording, active: boolean): string {
    const follows = this.follows(syncSummary(row, this.compiled, this.passes), active, this.outOfDate(row) || this.staleBars(row).length > 0);
    return follows === 'sync warning' || follows === 'may be out of date' ? follows : '';
  }
  private alarmMark(row: LibraryRecording, active: boolean) {
    const alarm = this.alarm(row, active);
    return alarm ? html`<span class="alarm" data-alarm=${alarm} role="img" aria-label=${`Sync: ${alarm}`} title=${`Sync: ${alarm}`}>${warnMark}</span>` : nothing;
  }

  /** What the recording playing needs said: a sync gone stale, a sync warning, or none to follow by. */
  private recordingNotes(row: LibraryRecording, on: boolean) {
    const summary = syncSummary(row, this.compiled, this.passes);
    const outOfDate = this.outOfDate(row), stale = this.staleBars(row);
    const points = summary.points.length;
    const warning = on && (this.syncWarning || summary.warning || summary.dropped);
    // The synth and the click follow the recording's sync: without one they have nothing to go by.
    const alone = on && (this.layers.synth || this.layers.click) && (!points || summary.warning);
    return html`
      ${outOfDate && on
        ? html`<div class="diagnostic" role="status" data-out-of-date><strong>May be out of date:</strong> the score's bars have changed since this sync was made. It counts bars by number, so everything after the change may now be early or late. Make a new sync in the sync bar to replace it.</div>`
        : nothing}
      ${stale.length && on
        ? html`<div class="diagnostic" role="status" data-out-of-date data-stale-bars=${stale.length}><strong>May be out of date:</strong> ${stale.length === 1 ? `bar ${stale[0]! + 1} has` : `${stale.length} bars, from bar ${stale[0]! + 1}, have`} changed length since this sync was made, so ${stale.length === 1 ? 'it plays' : 'they play'} at the wrong speed and later bars drift. Make a new sync in the sync bar to replace it.</div>`
        : nothing}
      ${warning
        ? html`<div class="diagnostic" role="status"><strong>Sync warning:</strong> ${this.syncWarning || (summary.warning ? summary.message : `${summary.dropped} out-of-range sync ${summary.dropped === 1 ? 'point' : 'points'} dropped.`)} Score following and seeking may be unavailable.</div>`
        : nothing}
      ${alone && !warning
        ? html`<div class="diagnostic" role="status" data-unsynced>The synth and the click play along once this recording is synced to the score: open the sync bar in the tray.</div>`
        : nothing}`;
  }
}
declare global { interface HTMLElementTagNameMap { 'mnx-studio-originals': OriginalRecordings } }
