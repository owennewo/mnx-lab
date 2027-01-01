// #/play, #/play/<piece id> — play along with a piece (docs/play-along.md).
//
// The piece page's Scroll shows the same view over its live document. This page
// only reads what is saved: no editor, no save session and no lock, so it can be
// open beside the piece page.
// It sits in the piece page's frame, always covered, so the header and its View card are the same.
// Without a piece it plays the built-in passages or a file from this device,
// which is all a library with nothing in it has to offer.
import { LitElement, css, html, nothing, type PropertyValues } from 'lit';
import { customElement, property, query, state } from 'lit/decorators.js';
import { LibraryRequestError, type LibraryClient } from '../../../src/storage/libraryClient.ts';
import { LOCAL_FILE_ACCEPT, openLocalFile } from '../../../src/importers/localFile.ts';
import { documentTitle, type MnxStructure } from '../../../src/model/mnx.ts';
import { PASSAGES } from '../../../src/playalong/passages.ts';
import { compilePerformance } from '../../../src/audio/performance.ts';
import type { MixLayers, Player } from '../../../src/elements/Player.ts';
import '../../../src/elements/Player.ts';
import type { PlayedPerformance } from '../../../src/elements/followSession.ts';
import type { PlayAlongSettings } from '../../../src/elements/playAlongSettings.ts';
import { FollowSession } from './follow.ts';
import '../../../src/elements/ScoreFrame.ts';
import { CALIBRATE, playAlongRows, withPlayAlongRow } from '../../../src/elements/playAlongRows.ts';
import type { PadRowChange } from '../../../src/elements/SettingsPad.ts';
import { libraryReturnHref, pieceHref, returnToLibrary } from './StudioApp.ts';
import { discardPerformance, keepPerformance, whereabouts } from './performances.ts';
import { readPlayAlongSettings, writePlayAlongSettings } from './playAlongSettings.ts';
import { DEFAULT_LAYERS, writeMode } from './scorePreferences.ts';
import { readTheme, setTheme, type ThemeSetting } from './theme.ts';
import { backLink, backStyles } from './backLink.ts';

const FILE = 'file';

@customElement('mnx-studio-play')
export class PlayPage extends LitElement {
  @property({ attribute: false }) client!: LibraryClient;
  /** The library piece, or null for a passage or a file. */
  @property({ attribute: false }) pieceId: string | null = null;
  @state() private document: MnxStructure | null = null;
  @state() private name = '';
  /** The version of the library piece that is showing. */
  private rendition: string | null = null;
  @state() private chosen = PASSAGES[0]!.id;
  @state() private loading = true;
  @state() private error = '';
  @state() private theme = readTheme();
  @state() private settings = readPlayAlongSettings();
  /** What the tray plays: the synth, a click, or neither. For this visit; a piece's own mix is kept with the piece. */
  @state() private layers: MixLayers = DEFAULT_LAYERS;
  /** Who plays, and where they are. This page has one way to draw it. */
  private readonly follow = new FollowSession();
  @query('mnx-player') private player!: Player | null;
  private generation = 0;

  static styles = [backStyles, css`
    :host { position: absolute; inset: 0; }
    mnx-score-frame { height: 100%; }
    select, .file { box-sizing: border-box; height: 40px; border: 1px solid var(--line); border-radius: 3px; background: transparent; color: var(--ink); font: inherit; font-size: 13px; cursor: pointer; }
    select { max-width: 40cqw; padding: 0 8px; }
    option { background: var(--surface); }
    .file { position: relative; display: inline-flex; flex: none; align-items: center; padding: 0 12px; white-space: nowrap; }
    .file input { position: absolute; inset: 0; opacity: 0; cursor: pointer; width: 100%; }
    .file:focus-within, select:focus-visible { outline: 2px solid var(--accent); outline-offset: 1px; }
    .notice { margin: 18vh auto 0; max-width: 34rem; padding: 0 24px; }
  `];

  protected willUpdate(changed: PropertyValues<this>) {
    if (changed.has('pieceId')) void (this.pieceId === null ? this.openPassage(this.chosen === FILE ? PASSAGES[0]!.id : this.chosen) : this.openPiece(this.pieceId));
  }

  constructor() {
    super();
    this.follow.addEventListener('settings-change', event => this.keep((event as CustomEvent<PlayAlongSettings>).detail));
    this.follow.addEventListener('performance-played', event => {
      const { detail } = event as CustomEvent<PlayedPerformance>, keeping = keepPerformance(this.client, detail);
      this.keeping.set(detail.id, keeping);
      void keeping.then(kept => { this.keeping.delete(detail.id); this.follow.takeKept(detail.id, kept); });
    });
    this.follow.addEventListener('performance-deleted', event => {
      const id = (event as CustomEvent<string>).detail;
      void Promise.resolve(this.keeping.get(id)).then(() => discardPerformance(this.client, id)).catch(() => {});
    });
    this.follow.addEventListener('record-again', event => { this.follow.goTo((event as CustomEvent<number>).detail); this.record(); });
  }
  connectedCallback() { super.connectedCallback(); if (this.hasUpdated) this.requestUpdate(); }
  disconnectedCallback() { this.follow.dispose(); super.disconnectedCallback(); }
  protected updated(changed: PropertyValues<this>) {
    this.playDocument(changed);
    this.follow.update({
      active: !!this.document && !!this.player, player: this.player, document: this.document, settings: this.settings,
      keep: this.pieceId === null ? null : whereabouts(this.pieceId, this.name, this.rendition, false),
    });
  }
  /** The tray plays the same document the view shows. */
  private playDocument(changed: PropertyValues<this>) {
    if (!(changed as Map<string, unknown>).has('document') || !this.player || !this.document) return;
    const compiled = compilePerformance(this.document);
    this.player.documentId = `play-${this.generation}`;
    this.player.document = this.document;
    this.player.writtenBarDurations = compiled.ok ? compiled.writtenBarDurations : undefined;
    this.player.performance = compiled.ok ? compiled.performance : null;
  }

  /** One score at a time: an answer that arrives after another was asked for is dropped. */
  private async open(get: () => Promise<{ document: MnxStructure; name: string }>) {
    const generation = ++this.generation;
    this.loading = true;
    this.error = '';
    this.follow.forget();
    try {
      const { document, name } = await get();
      if (generation !== this.generation) return;
      this.document = document;
      this.name = name;
    } catch (error) {
      if (generation !== this.generation) return;
      this.document = null;
      this.error = error instanceof Error ? error.message : 'The score could not be opened.';
      if (error instanceof LibraryRequestError && error.status === 403) location.hash = '#/not-permitted';
    } finally {
      if (generation === this.generation) this.loading = false;
    }
  }
  private openPiece(id: string) {
    return this.open(async () => {
      const { bytes, filename, renditionId } = await this.client.canonical(id);
      const opened = await openLocalFile(new File([bytes], filename));
      this.rendition = renditionId ?? null;
      return { document: opened.document, name: documentTitle(opened.document) ?? opened.name };
    });
  }
  private openPassage(id: string) {
    const passage = PASSAGES.find(p => p.id === id) ?? PASSAGES[0]!;
    this.chosen = passage.id;
    return this.open(async () => ({ document: await passage.load(), name: passage.title }));
  }
  private readonly onFile = (event: Event) => {
    const input = event.target as HTMLInputElement, file = input.files?.[0];
    // The same file chosen again is a change too.
    input.value = '';
    if (!file) return;
    this.chosen = FILE;
    this.name = file.name;
    void this.open(async () => {
      const opened = await openLocalFile(file);
      return { document: opened.document, name: documentTitle(opened.document) ?? opened.name };
    });
  };

  private readonly keeping = new Map<string, Promise<unknown>>();
  private record() { if (this.settings.mode !== 'microphone') this.keep({ ...this.settings, mode: 'microphone' }); }
  private keep(settings: PlayAlongSettings) { this.settings = settings; writePlayAlongSettings(settings); }

  render() {
    return html`
      <mnx-score-frame
        .heading=${this.pieceId === null ? 'Play along' : this.name || 'Play along'}
        .pads=${!!this.document} .covered=${!!this.document} .staffView=${false} .theme=${this.theme}
        .coverRows=${playAlongRows(this.settings)}
        @row-change=${(e: CustomEvent<PadRowChange>) => { if (e.detail.key === CALIBRATE) void this.follow?.calibrate(); else this.keep(withPlayAlongRow(this.settings, e.detail)); }}
        @theme-change=${(e: CustomEvent<ThemeSetting>) => { this.theme = e.detail; setTheme(e.detail); }}>
        ${this.pieceId === null
          ? html`${backLink('Library', libraryReturnHref(), returnToLibrary)}
            <select slot="actions" aria-label="Passage" @change=${(e: Event) => void this.openPassage((e.target as HTMLSelectElement).value)}>
              ${PASSAGES.map(p => html`<option value=${p.id} ?selected=${p.id === this.chosen}>${p.title}</option>`)}
              ${this.chosen === FILE ? html`<option value=${FILE} selected>${this.name}</option>` : nothing}
            </select>
            <label slot="actions" class="file">Open file<input type="file" accept=${LOCAL_FILE_ACCEPT} @change=${this.onFile} /></label>`
          : backLink('Score', pieceHref(this.pieceId), () => writeMode('edit'))}
        ${this.error ? html`<div class="notice" role="alert"><p>Could not open this score. ${this.error}</p></div>` : nothing}
        ${this.loading && !this.document ? html`<p class="notice" role="status">Loading…</p>` : nothing}
        ${this.document
          ? html`<mnx-play-along slot="cover" .session=${this.follow}></mnx-play-along>
              <mnx-follow-panel slot="playing" .session=${this.follow}></mnx-follow-panel>
              <mnx-player slot="player" .recordable=${true} @record=${() => this.record()} .sourceControl=${false} .layers=${this.layers} @layers-change=${(e: CustomEvent<MixLayers>) => (this.layers = e.detail)}></mnx-player>`
          : nothing}
      </mnx-score-frame>
    `;
  }
}
