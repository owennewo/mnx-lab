// Play or record: what the footer's one button does next, and how it sounds (docs/play-along.md, One button).
// It opens from the name beside that button and stands over it, in the left column, in a video's place: opening it stops what plays
// or records, and choosing what to load closes it.
//
// ONE thing is loaded: a new take, which the button records, or something to listen to: an original recording
// (OriginalRecordings.ts), a take (PerformancesSheet.ts), or the synth. Loading starts nothing. Under it is what
// sounds ALONG WITH it: the synth, unless it is what is loaded, and the click; or, before a take, the tick. Then the
// parts and their instruments, which the synth plays and the score shows, and the master volume.
// It took the place of the Mix and the Recordings panels (2027-01-01).
//
// It owns nothing: every change leaves as an event for the page to store and hand to the
// viewer and the player. Instruments play on the synth (core-campaign-synth.md Phase 6):
// a factory design, or a part rig imported from the synth's app.
import { LitElement, css, html, nothing, svg } from 'lit';
import { customElement, property, state } from 'lit/decorators.js';
import type { LibraryClient, LibraryRecording } from '../../../src/storage/libraryClient.ts';
import type { MnxDocument } from '../../../src/model/mnx.ts';
import type { PartMix, PartMixEntry } from '../../../src/audio/partMix.ts';
import type { MixLayers } from '../../../src/elements/Player.ts';
import { BASIC_KEYS, BASIC_KIT, parsePartRig, type FactoryDesign } from '../../../src/audio/hostInstruments.ts';
import type { RoutedPart } from '../../../src/audio/hostSetup.ts';
import { linearizePasses } from '../../../src/model/passes.ts';
import { compilePerformance } from '../../../src/audio/performance.ts';
import { playbackNotes } from './playbackNotes.ts';
import type { OriginalRecording } from './assessments.ts';
import type { Take } from './takes.ts';
import { rowStyles } from './loadRow.ts';
import './OriginalRecordings.ts';
import './PerformancesSheet.ts';

/** Loaded: a take to be, or the synth; anything else is the id of a recording or a take. */
export const NEW_TAKE = 'new', SYNTH = 'synth';

export interface MixPart {
  /** The part's index in the document. */
  index: number;
  name: string;
  /** Strings and capo, or "Percussion". */
  detail: string;
  /** Plays only kit voices. */
  kit: boolean;
}

const cross = html`<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"></path></svg>`;
const glyph = (d: string, px: number) => svg`<svg width=${px} height=${px} viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d=${d}></path></svg>`;
const ICON = {
  synth: 'M3 5h18v14H3zM9 5v9M15 5v9',
  click: 'M7 21h10L14 4h-4L7 21zM12 15l6-9',
};
const eye = (off: boolean) => svg`<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z"></path><circle cx="12" cy="12" r="3"></circle>${off ? svg`<path d="M4 4l16 16"></path>` : nothing}</svg>`;

@customElement('mnx-studio-play-panel')
export class PlayPanel extends LitElement {
  // ── what plays ──
  /** The piece's playable recordings, as the library stores them. */
  @property({ attribute: false }) recordings: readonly LibraryRecording[] = [];
  @property({ attribute: false }) document: MnxDocument | null = null;
  /** What is loaded: NEW_TAKE, SYNTH, or a recording's or a take's id. */
  @property() loaded = SYNTH;
  /** The live score-follow warning for the recording loaded, and the score as a recording sees it. */
  @property() syncWarning = '';
  @property() scoreShape = '';
  /** There is a library to keep recordings and takes in. */
  @property({ attribute: false }) client: LibraryClient | null = null;
  @property({ attribute: false }) pieceId = '';
  /** What takes are judged against. */
  @property({ attribute: false }) originals: readonly OriginalRecording[] = [];
  /** Takes played here that the library may not have yet, how many there have been, and the one that can be had back once deleted. */
  @property({ attribute: false }) fresh: readonly Take[] = [];
  @property({ attribute: false }) latest = 0;
  @property({ attribute: false }) undoable: string | null = null;
  /** A tick goes on after the count, in a take. */
  @property({ type: Boolean }) tick = false;
  /** What sounds: `synth` is whether it plays along with a recording. */
  @property({ attribute: false }) layers: MixLayers = { synth: true, click: false, clickLevel: 0.6, recordingLevel: 1, synthLevel: 1 };
  // ── the mix ──
  @property({ attribute: false }) parts: readonly MixPart[] = [];
  /** Part indices off the score (not `hidden`, which every element already owns). */
  @property({ attribute: false }) hiddenParts: readonly number[] = [];
  @property({ attribute: false }) mix: PartMix = {};
  /** How each part is routed, why when it is not what was asked, and the guitar designs. */
  @property({ attribute: false }) routing: readonly RoutedPart[] = [];
  @property({ attribute: false }) routingNotes: readonly { partIndex: number; message: string }[] = [];
  @property({ attribute: false }) designs: readonly FactoryDesign[] = [];
  /** The master volume, 0–1: the tray's. */
  @property({ type: Number }) master = 0.7;
  // ── the synth on this device ──
  /** Light plays at 32 kHz, a third less work. */
  @property() sound: 'full' | 'light' = 'full';
  /** Sound a note the editor's cursor lands on (roadmap: core-note-audition). */
  @property({ type: Boolean }) auditionNotes = true;

  /** A rig file that could not be imported, by part. */
  @state() private importProblem: { index: number; message: string } | null = null;
  private compiled?: ReturnType<typeof compilePerformance>;
  private passes?: ReturnType<typeof linearizePasses>;

  static styles = [rowStyles, css`
    :host {
      box-sizing: border-box; position: relative; display: flex; flex-direction: column;
      width: 420px; max-width: 100%; height: 100%;
      border-right: 1px solid var(--frame-line, var(--line));
      background: light-dark(oklch(0.975 0.006 75), oklch(0.215 0.006 70));
      color: var(--ink); font-size: 14px;
    }
    .scroll { flex: 1; min-height: 0; overflow: auto; display: flex; flex-direction: column; }
    button { font: inherit; color: inherit; background: transparent; border: 1px solid var(--frame-line, var(--line)); border-radius: 0; cursor: pointer; }
    button:disabled { opacity: 0.4; cursor: default; }
    button:focus-visible, select:focus-visible, input:focus-visible { outline: 2px solid var(--accent); outline-offset: 1px; }
    header { display: flex; align-items: center; height: 40px; flex: none; padding: 0 8px 0 16px; }
    header b { flex: 1; font-size: 15px; font-weight: 600; }
    button.plain { border: 0; width: 28px; height: 28px; padding: 0; display: grid; place-items: center; color: var(--ink-3); }
    button.plain:hover { color: var(--ink); background: var(--frame-press, var(--hover)); }

    /* ── a layer: its toggle (the tray's), then its rows ── */
    section { display: flex; flex-direction: column; gap: 4px; padding: 8px 12px 10px; }
    .along { border-top: 1px solid var(--frame-line, var(--line)); margin-top: 8px; }
    .along h3 { padding: 4px 6px; }
    /* Every level in one column at the right, the same width (just under half the panel): a layer's in
       its heading, a part's in its row, the master's in its bar. */
    .head { display: flex; align-items: center; gap: 10px; min-height: 30px; }
    .head .grow { flex: 1; }
    .head input[type='range'] { width: 160px; flex: none; }
    .head .hint { font-size: 12px; color: var(--ink-3); }
    .layer { display: flex; align-items: center; gap: 7px; height: 30px; padding: 0 10px; border: 0; font: 600 12px/1 var(--sans, inherit);
      background: var(--tray-cell, light-dark(oklch(0.91 0.012 75), oklch(0.3 0.008 70))); color: var(--ink-3); }
    .layer:hover:not(:disabled):not([aria-pressed='true']) { color: var(--ink); }
    .layer[aria-pressed='true'] { background: var(--ink); color: var(--paper, #fff); }
    .layer[aria-pressed='true']:hover { color: color-mix(in oklab, var(--paper, #fff), var(--ink) 45%); }
    .rows { display: flex; flex-direction: column; }
    /* Every row one grid, so every slider is the same length and lines up. */
    .ch { display: grid; grid-template-columns: 28px minmax(0, 1fr) 160px; align-items: center; column-gap: 8px; min-height: 40px;
      border-bottom: 1px solid light-dark(oklch(0.92 0.008 70), oklch(0.28 0.006 70)); }
    .ch:last-child { border-bottom: 0; }
    /* A lone part has no slider of its own (the Synth heading's is its level): its sound takes the room. */
    .ch.lone { grid-template-columns: 28px minmax(0, 1fr); }
    .ch > .icon { display: grid; place-items: center; color: var(--ink-2); }
    .name { min-width: 0; display: flex; flex-direction: column; gap: 2px; }
    .name b { font-size: 13px; font-weight: 600; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    /* A part: its name and its sound on one line. */
    .name.inline { flex-direction: row; align-items: baseline; gap: 10px; }
    .name.inline b { flex: none; max-width: 60%; }
    .name.inline .sound { min-width: 0; flex: 1 1 auto; }
    /* The instrument as a quiet line under the name: a select without its box. */
    .sound { max-width: 100%; margin-left: -3px; padding: 0; border: 0; background: transparent; font: 12px/1.2 var(--sans, inherit); color: var(--ink-3); cursor: pointer; text-overflow: ellipsis; }
    .sound:hover { color: var(--ink); }
    .sound option, .sound optgroup { color: var(--ink); background-color: var(--surface, #fff); }
    input[type='range'] { width: 100%; margin: 0; accent-color: var(--ink); }
    .eye { width: 28px; height: 28px; padding: 0; border: 0; display: grid; place-items: center; color: var(--ink-2); }
    .eye[aria-pressed='true'] { color: var(--ink-faint, var(--ink-3)); }
    .note { grid-column: 2 / -1; padding-bottom: 8px; font-size: 12px; line-height: 1.4; color: var(--ink-3); }
    .note.problem { color: light-dark(#a3341f, #f0907c); }
    .diagnostic ul { margin: 4px 0 0; padding-left: 18px; }
    .diagnostic { margin: 2px 0 4px; font-size: 13px; padding: 10px; background: light-dark(#efeeeb, #343330); line-height: 1.5; }

    .settings .row { display: flex; align-items: center; gap: 10px; }
    .settings .row > span { flex: 1; }
    .quality { display: flex; }
    .quality button { height: 26px; padding: 0 10px; font-size: 12px; }
    .quality button + button { border-left: 0; }
    .quality button b { font-weight: 500; }
    .quality button[aria-checked='true'] { background: var(--ink); border-color: var(--ink); color: var(--paper, #fff); }
    .quality button[aria-checked='true'] b { font-weight: 600; }
    .settings label { display: flex; align-items: center; gap: 8px; cursor: pointer; }
    .settings label input { margin: 0; accent-color: var(--accent); }
    .settings p { margin: 0; font-size: 12px; line-height: 1.45; color: var(--ink-3); }
    .settings a { color: var(--ink-2); }

    .fill { flex: 1; min-height: 16px; }
    .master {
      flex: none; padding: 0 12px;
      background: var(--frame-bar, light-dark(oklch(0.948 0.012 75), oklch(0.245 0.008 70)));
      border-top: 1px solid var(--frame-line, var(--line));
    }
    .master .ch { border: 0; min-height: 50px; }
    .master .name { flex-direction: row; align-items: baseline; justify-content: space-between; }
    .master .name b { font: 600 11px/1 var(--sans, inherit); letter-spacing: 0.1em; text-transform: uppercase; }
    .master .val { font: 600 12px/1 var(--mono, ui-monospace, monospace); font-variant-numeric: tabular-nums; }
    .master input[type='range'] { accent-color: var(--ink); }
    input[type='file'] { display: none; }
    h3 { margin: 0; padding: 12px 18px 4px; font-size: 12px; font-weight: 600; color: var(--ink-3); }
    .scroll > :not(.fill) { flex: none; }
    /* A new take is red wherever it is offered, and filled when it is what the button does. */
    .load.take { color: light-dark(#a8242f, #ffa0a4); }
    .load.take small { color: inherit; }
    .load.take[aria-pressed='true'] { background: #a8242f; color: #fff; }
    .load.take[aria-pressed='true'] .dot { border-color: #fff; background: #fff; }
    details { border-top: 1px solid var(--frame-line, var(--line)); }
    summary { padding: 12px 18px; font-size: 13px; font-weight: 600; cursor: pointer; }
    summary:focus-visible { outline: 2px solid var(--accent); outline-offset: -2px; }
    details section { padding-top: 0; }
    details .settings { display: flex; flex-direction: column; gap: 9px; padding: 8px 6px 4px; font-size: 13px; }
  `];

  protected willUpdate(changed: Map<PropertyKey, unknown>) {
    if (changed.has('document') && this.document) {
      this.passes = linearizePasses(this.document.mnxJson);
      this.compiled = compilePerformance(this.document.mnxJson, this.passes);
    }
  }
  private emit<T>(type: string, detail?: T) {
    this.dispatchEvent(new CustomEvent<T>(type, { detail, bubbles: true, composed: true }));
  }

  // ── what plays ─────────────────────────────────────────────────────────

  private setLayers(patch: Partial<MixLayers>) { this.emit<MixLayers>('layers-change', { ...this.layers, ...patch }); }
  /** A row's level: every slider the same length (the row's last column). */
  private level(label: string, value: number, set: (value: number) => void, disabled = false) {
    return html`<input type="range" min="0" max="1" step="0.05" aria-label=${label} title=${String(Math.round(value * 100))} ?disabled=${disabled}
      .value=${String(value)} @input=${(e: Event) => set(Number((e.target as HTMLInputElement).value))} />`;
  }
  /** A layer's toggle: the tray's, as the section's heading. */
  private layerToggle(layer: string, on: boolean, icon: string, label: string, title: string, act: () => void, disabled = false) {
    return html`<button class="layer" type="button" data-layer=${layer} aria-pressed=${on} ?disabled=${disabled}
      aria-label=${`${label}: ${on ? 'on' : 'off'}`} title=${title} @click=${act}>${glyph(icon, 15)}${label}</button>`;
  }

  // ── what is loaded ─────────────────────────────────────────────────────

  private load(id: string) { this.emit<{ id: string }>('load', { id }); }
  private readonly recordingLevel = (label: string) => this.level(label, this.layers.recordingLevel, value => this.setLayers({ recordingLevel: value }));
  private newTake() {
    const on = this.loaded === NEW_TAKE;
    return html`<button class="load take" type="button" data-source=${NEW_TAKE} aria-pressed=${on} @click=${() => this.load(NEW_TAKE)}><span class="dot"></span><span class="called">New take</span><small>Records you</small></button>`;
  }
  private synthRow() {
    const on = this.loaded === SYNTH;
    return html`<div class="item"><button class="load" type="button" data-source=${SYNTH} aria-pressed=${on} @click=${() => this.load(SYNTH)}><span class="dot"></span><span class="called">Synth</span><small>From the tab</small></button>
      ${on ? html`<div class="under"><label class="at"><span>Level</span>${this.synthLevel()}</label>${this.playbackNotes()}</div>` : nothing}</div>`;
  }
  private synthLevel() {
    return this.parts.length === 1
      ? this.partLevel(this.parts[0]!, this.mix[this.parts[0]!.index] ?? {})
      : this.level('Synth level', this.layers.synthLevel ?? 1, value => this.setLayers({ synthLevel: value }), !this.parts.length);
  }
  /** Why the score plays other than as written, or not at all: the synth plays this
   *  performance and every recording follows it, so it sits under the Synth row. */
  private playbackNotes() {
    const { failure, notes } = playbackNotes(this.compiled);
    if (failure) return html`<div class="diagnostic" role="status" data-playback-notes><strong>Can't play:</strong> ${failure} The score still shows; the synth and score following wait until it plays.</div>`;
    if (!notes.length) return nothing;
    return html`<div class="diagnostic" role="status" data-playback-notes><strong>Plays not quite as written:</strong>
      ${notes.length === 1 ? notes[0] : html`<ul>${notes.map(n => html`<li>${n}</li>`)}</ul>`}</div>`;
  }

  private settings() {
    return html`<div class="settings" role="group" aria-label="Synth settings">
      <div class="row"><span>Sound on this device</span>
        <span class="quality" role="radiogroup" aria-label="Sound">
          ${(['full', 'light'] as const).map((sound) => html`<button type="button" role="radio" aria-checked=${String(this.sound === sound)}
            title=${sound === 'full' ? 'The device’s sample rate' : '32 kHz, a third less work: for phones and tablets that skip'}
            @click=${() => { if (this.sound !== sound) this.emit('sound-change', sound); }}><b>${sound === 'full' ? 'Full' : 'Light'}</b></button>`)}
        </span>
      </div>
      <label><input type="checkbox" .checked=${this.auditionNotes} @change=${(e: Event) => this.emit('audition-change', (e.target as HTMLInputElement).checked)} />Sound notes as you select them</label>
      <p class="synth-link">Make a sound in <a href="/synth/" target="_blank" rel="noopener">the synth</a>, choose <b>Export part</b>, then <b>Import rig…</b> on a part's instrument.</p>
    </div>`;
  }

  // ── the mix ────────────────────────────────────────────────────────────

  private setMix(index: number, change: Partial<PartMixEntry>) {
    // No mute or solo here: one left from before the panel lost them goes with the next change.
    const { muted: _muted, solo: _solo, ...entry } = { ...this.mix[index], ...change };
    this.emit<PartMix>('mix-change', { ...this.mix, [index]: entry });
  }
  private toggleHidden(index: number) {
    const next = this.hiddenParts.includes(index) ? this.hiddenParts.filter((i) => i !== index) : [...this.hiddenParts, index];
    this.emit<number[]>('hidden-change', next);
  }
  /** The instrument value for a part: what it plays now. */
  private hostValue(part: MixPart, entry: PartMixEntry): string {
    const choice = entry.instrument, routed = this.routing.find(r => r.partIndex === part.index);
    if (choice?.kind === 'rig' && routed?.source === 'rig') return 'rig';
    return `design:${routed?.design ?? (part.kit ? BASIC_KIT.id : BASIC_KEYS.id)}`;
  }
  private chooseHost(part: MixPart, value: string, select: HTMLSelectElement) {
    if (value === 'import') {
      select.value = this.hostValue(part, this.mix[part.index] ?? {});
      this.renderRoot.querySelector<HTMLInputElement>(`input[type=file][data-part="${part.index}"]`)?.click();
      return;
    }
    this.importProblem = null;
    if (value === 'rig') return;
    this.setMix(part.index, { instrument: { kind: 'design', design: value.slice(7) } });
  }
  private async importRig(part: MixPart, input: HTMLInputElement) {
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;
    let parsed;
    try { parsed = parsePartRig(JSON.parse(await file.text())); } catch { parsed = { ok: false as const, message: 'That file is not JSON: choose a .rig.json exported from the synth.' }; }
    if (!parsed.ok) { this.importProblem = { index: part.index, message: parsed.message }; return; }
    const routed = this.routing.find(r => r.partIndex === part.index);
    if (part.kit ? parsed.kind !== 'kit' : parsed.kind === 'kit' || (parsed.kind === 'plucked' && !routed?.pluckable)) {
      this.importProblem = { index: part.index, message: part.kit ? 'A percussion part plays a kit rig.' : parsed.kind === 'kit' ? 'A kit rig plays percussion parts only.' : 'A guitar rig needs the part to declare strings the guitar can play.' };
      return;
    }
    this.importProblem = null;
    this.setMix(part.index, { instrument: { kind: 'rig', rig: parsed.rig } });
  }
  private instrument(part: MixPart, entry: PartMixEntry) {
    const routed = this.routing.find(r => r.partIndex === part.index);
    const value = this.hostValue(part, entry), rig = entry.instrument?.kind === 'rig' ? entry.instrument.rig : null;
    const option = (id: string, label: string) => html`<option value=${id} ?selected=${value === id}>${label}</option>`;
    return html`<select class="sound" aria-label=${`${part.name} instrument`} title="Instrument"
        @change=${(e: Event) => { const select = e.target as HTMLSelectElement; this.chooseHost(part, select.value, select); }}>
        ${part.kit
          ? option(`design:${BASIC_KIT.id}`, BASIC_KIT.name)
          : html`${routed?.pluckable ? html`<optgroup label="Guitar">${this.designs.map(d => option(`design:${d.id}`, d.name))}</optgroup>` : nothing}
            <optgroup label="Keys">${option(`design:${BASIC_KEYS.id}`, BASIC_KEYS.name)}</optgroup>`}
        <optgroup label="Your rig">${rig ? option('rig', `Rig: ${rig.name}`) : nothing}${option('import', 'Import rig…')}</optgroup>
      </select>
      <input type="file" accept=".json,application/json" data-part=${part.index} @change=${(e: Event) => void this.importRig(part, e.target as HTMLInputElement)} />`;
  }
  private note(part: MixPart) {
    const problem = this.importProblem?.index === part.index ? this.importProblem.message : null;
    if (problem) return html`<div class="note problem" role="alert">${problem}</div>`;
    const notes = this.routingNotes.filter(n => n.partIndex === part.index).map(n => n.message);
    return notes.length ? html`<div class="note">${notes.join(' ')}</div>` : nothing;
  }
  private eyeButton(part: MixPart, hidden: boolean, lastVisible: boolean) {
    return html`<button class="eye" type="button" aria-pressed=${hidden} ?disabled=${lastVisible}
      aria-label=${hidden ? `Show ${part.name} on the score` : `Hide ${part.name} from the score`}
      title=${lastVisible ? 'One part stays on the score' : hidden ? 'Show on the score' : 'Hide from the score'}
      @click=${() => this.toggleHidden(part.index)}>${eye(hidden)}</button>`;
  }

  /** A part: shown or hidden, its sound, and — beside others — its own level. A lone part's level is the
   *  Synth heading's: one slider for one sound. */
  private partRow(part: MixPart, visibleCount: number) {
    const hidden = this.hiddenParts.includes(part.index);
    const lastVisible = !hidden && visibleCount === 1;
    const entry = this.mix[part.index] ?? {};
    const lone = this.parts.length === 1;
    return html`<div class=${lone ? 'ch lone' : 'ch'} role="group" aria-label=${part.name}>
      ${this.eyeButton(part, hidden, lastVisible)}
      <span class="name inline"><b title=${part.detail}>${part.name}</b>${this.instrument(part, entry)}</span>
      ${lone ? nothing : this.partLevel(part, entry)}
      ${this.note(part)}
    </div>`;
  }
  private partLevel(part: MixPart, entry: PartMixEntry) {
    return this.level(`${part.name} volume`, entry.volume ?? 1, value => this.setMix(part.index, { volume: value }));
  }
  /** What sounds with what is loaded. A microphone would hear the synth, so a take has the tick alone. */
  private along() {
    const { synth, click } = this.layers, take = this.loaded === NEW_TAKE;
    return html`<section class="along" aria-label=${take ? 'While you record' : 'Along with it'}>
      <h3>${take ? 'While you record' : 'Along with it'}</h3>
      ${take ? html`<div class="head">${this.layerToggle('click', this.tick, ICON.click, 'Tick', 'A tick on every beat. Without headphones, the recording has it too', () => this.emit('tick-change', !this.tick))}
          <span class="hint">${this.tick ? 'Use headphones, or the recording has it too' : 'One bar is counted in either way'}</span></div>`
        : html`${this.loaded === SYNTH ? nothing : html`<div class="head">
            ${this.layerToggle('synth', synth, ICON.synth, 'Synth', synth ? 'Turn the synth off' : 'Play the synth along with it', () => this.setLayers({ synth: !synth }))}
            <span class="grow"></span>${synth ? this.synthLevel() : nothing}</div>
            ${synth ? this.playbackNotes() : nothing}`}
          <div class="head">${this.layerToggle('click', click, ICON.click, 'Click', click ? 'Turn the click off' : 'Play the click', () => this.setLayers({ click: !click }))}
            <span class="grow"></span>${click ? this.level('Click level', this.layers.clickLevel, value => this.setLayers({ clickLevel: value })) : nothing}</div>`}
    </section>`;
  }
  /** Which parts the score shows, and what the synth plays them on. */
  private partsSection() {
    const visible = this.parts.filter(p => !this.hiddenParts.includes(p.index)).length;
    return html`<details><summary data-parts>${this.parts.length === 1 ? 'Instrument' : 'Parts and instruments'}</summary>
      <section aria-label="Parts"><div class="rows">${this.parts.map(part => this.partRow(part, visible))}</div>${this.settings()}</section>
    </details>`;
  }

  render() {
    return html`
      <div class="scroll">
        <header><b>Play or record</b><button class="plain" type="button" aria-label="Close" @click=${() => this.emit('close')}>${cross}</button></header>
        ${this.newTake()}
        <h3>Listen to</h3>
        <mnx-studio-originals .recordings=${this.recordings} .document=${this.document} .loaded=${this.loaded} .layers=${this.layers} .level=${this.recordingLevel}
          .syncWarning=${this.syncWarning} .scoreShape=${this.scoreShape} .canAdd=${!!this.client}></mnx-studio-originals>
        ${this.client ? html`<mnx-studio-performances .client=${this.client} .pieceId=${this.pieceId} .latest=${this.latest} .fresh=${this.fresh} .loaded=${this.loaded} .undoable=${this.undoable}
          .level=${this.recordingLevel} .document=${this.document?.mnxJson ?? null} .recordings=${this.originals}></mnx-studio-performances>` : nothing}
        ${this.synthRow()}
        ${this.along()}
        ${this.partsSection()}
        <div class="fill"></div>
      </div>
      <div class="master" role="group" aria-label="Master">
        <div class="ch">
          <span></span>
          <span class="name"><b>Master</b><span class="val">${Math.round(this.master * 100)}</span></span>
          ${this.level('Master volume', this.master, value => this.emit<number>('master-change', value))}
        </div>
      </div>
    `;
  }
}

declare global {
  interface HTMLElementTagNameMap {
    'mnx-studio-play-panel': PlayPanel;
  }
}
