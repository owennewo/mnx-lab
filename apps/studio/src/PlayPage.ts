// #/play, #/play/<piece id> — play along with a piece (docs/play-along.md).
//
// Apart from the piece page on purpose: that one reads and edits the engraved
// score; this one is for the instrument in your hands. It only reads: no editor,
// no save session and no lock, so it can be open beside the piece page.
// Without a piece it plays the built-in passages or a file from this device,
// which is all a library with nothing in it has to offer.
import { LitElement, css, html, nothing, type PropertyValues } from 'lit';
import { customElement, property, state } from 'lit/decorators.js';
import { LibraryRequestError, type LibraryClient } from '../../../src/storage/libraryClient.ts';
import { LOCAL_FILE_ACCEPT, openLocalFile } from '../../../src/importers/localFile.ts';
import { documentTitle, type MnxStructure } from '../../../src/model/mnx.ts';
import { PASSAGES } from '../../../src/playalong/passages.ts';
import { DEFAULT_PLAY_ALONG, LAG_RANGE, type PlayAlongSettings } from '../../../src/elements/PlayAlong.ts';
import { libraryReturnHref, pieceHref, returnToLibrary } from './StudioApp.ts';
import { read, write } from './scorePreferences.ts';
import { nextTheme, readTheme, setTheme, themeGlyph } from './theme.ts';

const SETTINGS_KEY = 'mnx-studio.play-along';
const FILE = 'file';

/** The remembered settings, one by one: a stored value this build does not know is dropped. */
export function readPlayAlongSettings(raw: string | null): PlayAlongSettings {
  const settings = { ...DEFAULT_PLAY_ALONG };
  let stored: Partial<Record<keyof PlayAlongSettings, unknown>> | null = null;
  try { stored = JSON.parse(raw ?? 'null'); } catch { /* not ours: the defaults */ }
  if (!stored || typeof stored !== 'object') return settings;
  if (stored.mode === 'simulated' || stored.mode === 'microphone' || stored.mode === 'loopback') settings.mode = stored.mode;
  for (const key of ['sound', 'click', 'truth', 'colour', 'right', 'tracks', 'boxes'] as const) if (typeof stored[key] === 'boolean') settings[key] = stored[key];
  for (const key of ['lag', 'micLag'] as const) { const lag = stored[key]; if (typeof lag === 'number' && lag >= LAG_RANGE.least && lag <= LAG_RANGE.most) settings[key] = lag; }
  return settings;
}

@customElement('mnx-studio-play')
export class PlayPage extends LitElement {
  @property({ attribute: false }) client!: LibraryClient;
  /** The library piece, or null for a passage or a file. */
  @property({ attribute: false }) pieceId: string | null = null;
  @state() private document: MnxStructure | null = null;
  @state() private name = '';
  @state() private chosen = PASSAGES[0]!.id;
  @state() private loading = true;
  @state() private error = '';
  @state() private theme = readTheme();
  @state() private settings = readPlayAlongSettings(read(SETTINGS_KEY));
  private generation = 0;

  static styles = css`
    :host { position: absolute; inset: 0; display: flex; flex-direction: column; background: light-dark(#fff, #17181b); }
    header { display: flex; align-items: center; gap: 12px; padding: 6px 16px; background: #151515; color: #fff; }
    h1 { flex: 1; min-width: 0; margin: 0; font-size: 18px; font-weight: 700; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    a, button, select { font: 600 14px/1 Archivo, system-ui, sans-serif; color: inherit; }
    a { padding: 12px 0; }
    button, .file { display: inline-flex; align-items: center; min-height: 36px; padding: 0 12px; border: 1px solid #777; border-radius: 18px; background: transparent; cursor: pointer; white-space: nowrap; }
    select { min-height: 36px; max-width: 46vw; padding: 0 8px; border: 1px solid #777; border-radius: 8px; background: #151515; }
    .file { position: relative; font: 600 14px/1 Archivo, system-ui, sans-serif; }
    .file input { position: absolute; inset: 0; opacity: 0; cursor: pointer; width: 100%; }
    .file:focus-within, a:focus-visible, button:focus-visible, select:focus-visible { outline: 3px solid #83b6ff; outline-offset: 2px; }
    mnx-play-along { flex: 1 1 auto; }
    .notice { margin: 18vh auto 0; max-width: 34rem; padding: 0 24px; }
    @media (max-width: 560px) { header { gap: 8px; padding: 4px 8px; } .passages h1 { display: none; } .passages select { flex: 1; } }
    @media (max-height: 480px) { header { padding-block: 0; } }
  `;

  protected willUpdate(changed: PropertyValues<this>) {
    if (changed.has('pieceId')) void (this.pieceId === null ? this.openPassage(this.chosen === FILE ? PASSAGES[0]!.id : this.chosen) : this.openPiece(this.pieceId));
  }

  /** One score at a time: an answer that arrives after another was asked for is dropped. */
  private async open(get: () => Promise<{ document: MnxStructure; name: string }>) {
    const generation = ++this.generation;
    this.loading = true;
    this.error = '';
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
      const { bytes, filename } = await this.client.canonical(id);
      const opened = await openLocalFile(new File([bytes], filename));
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

  render() {
    const theme = `Theme: ${this.theme}. Click for ${nextTheme(this.theme)}`;
    return html`
      <header class=${this.pieceId === null ? 'passages' : ''}>
        ${this.pieceId === null
          ? html`<a href=${libraryReturnHref()} @click=${returnToLibrary}>Library</a>
            <h1>Play along</h1>
            <select aria-label="Passage" @change=${(e: Event) => void this.openPassage((e.target as HTMLSelectElement).value)}>
              ${PASSAGES.map(p => html`<option value=${p.id} ?selected=${p.id === this.chosen}>${p.title}</option>`)}
              ${this.chosen === FILE ? html`<option value=${FILE} selected>${this.name}</option>` : nothing}
            </select>
            <label class="file">Open file<input type="file" accept=${LOCAL_FILE_ACCEPT} @change=${this.onFile} /></label>`
          : html`<a href=${pieceHref(this.pieceId)}>Score</a><h1>${this.name || 'Play along'}</h1>`}
        <button type="button" title=${theme} aria-label=${theme} @click=${() => { this.theme = nextTheme(this.theme); setTheme(this.theme); }}>${themeGlyph(this.theme)}</button>
      </header>
      ${this.error ? html`<div class="notice" role="alert"><p>Could not open this score. ${this.error}</p></div>` : nothing}
      ${this.loading && !this.document ? html`<p class="notice" role="status">Loading…</p>` : nothing}
      ${this.document
        ? html`<mnx-play-along .document=${this.document} .settings=${this.settings}
            @settings-change=${(e: CustomEvent<PlayAlongSettings>) => { this.settings = e.detail; write(SETTINGS_KEY, JSON.stringify(e.detail)); }}></mnx-play-along>`
        : nothing}
    `;
  }
}
