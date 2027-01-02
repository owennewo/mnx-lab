// #/piece/<id> — one piece, fullscreen. Fetches the canonical FILE through the
// library's read route (a .gp for a Soundslice piece), converts it in the
// importers' clean-room worker — the service stores the source, the reader
// converts — and mounts it in the score frame: <mnx-document-viewer> filling
// the pane, <mnx-player> in the frame's bottom strip, wired through the
// plain-DOM host binding the embed face exports. It began read-only; it now
// EDITS and SAVES (see the dated notes below) — what it still owns for itself
// is only per-browser preferences: the staff view, the display settings, zoom
// and spacing.
//
// The chrome is the frame's (roadmap/inprogress/core-score-frame.md): the
// library page's tools row above the score and the player's tray below, hidden
// and shown together by the focus mark on the pane's corner (one toggle since
// 2026-09-15; the edge grips went). This page supplies what the frame prints
// and stores what it changes. Trimmed 2026-09-13: the tools row carries the way
// back, the title, Zoom, Settings and Tags — the tag chips
// went (the Tags sheet shows them), the staff view lives in Settings alone,
// and the account menu is the library page's (a piece is not where you sign
// out). 2026-09-23: the theme toggle left the row for the settings card's
// THEME row, so light/dark is asked for where the rest of "how this page
// reads" is asked for; the library page keeps its own toggle in the header,
// having no card to put one in. 2026-09-14: what plays left the tray for the tools row — a Source
// button that names it, opening the Source sheet (choose, edit, add) in the
// frame's side slot beside Instruments; the recording editor opens there too.
// 2026-09-17: the tray's sync bar makes a recording's sync here; this page is
// the host that stores it (roadmap/complete/studio-sync-bar.md).
// 2026-09-17, later: the page EDITS. The Details sheet (the document's own
// metadata) came first, with the save session that stores its work as `.gp`
// checkpoints with nobody asked to save (roadmap/complete/studio-save-pipeline.md);
// then versions, revert and delete (roadmap/complete/studio-piece-lifecycle.md);
// then the editor's mount — notes from the keyboard, the rung inspector on Enter,
// the lyric editor on Shift+L (roadmap/complete/core-editor-element-promotion.md).
// 2026-10-22: the lyrics left the side slot for the frame's left column, under the
// video (or on their own), and stay open beside whatever side panel is up. Open or
// put away is the owner's choice per piece, kept with the piece's preferences; until
// they choose, a piece with lyrics opens with them. Terms and privacy went to the
// library page, and Close video went, as loading something else closes it.
// 2026-12-30: the Edit / Follow switch. Follow lays the play-along view (docs/play-along.md) over
// the score, on this page's own document, unsaved edits included, and the bar goes with the reader
// both ways. The score and the editor stay as they were underneath, and the player is the same one:
// the tray stays in reach and Follow is played by it, so the place, the loop, the rate and the mix are shared.
// 2026-12-31: the two are Page and Scroll, and only draw: who plays, who listens and where they are is one session
// (src/elements/followSession.ts), which outlives a switch between them. Record, in the footer, is one take.
// 2026-12-31: one header for both. View holds Follow's settings while Follow shows (playAlongRows.ts); Edit piece
// and Keys keep their places there, and go to Edit as Save does. Only Zoom, which is the score's, goes.
// 2027-01-01: one button in the footer and one thing loaded for it (PlayPanel.ts): a take to be, or something to listen to.
// A take that stops is loaded itself, and plays with the cursor going where it went (takes.ts).
// Every document change arrives through ONE door, `showDocument`, from the
// editor binding's `onChange`; previews (an older version, the lyric editor's
// scratch) set `this.doc` directly and are never told to the save session.
import { LitElement, css, html, nothing } from 'lit';
import type { LyricPlace, LyricTargetDetail } from '../../../src/elements/LyricTextEditor.ts';
import { rational, type Rational } from '../../../src/model/time.ts';
import { keyed } from 'lit/directives/keyed.js';
import { customElement, property, query, state } from 'lit/decorators.js';
import { LibraryClient, LibraryRequestError, type LibrarySnapshot, type ProjectedTag } from '../../../src/storage/libraryClient.ts';
import { documentTitle, documentArtist, type MnxDocument, type MnxStructure } from '../../../src/model/mnx.ts';
import { derivedLibraryTags } from '../../../src/model/libraryTags.ts';
import { PieceSaveContext, projectPieceTags, acquirePieceLock, pieceLockFreed } from '../../../src/storage/pieceSaveContext.ts';
import type { WorkChange } from '../../../src/edit/ops.ts';
import type { EditorIntent } from '../../../src/edit/intents.ts';
import { refusalNotice, type RefusalContext, type RefusalReason } from '../../../src/edit/clipboardFeedback.ts';
import type { EditorBinding } from '../../../src/elements/editorHost.ts';
import { MemorySelectionClipboardStore } from '../../../src/edit/selectionClipboard.ts';
import { backLink, backStyles } from './backLink.ts';
import './KeysSheet.ts';
import { SaveSession, StaleWriteError, type SaveState } from '../../../src/storage/saveSession.ts';
import { indexedDbRecoveryStore } from '../../../src/storage/recoveryStore.ts';
import { saveChip, savedAge } from '../../../src/storage/saveChip.ts';
import { pieceVersions } from '../../../src/storage/versions.ts';
import { checkForStorage, type StorageLoss } from '../../../src/importers/storageCheck.ts';
import { type DisplayOptions } from '../../../src/engine/displayOptions.ts';
import type { RenderScale } from '../../../src/engine/render/scale.ts';
import { openLocalFile } from '../../../src/importers/localFile.ts';
import { bindPlayback } from '../../../src/elements/playbackHost.ts';
import { normalizeDisplayPreferences } from '../../../src/elements/displayDefaults.ts';
import { documentLyricLineCount } from '../../../src/engine/layout/lyricRuns.ts';
import type { FollowSession, PlayedPerformance } from '../../../src/elements/followSession.ts';
import type { PlayAlongSettings } from '../../../src/elements/playAlongSettings.ts';
import { readPlayAlongSettings, writePlayAlongSettings } from './playAlongSettings.ts';
import { CALIBRATE, followRows, playAlongRows, withPlayAlongRow } from '../../../src/elements/playAlongRows.ts';
import type { PadRowChange } from '../../../src/elements/SettingsPad.ts';
import type { DocumentViewer, ViewMode, ViewSetting } from '../../../src/elements/DocumentViewer.ts';
import type { AudioRecordingSource, RecordingSource } from '../../../src/audio/playbackBackend.ts';
import type { LoadedStart, MixLayers, Player, SyncEdit } from '../../../src/elements/Player.ts';
import { isImportedSync, storedScoreShape, storedSyncSegments, storedTuningCents } from '../../../src/model/recordingAttachment.ts';
import { performedShape } from '../../../src/audio/scoreShape.ts';
import { SYNC_SEGMENTS_FORMAT, type StudioSyncPayload } from '../../../src/model/syncSegments.ts';
import type { ScoreFrame } from '../../../src/elements/ScoreFrame.ts';
import type { ZoomPadChange } from '../../../src/elements/ZoomPad.ts';
import { libraryReturnHref, returnToLibrary } from './StudioApp.ts';
import { readTheme, setTheme, type ThemeSetting } from './theme.ts';
import { isKitPart, type PartMix } from '../../../src/audio/partMix.ts';
import './EditPieceSheet.ts';
import { NEW_TAKE, SYNTH, type MixPart } from './PlayPanel.ts';
import { takeSource, type Take } from './takes.ts';
import type { Assessor, NamedBar, OriginalRecording, Scored } from './assessments.ts';
import './TakeResult.ts';
import type { Practice } from './TakeResult.ts';
import { discardPerformance, keepPerformance, whereabouts } from './performances.ts';
import './RecordingsSheet.ts';
import './SaveSheet.ts';
import { BUILD, COMMIT } from './build.ts';
import { pieceFilename } from '../../../src/storage/pieceSaveContext.ts';
import { JUST_DELETED_KEY, libraryHref, pieceHref } from './StudioApp.ts';
import type { EditPieceSnapshot } from './EditPieceSheet.ts';
import { hostSetup } from '../../../src/audio/hostSetup.ts';
import type { FactoryDesign } from '../../../src/audio/hostInstruments.ts';
import { loadFactoryDesigns } from '../../../src/audio/native/hostPort.ts';
import { playbackNotes, playbackNotice } from './playbackNotes.ts';
import { activityWakeLock, type ActivityWakeLock } from '../../../src/elements/screenWakeLock.ts';

import { VIEW_KEY, DISPLAY_KEY, UNROLLED_KEY, STAFF_SP_KEY, SPACE_SP_KEY, SPACING_MODE_KEY, FOCUSED_KEY, SOUND_KEY, AUDITION_KEY, write, readSound, readAuditionNotes, soundRate, readView, readDisplay, readUnrolled, readSpacingMode, readStaffSp, readSpaceSp, readFocused, readMode, writeMode, type PieceMode, readParts, writeParts, normalizePiecePrefs, canonicalJson, DEFAULT_LAYERS, type PiecePreferences } from './scorePreferences.ts';

const keysGlyph = html`<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 7h18v10H3zM7 11h.01M11 11h.01M15 11h.01M8 14h8"></path></svg>`;
const saveGlyph = html`<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M7 18a4 4 0 0 1-.5-7.97A6 6 0 0 1 18 9a4.5 4.5 0 0 1-.5 9z"></path></svg>`;
/** Cut and copied selections, for this tab: a bar copied in one piece can be pasted into the next. */
const selectionClipboard = new MemorySelectionClipboardStore();
/** The selection ladder's rungs, as a person would say them. */
const RUNG_NAMES: Record<string, string> = { note: 'a note', event: 'a beat', voiceMeasure: 'a voice in a bar', partMeasure: 'a part’s bar', measure: 'a bar', document: 'the whole piece' };
/** Unsaved edits, on this device only, until the next checkpoint. One store for every piece. */
const recoveryStore = indexedDbRecoveryStore<MnxStructure>();

/** Nothing plays along until it is asked to. */
const ALONE: MixLayers = Object.freeze({ ...DEFAULT_LAYERS, synth: false });

/** How long a finger rests on a syllable before the lyrics open. */
const LONG_PRESS_MS = 500;
/** A playhead's offset into its bar as the lyric panel's place spells it, to 1/3840 of a whole. */
const onsetOf = (offset: Rational): [number, number] => [Number((offset.num * 3840n) / offset.den), 3840];

/** Lyric text this device could not commit yet (it does not parse), per piece, part and voice — the panel offers it back.
 *  The first voice keeps the key it had before there was a choice of voice. */
const lyricDrafts = (pieceId: string) => {
  const key = (part: number, voice: number) => `mnx-studio-lyric-draft:${pieceId}:${part}${voice ? `.v${voice}` : ''}`;
  return {
    read: (part: number, voice: number) => { try { return localStorage.getItem(key(part, voice)); } catch { return null; } },
    write: (part: number, voice: number, text: string | null) => {
      try { text === null ? localStorage.removeItem(key(part, voice)) : localStorage.setItem(key(part, voice), text); } catch { /* the panel still holds it */ }
    }
  };
};
const pencilGlyph = html`<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 20h4l10-10-4-4L4 16v4z"></path><path d="M13 7l4 4"></path></svg>`;

/** Whether a document has any lyrics, asked once per document object. */
const lyricsOf = new WeakMap<MnxStructure, boolean>();
const hasLyrics = (doc: MnxStructure) => {
  let known = lyricsOf.get(doc);
  if (known === undefined) lyricsOf.set(doc, known = documentLyricLineCount(doc) > 0);
  return known;
};

@customElement('mnx-studio-piece')
export class PiecePage extends LitElement {
  @property({ attribute: false }) client!: LibraryClient;
  @property({ type: String }) pieceId = '';
  /** A newer deployed build than this page's (the shell's deployWatch.ts): the head row offers Update. */
  @property({ attribute: false }) newerCommit: string | null = null;
  @state() private snapshot: LibrarySnapshot | null = null;
  @state() private recordings: readonly RecordingSource[] = [];
  @state() private doc: MnxDocument | null = null;
  @state() private error = '';
  @state() private loading = true;
  @state() private editOpen = false;
  /** The recording editor (edit or add), in the side slot. */
  @state() private recordingsOpen = false;
  /** The Play or record panel, opened from the footer. */
  @state() private playOpen = false;
  /** What the footer's button plays or records: NEW_TAKE, SYNTH, or a recording's or a take's id. */
  @state() private loaded = SYNTH;
  /** The take loaded, as the player needs it; for a moment, the one before it too. */
  @state() private takeSources: readonly AudioRecordingSource[] = [];
  /** Takes played here, whether or not the library has them yet, and how many have come or gone. */
  @state() private fresh: readonly Take[] = [];
  @state() private performed = 0;
  /** A take is being finished: it loads itself in a moment. */
  @state() private finishing = false;
  /** The synth plays along with a take: not unless asked, and not remembered. */
  @state() private takeSynth = false;
  /** The original last loaded, which is what the piece opens with; null: the synth. */
  private listening: string | null = null;
  private loadTurn = 0;
  /** Nothing has been loaded by hand since the piece was opened while this is `loadTurn`. */
  private openingTurn = 0;
  /** The player's master volume, mirrored for the panel's Master row. */
  @state() private masterVolume = 0.7;
  @state() private saveOpen = false;
  @state() private keysOpen = false;
  /** The lyric panel, for reading, where this device plays and does not edit: opened by a long press on a word. */
  @state() private lyricsOpen = false;
  @state() private lyricsAt: { partIndex: number; voiceIndex: number; place: LyricPlace } | null = null;
  /** The page's one transient line: what a copy, cut or paste did, why an edit was refused,
   *  or that the piece plays other than as written. It names the last outcome and leaves. */
  @state() private notice: { message: string; tone: 'info' | 'warning' } | null = null;
  private noticeTimer: ReturnType<typeof setTimeout> | undefined;
  /** The playback notice last flashed for this piece: it is said when it changes, not on every edit. */
  private playbackNoticeSaid = '';
  /** The save session's state, for the chip; null until a piece with a stored score is open. */
  @state() private save: SaveState | null = null;
  /** The last checkpoint's losses in full; the state carries their shapes. */
  @state() private losses: readonly StorageLoss[] = [];
  /** What the importer said when the stored file was opened. Shown, never stored. */
  @state() private conversionNotes: readonly string[] = [];
  /** The score as a recording sees it — each performed bar's length (src/audio/scoreShape.ts). */
  @state() private scoreShape = '';
  /** An older version on screen instead of the current document. Looking changes nothing. */
  @state() private versionTitle: { id: string; title: string } | null = null;
  @state() private versionBusy = false;
  @state() private viewing: { id: string; label: string; document: MnxStructure } | null = null;
  /** Another tab holds this piece's edit lock. */
  @state() private readOnly = false;
  /** The chip's clock; coarse, so the tray is not re-rendered every second. */
  @state() private now = Date.now();
  /** The recording the editor shows — not necessarily the one playing. */
  @state() private editingRecordingId: string | null = null;
  /** The piece's parts as the reader left them: off the score, and the mix. */
  @state() private hiddenParts: readonly number[] = [];
  @state() private partMix: PartMix = {};
  /** The synth's guitar designs, loaded when the sheet first opens. */
  @state() private factoryDesigns: FactoryDesign[] = [];
  private designsRequested = false;
  /** What is playing — a recording has no parts to mix. */
  @state() private playbackKind: string | undefined;
  /** The original loaded, if it is one of those. */
  private get selectedRecordingId(): string | null { return this.recordings.some(r => r.id === this.loaded) ? this.loaded : null; }
  /** What sounds along with what is loaded (roadmap/inprogress/studio-mix-layers.md): `synth`, with an original. */
  @state() private layers: MixLayers = ALONE;
  /** The original last loaded, or the first (null): the synth is tuned to it, and takes are judged by it. */
  @state() private chosenRecordingId: string | null = null;
  /** Where the video divider was left (percent of the frame's width); null until placed. */
  @state() private videoDividerPercent: number | null = null;
  /** The owner's choice for this piece: lyrics open or put away. Null until they make one. */
  private lyricsChoice: boolean | null = null;
  /** The piece's stored preferences have been read, so `lyricsChoice` is known: nothing puts the lyrics back before. */
  private prefsRead = false;
  /** The editor's lyric panel is up — mirrored here, since the frame's left column is drawn from it. */
  @state() private editorLyrics = false;
  @state() private addingRecording = false;
  @state() private recordingWarning: { id: string; message: string } | null = null;
  @state() private theme: ThemeSetting = readTheme();
  @state() private view: ViewSetting = readView();
  @state() private display: DisplayOptions = readDisplay();
  @state() private unrolled = readUnrolled();
  @state() private staffSp: number | null = readStaffSp();
  @state() private densityH: number | null = readSpaceSp();
  @state() private spacingMode: 'natural' | 'fill' = readSpacingMode();
  /** The synth's sound on this device (the Instruments sheet): 'light' plays at 32 kHz. */
  @state() private sound: 'full' | 'light' = readSound();
  /** Sound the note the editor's cursor lands on, on this device (the Instruments sheet). */
  @state() private auditionNotes = readAuditionNotes();
  @state() private effectiveStaffSp = 1;
  /** Whether the reader left the score focused (the frame's strips hidden) — a per-browser preference. */
  @state() private focused = readFocused();
  /** The page (`edit`) or the scrolling view (`follow`): the last one used on any piece. */
  @state() private mode: PieceMode = readMode();
  /** How the reader follows. A page is opened to read or edit, so there nobody is playing along yet. */
  @state() private followSettings: PlayAlongSettings = PiecePage.opening(this.mode, readPlayAlongSettings());
  /** Who is playing along; null until its code has loaded, which it does when it is first wanted. */
  @state() private follow: FollowSession | null = null;
  private followLoading = false;
  /** Listen as soon as there is somebody to. */
  /** The title as shown, for what a performance's file says. */
  private heading = '';
  /** Lets go of the page, which the follower has; and the binding it was given. */
  private pageLent: { binding: unknown; end: () => void } | null = null;
  @query('mnx-document-viewer') private viewer!: DocumentViewer;

  /**
   * What the frame prints for STAFF, and which of the three it may offer.
   *
   * These are the VIEWER's answers about the viewer's own state, so they are
   * read back after it has updated and never during this page's render. A
   * render that asks mid-flight asks the version being replaced: choosing Tab
   * in the settings card redrew the score as tab, stored the preference and
   * left the card's STAFF row saying "Both" until something else happened to
   * re-render this page. The score was right and only the label lied, which is
   * why it survived so long.
   *
   * The workbench never had this — it resolves the view from its own state
   * (`ScenarioPage.activeView`). Studio asks the element instead, which is one
   * source of truth rather than a third copy of `tabCapable`, at the price of
   * having to ask at a moment when the element is telling the truth.
   */
  @state() private resolvedView: ViewMode = 'notation';
  @state() private offeredViews: ViewMode[] = ['notation'];

  private syncViewerViews() {
    const resolved = this.viewer?.resolvedView() ?? 'notation';
    const offered = this.viewer?.availableViews() ?? ['notation'];
    if (resolved !== this.resolvedView) this.resolvedView = resolved;
    // By content, not identity: availableViews() builds a fresh array every
    // call, so an identity check would set state on every update forever.
    if (offered.join() !== this.offeredViews.join()) this.offeredViews = offered;
  }
  @query('mnx-player') private player!: Player;
  @query('mnx-score-frame') private frame!: ScoreFrame;
  private binding: ReturnType<typeof bindPlayback> | null = null;
  /** Counts the lyric previews, so a late "put it away" cannot undo a newer one. */
  private previewGeneration = 0;
  private generation = 0;
  /** The sync bar's latest unsaved edit; saves are debounced and serial. */
  private pendingSync: (SyncEdit & { piece: string }) | null = null;
  private syncTimer: ReturnType<typeof setTimeout> | undefined;
  private syncSaving = false;
  /** The owner's setup for this piece, debounced the same way; the last write wins. */
  private pendingPrefs: { piece: string; prefs: PiecePreferences } | null = null;
  private prefsTimer: ReturnType<typeof setTimeout> | undefined;
  /** What the library holds, canonically serialized, so an unchanged setup writes nothing. */
  private savedPrefs = '';
  /** The last preferences write: each waits for the one before, so an older choice never lands after a newer one. */
  private prefsWrite: Promise<unknown> = Promise.resolve();
  // ── editing and saving (roadmap: studio-save-pipeline) ───────────────────
  /** The editor's mount (src/elements/editorHost.ts), loaded only for a piece that can be edited: one history for notes and metadata alike. */
  private editor: EditorBinding | null = null;
  /**
   * A touch device plays; it does not edit
   * ([studio-editor-touch](../../../roadmap/rejected/studio-editor-touch.md)).
   * Studio's editing is a keyboard instrument — every verb is a keystroke — so
   * where the primary pointer is coarse this page never binds the editor at
   * all: no cursor, no lock, no chunk loaded, and the sheets that edit say why.
   * Read once, because the answer is what kind of machine this is.
   */
  private readonly playOnly = window.matchMedia?.('(pointer: coarse)').matches ?? false;
  private session: SaveSession<MnxStructure> | null = null;
  /** Once the document has been edited here, the heading reads the document, not the library's tags. */
  private touched = false;
  private releaseLock: (() => void) | null = null;
  /** A read-only page's wait for the lock to come free (`pieceLockFreed`). */
  private lockWait: AbortController | null = null;
  private ticker: ReturnType<typeof setInterval> | undefined;
  /** Every write this page makes to the piece, one at a time: they all move one revision. */
  private writes: Promise<unknown> = Promise.resolve();
  private enqueue<T>(job: () => Promise<T>): Promise<T> {
    const run = this.writes.then(job, job);
    this.writes = run.catch(() => {});
    return run;
  }
  private readonly onHidden = () => { if (document.visibilityState === 'hidden') void this.session?.flush(); };
  private readonly onPageHide = () => void this.session?.flush();
  /** Ctrl/⌘+S is Save now, never the browser's "Save page as" — on a piece page that only ever saves the
   *  app's HTML (the owner, 2026-12-05). The page claims the chord even where nothing is editable. */
  private readonly onSaveKey = (event: KeyboardEvent) => {
    if (event.code !== 'KeyS' || !(event.ctrlKey || event.metaKey) || event.shiftKey || event.altKey || event.isComposing) return;
    event.preventDefault();
    if (event.repeat) return;
    const session = this.session;
    if (!session || this.readOnly) return;
    // A half-typed fret is an edit the reader has made: commit it, so it is saved too.
    this.editor?.refresh();
    const status = this.save?.status;
    if (status === 'conflict' || status === 'failed') { this.openPanel('save'); return; }
    if (status === 'clean') { this.showNotice('Already saved — nothing has changed'); return; }
    void session.checkpoint().then(() => {
      if (this.session !== session) return;
      // A save that meets another device's, or fails, needs a choice the Save panel offers.
      if (this.save?.status === 'conflict' || this.save?.status === 'failed') this.openPanel('save');
    });
  };

  static styles = [backStyles, css`
    :host {
      display: block;
      height: 100%;
    }
    mnx-score-frame {
      height: 100%;
    }
    /* Lyrics put away under a video: one quiet row to bring them back, in place of the panel. */
    mnx-score-frame > .lyrics-bar {
      flex: none;
      min-height: 0;
      display: flex;
      align-items: center;
      gap: 8px;
      height: 44px;
      padding: 0 12px;
      border: 0;
      border-top: 1px solid var(--frame-line, var(--line));
      background: transparent;
      color: var(--ink-dim);
      font: inherit;
      font-weight: 500;
      text-align: left;
      cursor: pointer;
    }
    mnx-score-frame > .lyrics-bar span { flex: 1; }
    mnx-score-frame > .lyrics-bar:hover { color: var(--ink); }
    mnx-score-frame > .lyrics-bar kbd { font: inherit; font-size: 12px; padding: 1px 5px; border: 1px solid var(--line); border-radius: 3px; }
    /* The viewer is its own scroll container at the pane's full height; its
       5px of padding must count inside that height, or the pane overflows by
       10px and grows a second scrollbar beside the viewer's own. */
    mnx-document-viewer {
      display: block;
      height: 100%;
      box-sizing: border-box;
    }
    mnx-document-viewer[hidden] {
      display: none;
    }
    .notice {
      max-width: 36rem;
      margin: 20vh auto 0;
      padding: 0 24px;
      color: var(--ink-dim);
    }
    .notice h1 {
      font-size: 1.4rem;
      color: var(--ink);
      margin: 0 0 12px;
    }
    .notice a {
      color: inherit;
    }
    /* The save chip sits beside the title — the frame's chips slot — so it is on
       screen at any width; the tools row is where things go to be clipped. */
    button.save {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      padding: 2px 6px;
      border: 0;
      border-radius: 3px;
      background: transparent;
      font: inherit;
      font-size: 13px;
      color: var(--ink-3, var(--ink-dim));
      white-space: nowrap;
      cursor: pointer;
    }
    button.save:hover,
    button.save[aria-pressed='true'] {
      background: light-dark(oklch(0.93 0.003 60), oklch(0.27 0.004 60));
    }
    button.save:focus-visible {
      outline: 2px solid var(--accent);
      outline-offset: 1px;
    }
    button.save svg {
      width: 15px;
      height: 15px;
    }
    /* A phone's one-row header: the way back is its arrow alone, and the save
       chip its glyph and tone; aria-label keeps the way back's name when the
       word is hidden, and the chip still opens the panel that words it. */
    @container (max-width: 560px) {
      a[slot='back'] {
        padding: 0 4px;
      }
      button.save span {
        display: none;
      }
    }
    .mode[slot='actions'] {
      display: inline-flex;
      flex: none;
      height: 32px;
      border: 1px solid var(--line);
      border-radius: 3px;
      overflow: hidden;
    }
    .mode button {
      padding: 0 10px;
      border: 0;
      background: transparent;
      color: var(--ink-3, var(--ink-dim));
      font: inherit;
      font-size: 13px;
      font-weight: 500;
      cursor: pointer;
    }
    .mode button:hover {
      color: var(--ink);
    }
    .mode button[aria-pressed='true'] {
      background: var(--ink);
      color: var(--frame-ground, var(--bar));
    }
    .mode button:focus-visible {
      outline: 2px solid var(--accent);
      outline-offset: -2px;
    }
    /* Keys, after a rule at the end of the frame's tools. What plays and how it
       sounds moved to the tray's Mix field and its panel (2026-10-16). */
    span.rule[slot='actions'] {
      align-self: center;
      width: 1px;
      height: 22px;
      margin: 0 2px;
      background: var(--frame-line, var(--line));
    }
    /* A phone has no room for it. */
    @media (max-width: 480px) { span.rule[slot='actions'] { display: none; } }
    /* Keys is for the editor's few, and Performances for afterwards: the faintest things on the row. */
    button.keys[slot='actions'] {
      border-color: transparent;
      color: var(--ink-faint);
    }
    button.keys[slot='actions']:hover,
    button.keys[slot='actions'][aria-pressed='true'] {
      border-color: transparent;
      background: var(--frame-press, var(--hover));
      color: var(--ink);
    }
    /* Where the editor's surfaces hang: over the whole score pane, passing every pointer through. */
    .editor-overlay {
      position: absolute;
      inset: 0;
      z-index: 4;
      pointer-events: none;
    }
    .toast {
      position: absolute;
      z-index: 5;
      left: 50%;
      bottom: 12px;
      transform: translateX(-50%);
      margin: 0;
      padding: 6px 12px;
      border: 1px solid var(--line);
      border-radius: 3px;
      background: var(--bar, light-dark(#fff, #222));
      font-size: 13px;
      pointer-events: none;
    }
    .toast.warning {
      width: max-content;
      max-width: min(560px, calc(100% - 32px));
      border-color: light-dark(#a12121, #ffb4ab);
      line-height: 1.4;
    }
    .viewing {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 10px;
      margin: 0;
      /* The frame's focus mark sits on the pane's top-right corner. */
      padding: 8px 56px 8px 14px;
      border-bottom: 1px solid var(--line);
      background: light-dark(oklch(0.95 0.02 85), oklch(0.3 0.03 85));
      font-size: 13px;
    }
    .viewing span {
      flex: 1;
      min-width: 12rem;
    }
    .viewing button {
      font: inherit;
      color: inherit;
      background: transparent;
      border: 1px solid var(--line);
      border-radius: 3px;
      padding: 4px 10px;
      cursor: pointer;
    }
    .viewing button:disabled {
      opacity: 0.4;
      cursor: default;
    }
    button.save.risk {
      color: var(--accent);
    }
    button.save.warn {
      color: light-dark(#a12121, #ffb4ab);
    }
    /* Update rides with the save chip for the same reason: on screen at any width. */
    button.update {
      padding: 2px 8px;
      border: 1px solid var(--accent);
      border-radius: 3px;
      background: transparent;
      font: inherit;
      font-size: 13px;
      color: var(--accent);
      white-space: nowrap;
      cursor: pointer;
    }
  `];

  /** Whatever is unsaved goes to the library first; the recovery record covers what cannot. */
  private async reloadForUpdate() {
    await this.session?.flush().catch(() => {});
    location.reload();
  }

  private onThemeChange(event: CustomEvent<ThemeSetting>) {
    this.theme = event.detail;
    setTheme(this.theme);
  }

  /** How long the screen stays held after the last touch, key or playback
   *  change — long enough to read a page and pick up the instrument, short
   *  enough that a phone left on a desk still sleeps. */
  private static readonly AWAKE_IDLE_MS = 10 * 60_000;
  private awake: ActivityWakeLock | null = null;
  /** A stop, a bar change, a loop wrapping: playback is the reader using the page. */
  private onPlaybackActivity = () => this.awake?.poke();

  connectedCallback() {
    super.connectedCallback();
    // Opening in Scroll, what draws it is fetched beside the piece rather than after it.
    if (this.mode === 'follow') void this.loadFollow();
    document.addEventListener('visibilitychange', this.onHidden);
    window.addEventListener('pagehide', this.onPageHide);
    window.addEventListener('keydown', this.onSaveKey);
    this.ticker = setInterval(() => { if (this.save) this.now = Date.now(); }, 30_000);
    // The player holds the screen while it sounds; this holds it between takes
    // too, for as long as the reader keeps touching or playing.
    this.awake = activityWakeLock(document, PiecePage.AWAKE_IDLE_MS);
    this.addEventListener('playback-state-changed', this.onPlaybackActivity);
  }

  disconnectedCallback() {
    document.removeEventListener('visibilitychange', this.onHidden);
    window.removeEventListener('pagehide', this.onPageHide);
    window.removeEventListener('keydown', this.onSaveKey);
    clearInterval(this.ticker);
    this.removeEventListener('playback-state-changed', this.onPlaybackActivity);
    this.dropResult();
    this.awake?.dispose(); this.awake = null;
    this.endSession();
    void this.flushSync();
    void this.flushPrefs();
    ++this.generation;
    this.unfollow?.(); this.unfollow = null; this.cancelPress();
    this.pageLent?.end(); this.pageLent = null;
    this.follow?.dispose(); this.follow = null;
    this.binding?.dispose();
    this.binding = null;
    super.disconnectedCallback();
  }

  // The viewer and the player are always in the DOM (the viewer hidden until a
  // document arrives) so the binding is made once and survives piece-to-piece
  // navigation.
  protected updated(changed: Map<PropertyKey, unknown>) {
    if (changed.has('pieceId')) void this.load();
    let fresh = false;
    if (!this.binding && this.player && this.viewer) {
      if (this.playOnly && !this.pressBound) {
        this.pressBound = true;
        this.viewer.addEventListener('pointerdown', this.onPressStart, true);
        this.viewer.addEventListener('pointermove', this.onPressMove, true);
        for (const type of ['pointerup', 'pointercancel', 'pointerleave']) this.viewer.addEventListener(type, this.cancelPress, true);
        this.viewer.addEventListener('contextmenu', this.onContextMenu, true);
      }
      this.binding = bindPlayback(this, this.viewer, this.player);
      this.masterVolume = this.player.masterVolume;
      fresh = true;
    }
    if (this.binding && this.doc && (fresh || changed.has('doc'))) this.present(this.doc);
    // The pane, the lock or an older version on screen changed what the keys may do and where the cursor may show.
    if (this.editor && (changed.has('view') || changed.has('viewing') || changed.has('readOnly') || changed.has('followSettings')))
      void this.viewer?.updateComplete.then(() => { this.editor?.refresh(); this.restoreLyrics(); });
    this.syncViewerViews();
    this.syncFollow();
    if (changed.has('scoreShape') && changed.get('scoreShape')) void this.rereadTake();
  }

  private async load() {
    this.endSession();
    this.versionTitle = null;
    void this.flushSync();
    void this.flushPrefs();
    const generation = ++this.generation;
    this.unfollow?.(); this.unfollow = null; this.lyricsOpen = false; this.lyricsAt = null;
    this.pageLent?.end(); this.pageLent = null;
    this.followSettings = PiecePage.opening(this.mode, { ...this.followSettings, ...(this.followSettings.mode === 'microphone' ? { mode: 'keep-up' as const } : {}) });
    this.follow?.forget();
    this.binding?.dispose(); this.binding = null;
    this.player?.stop();
    if (this.player) this.player.performance = null;
    this.recordings = []; this.snapshot = null;
    this.doc = null;
    this.error = '';
    this.playbackNoticeSaid = '';
    this.loading = true;
    this.editOpen = false; this.recordingsOpen = false; this.playOpen = false; this.saveOpen = false; this.keysOpen = false; this.editingRecordingId = null; this.addingRecording = false;
    this.loaded = SYNTH; this.listening = null; this.takeSources = []; this.fresh = []; this.takeSynth = this.finishing = false; this.openingTurn = ++this.loadTurn;
    this.layers = ALONE; this.chosenRecordingId = null;
    this.videoDividerPercent = null;
    this.lyricsChoice = null; this.prefsRead = false;
    ({ hidden: this.hiddenParts, mix: this.partMix } = readParts(this.pieceId));
    try {
      const readPair = () => Promise.all([
        this.client.canonical(this.pieceId),
        this.client.piece(this.pieceId).then(r => r.snapshot, () => null),
      ]);
      let [canonical, snapshot] = await readPair();
      const mismatched = () => snapshot && canonical.renditionId !== undefined && canonical.renditionId !== snapshot.piece.canonical_rendition_id;
      // Immutable rendition identity pairs the file with its metadata even when
      // the canonical pointer changes between the two parallel reads.
      for (let attempt = 0; mismatched() && attempt < 2; attempt++) [canonical, snapshot] = await readPair();
      if (mismatched()) throw new Error('The score changed while opening. Reopen the piece to review its current timings.');
      const { bytes, filename } = canonical;
      if (generation !== this.generation) return;
      this.snapshot = snapshot;
      this.setRecordings(snapshot);
      // The library remembers what was opened; the recent sort reads it. Never blocking.
      void this.client.opened(this.pieceId).catch(() => {});
      const opened = await openLocalFile(new File([bytes], filename));
      if (generation !== this.generation) return;
      let mnxJson = opened.document;
      this.conversionNotes = opened.warnings;
      if (snapshot && canonical.renditionId) {
        const recovered = await this.beginSession(this.pieceId, mnxJson, canonical.renditionId);
        if (generation !== this.generation) return;
        if (recovered) mnxJson = recovered;
      }
      this.doc = {
        id: `library:${this.pieceId}`,
        name: (this.touched ? documentTitle(mnxJson) : null) ?? this.tag('title') ?? documentTitle(mnxJson) ?? opened.name,
        lastUpdated: Date.now(),
        mnxJson,
      };
      void this.applyPrefs(snapshot, mnxJson.parts.length, generation);
    } catch (error) {
      if (generation !== this.generation) return;
      this.error = error instanceof Error ? error.message : 'The library is unavailable.';
      if (error instanceof LibraryRequestError && error.status === 403) location.hash = '#/not-permitted';
    } finally {
      if (generation === this.generation) this.loading = false;
    }
  }

  // ── editing and saving ──────────────────────────────────────────────────
  // Nobody is asked to save. The session is told when the document changes and
  // does the rest: a local recovery record while edits are unsaved, a `.gp`
  // checkpoint after a pause, and the round trip measured every time
  // (src/storage/saveSession.ts holds the logic; these are its ports).

  /** Start saving for the piece just opened. Returns this device's unsaved edits, if it has any to continue from. */
  private async beginSession(pieceId: string, document: MnxStructure, renditionId: string): Promise<MnxStructure | null> {
    // A play-only device takes no lock: holding it would lock a real editor out from elsewhere.
    const generation = this.generation;
    const context = new PieceSaveContext(this.snapshot?.tags ?? [], BUILD, checkForStorage);
    const lock = this.playOnly ? { writable: false, release: () => {} } : await acquirePieceLock(pieceId, navigator.locks);
    if (generation !== this.generation) { lock.release(); return null; }
    this.releaseLock = lock.release;
    this.readOnly = !lock.writable;
    // Read-only because the lock was taken: wait for it, then reopen with editing (and
    // with whatever the other page saved). A reload of this same tab is the usual cause.
    if (!lock.writable && !this.playOnly) {
      const waiting = new AbortController();
      this.lockWait?.abort(); this.lockWait = waiting;
      void pieceLockFreed(pieceId, navigator.locks, waiting.signal).then(() => {
        if (!waiting.signal.aborted && generation === this.generation && this.pieceId === pieceId && this.readOnly) void this.load();
      });
    }
    const revisionOf = async () => (this.snapshot?.piece.id === pieceId ? this.snapshot : (await this.client.piece(pieceId)).snapshot).piece.revision;
    const session = new SaveSession<MnxStructure>(pieceId, document, { renditionId }, {
      prepare: doc => context.prepare(doc),
      save: checkpoint => this.enqueue(async () => {
        try {
          const saved = await this.client.saveCheckpoint(pieceId, { expectedRevision: await revisionOf(), derivedFrom: checkpoint.derivedFrom,
            file: checkpoint.file, derivedTags: checkpoint.derivedTags, check: checkpoint.check, name: checkpoint.name, evidence: checkpoint.evidence });
          const losses = context.saved(checkpoint);
          context.updateTags(saved.snapshot.tags);
          if (this.pieceId === pieceId && this.session === session) { this.snapshot = saved.snapshot; this.losses = losses; }
          return { renditionId: saved.snapshot.piece.canonical_rendition_id!, unchanged: saved.unchanged };
        } catch (error) {
          if (error instanceof LibraryRequestError && error.status === 409) throw new StaleWriteError();
          throw error;
        }
      }),
      current: async () => {
        const fresh = (await this.client.piece(pieceId)).snapshot;
        context.updateTags(fresh.tags);
        if (this.pieceId === pieceId && this.session === session) { this.snapshot = fresh; this.setRecordings(fresh); }
        return { renditionId: fresh.piece.canonical_rendition_id ?? null };
      },
      recovery: recoveryStore, now: () => Date.now(), build: BUILD,
      schedule: (fn, ms) => { const timer = setTimeout(fn, ms); return () => clearTimeout(timer); }
    }, state => { if (this.session === session) { this.save = state; this.now = Date.now(); } });
    this.session = session;
    this.save = session.snapshot;
    this.losses = []; this.touched = false; this.viewing = null;
    let live = document;
    let found = this.readOnly ? null : await session.recoverable().catch(() => null);
    if (this.session !== session) return null;
    if (found) {
      const record = found.record.document as MnxStructure | undefined;
      if (record && typeof record === 'object' && record.mnx && Array.isArray(record.parts) && record.global) {
        live = found.record.document; this.touched = true;
        if (found.stale) this.saveOpen = true;
      } else {
        const unreadable = found; found = null;
        // Not something this build can open: hand it over as a file rather than guess at it.
        this.download(new Blob([JSON.stringify(unreadable.record.document, null, 2)], { type: 'application/json' }), `${pieceId}.recovered.json`);
        await session.discardRecovery();
        if (this.session !== session) return null;
        this.error = 'Unsaved edits from this device could not be opened here, so they were downloaded as a file.';
      }
    }
    // The editor's mount is its own chunk: a piece that only plays never loads it — which on a
    // touch device is every piece. The session still exists, and stays idle with nothing to save.
    if (this.playOnly) {
      this.editor?.dispose(); this.editor = null;
      session.adopt(live);
      return null;
    }
    // It copies the document it is given, so the save session is told which object IS the saved
    // one (or the recovered one) from here on.
    const { bindEditor } = await import('../../../src/elements/editorHost.ts');
    if (this.session !== session) return null;
    this.editor?.dispose();
    const editor = bindEditor(this.viewer, this.viewer, live, {
      documentId: '', onChange: doc => this.showDocument(doc),
      overlay: this.renderRoot.querySelector<HTMLElement>('.editor-overlay') ?? undefined,
      lyricPanel: this.renderRoot.querySelector<HTMLElement>('mnx-score-frame') ?? undefined,
      lyricSlot: 'lyrics',
      onLyricsChoice: open => { this.lyricsChoice = open; this.editorLyrics = open; this.schedulePrefs(); },
      title: () => (this.doc ? documentTitle(this.doc.mnxJson) : null) ?? this.tag('title') ?? 'Untitled',
      // The lyric editor's live preview: drawn by the viewer alone — never played, never told to the save
      // session. Putting it away waits for the frame in hand: a commit's document reaches the viewer through
      // `present` in this element's update, and redrawing the one before it in between would flash it.
      onPreview: preview => {
        const shown = ++this.previewGeneration;
        if (preview && this.doc) this.binding?.preview({ ...this.doc, lastUpdated: Date.now(), mnxJson: preview });
        else void this.updateComplete.then(() => { if (shown === this.previewGeneration) this.binding?.preview(null); });
      },
      lyricDrafts: lyricDrafts(this.pieceId),
      clipboard: selectionClipboard,
      onNotice: notice => this.showNotice(notice.message),
      onState: () => {
        if (this.keysOpen || this.editOpen) this.requestUpdate();
        this.editorLyrics = !!this.editor?.lyricsOpen;
      },
      onRefused: (intent, reason, context) => this.sayRefused(intent, reason, context),
      readOnly: () => this.readOnly, suspended: () => !!this.viewing, playingAlong: () => this.playingAlong,
      // One cursor (core-single-cursor.md): the edit cursor is the playhead.
      playback: this.binding?.cursor
    });
    this.editor = editor;
    if (found) session.recover({ ...found.record, document: editor.document }, found.stale);
    else session.adopt(editor.document);
    return editor.document;
  }

  private projection(doc: MnxStructure): ProjectedTag[] {
    return projectPieceTags(doc, this.snapshot?.tags ?? []);
  }

  /** Leaving the piece: save what is unsaved, then let go. The record stays until that save lands. */
  private endSession() {
    // The editor goes first: disposing it commits what the lyric panel holds, and that has to reach the session.
    this.editor?.dispose(); this.editor = null;
    const session = this.session;
    this.session = null; this.save = null;
    this.lockWait?.abort(); this.lockWait = null;
    const release = this.releaseLock; this.releaseLock = null;
    if (session) void session.flush().finally(() => { session.dispose(); release?.(); });
    else release?.();
  }

  private download(blob: Blob, filename: string) {
    const url = URL.createObjectURL(blob);
    const link = Object.assign(document.createElement('a'), { href: url, download: filename });
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
  }

  /** An edit, an undo or a redo: the one way the document changes on this page. */
  private showDocument(mnxJson: MnxStructure) {
    if (!this.doc) return;
    this.touched = true;
    this.doc = { ...this.doc, name: documentTitle(mnxJson) ?? this.doc.name, lastUpdated: Date.now(), mnxJson };
    this.session?.documentChanged(mnxJson);
  }
  /** A sheet's edit goes through the same funnel as a key: the editor's session, which reports back through `showDocument`. */
  /**
   * Why an edit did not happen, in the line the page already uses for delete's
   * sentence. It exists because the opposite was genuinely baffling: on a piece
   * held open in another tab the cursor still moved — navigation is allowed
   * read-only — so a fret typed at a cursor sitting exactly where you put it
   * vanished, and the only clue was a chip beside the title.
   *
   * Navigation that simply ran out of score is NOT a refusal and says nothing;
   * a notice on every press of the last bar would be noise. Everything that
   * means *you cannot do that* speaks.
   */
  private sayRefused(intent: EditorIntent, reason: RefusalReason, context?: RefusalContext) {
    const notice = refusalNotice(intent, reason, context);
    if (notice) this.showNotice(notice.message);
  }

  /** One line, one timer — delete's sentence, a refusal, the clipboard and playback share it.
   *  A warning stays longer: it names something about the piece, not a keystroke. */
  private showNotice(message: string, tone: 'info' | 'warning' = 'info') {
    this.notice = { message, tone };
    clearTimeout(this.noticeTimer);
    this.noticeTimer = setTimeout(() => (this.notice = null), tone === 'warning' ? 8000 : 4000);
  }

  private applyIntent(intent: EditorIntent) { this.editor?.handleIntent(intent); this.requestUpdate(); }
  private undoEdit() { this.editor?.undo(); this.requestUpdate(); }
  private redoEdit() { this.editor?.redo(); this.requestUpdate(); }

  // ── versions: look at one, go back to one ───────────────────────────────
  // The service keeps every save; the pointer names the current one. Looking at
  // an older version puts ITS document on screen and tells the save session
  // nothing; making it current moves the pointer and reopens the piece.

  private versions() { return pieceVersions(this.snapshot?.renditions ?? [], this.snapshot?.piece.canonical_rendition_id); }

  private async viewVersion(id: string) {
    const version = this.versions().find(v => v.id === id), doc = this.doc, generation = this.generation;
    if (!version || !doc || this.session?.dirty) return;
    try {
      this.player?.pause();
      const opened = await openLocalFile(new File([await this.client.rendition(id)], `${id}.${version.format}`));
      if (generation !== this.generation) return;
      this.versionTitle = null;
      this.viewing = { id, label: `${version.label} · ${savedAge(Date.parse(version.createdAt), Date.now())}`, document: opened.document };
      this.doc = { ...doc, name: documentTitle(opened.document) ?? doc.name, lastUpdated: Date.now(), mnxJson: opened.document };
    } catch (error) {
      this.error = `That version could not be opened: ${error instanceof Error && error.message ? error.message : 'the library is unavailable.'}`;
    }
  }
  private closeVersion() {
    const current = this.session?.document;
    if (!this.viewing || !this.doc || !current) return;
    this.viewing = null; this.versionTitle = null;
    this.doc = { ...this.doc, name: documentTitle(current) ?? this.doc.name, lastUpdated: Date.now(), mnxJson: current };
  }
  private async makeVersionCurrent(id: string, libraryTitle?: string) {
    const viewing = this.viewing, session = this.session, snapshot = this.snapshot;
    if (!viewing || viewing.id !== id || !session || !snapshot || this.readOnly || session.dirty || !session.baseRenditionId || this.versionBusy) return;
    const derivedTags = this.projection(viewing.document);
    if (!derivedTags.some(t => t.dimension === 'title') && libraryTitle === undefined) {
      this.versionTitle = { id, title: this.tag('title') ?? '' };
      this.saveOpen = false;
      await this.updateComplete;
      this.shadowRoot?.querySelector<HTMLInputElement>('.version-title input')?.focus();
      return;
    }
    if (libraryTitle !== undefined && !libraryTitle.trim()) return;
    this.versionBusy = true;
    this.error = '';
    try {
      await this.enqueue(() => this.client.revertTo(snapshot.piece.id, (this.snapshot ?? snapshot).piece.revision, session.baseRenditionId!, id, derivedTags, libraryTitle));
      this.session = null; session.dispose();
      await this.load();
    } catch (error) {
      this.error = `That version was not made current: ${error instanceof LibraryRequestError && error.status === 409 ? 'this piece was saved somewhere else — reopen it.' : error instanceof Error && error.message ? error.message : 'the library is unavailable.'}`;
    } finally { this.versionBusy = false; }
  }

  /** Delete the piece: save what is unsaved first (a restore brings back what was SAVED), then leave for the library, which offers the undo. */
  private async deletePiece() {
    const session = this.session, snapshot = this.snapshot;
    if (!snapshot || this.readOnly) return;
    const title = (this.doc ? documentTitle(this.doc.mnxJson) : null) ?? this.tag('title') ?? 'Untitled';
    try {
      await session?.flush();
      await this.enqueue(() => this.client.deletePiece(snapshot.piece.id, (this.snapshot ?? snapshot).piece.revision));
      await session?.discardRecovery().catch(() => {});
      this.session = null; session?.dispose();
      try { sessionStorage.setItem(JUST_DELETED_KEY, JSON.stringify({ id: snapshot.piece.id, title })); } catch { /* the Deleted pieces page still has it */ }
      location.hash = libraryHref;
    } catch (error) {
      this.error = `The piece was not deleted: ${error instanceof Error && error.message ? error.message : 'the library is unavailable.'}`;
    }
  }

  /** A conflict, settled by keeping this device's document: it becomes a new piece, and the record goes. */
  private async saveMineAsCopy() {
    const session = this.session, doc = this.doc;
    if (!session || !doc) return;
    try {
      const result = await checkForStorage(session.document);
      const title = `${documentTitle(session.document) ?? this.tag('title') ?? doc.name} (copy)`;
      const tags = derivedLibraryTags(session.document).filter(t => t.dimension !== 'title');
      const { snapshot } = await this.client.createPiece({ filename: pieceFilename(title), bytes: result.bytes, producerVersion: BUILD, producerOptions: result.options },
        [{ dimension: 'title', value: title }, ...tags]);
      await session.discardRecovery();
      this.session = null; session.dispose();
      location.hash = pieceHref(snapshot.piece.id);
    } catch (error) {
      this.error = `The copy was not made: ${error instanceof Error ? error.message : 'the library is unavailable.'}`;
    }
  }
  /** Let this device's unsaved edits go and open what the library holds. */
  private async discardMine() {
    const session = this.session;
    if (!session) return;
    await session.discardRecovery().catch(() => {});
    this.session = null; session.dispose();
    await this.load();
  }

  /** Hand the document to the viewer and the player through one binding. The
   *  viewer resolves the view, and the views it can offer, from the document
   *  it now has — so the frame is rendered once more to ask it. */
  private present(doc: MnxDocument) {
    // A piece that cannot play, or plays other than as written, says so once — as it
    // opens, or as an edit changes what there is to say. The Play or record panel keeps the details.
    const said = playbackNotice(playbackNotes(this.binding!.setDocument(doc)));
    if (said && said !== this.playbackNoticeSaid) this.showNotice(said, 'warning');
    this.playbackNoticeSaid = said;
    const { performance, writtenBarDurations } = this.player;
    const shapeBefore = this.scoreShape;
    this.scoreShape = performance && writtenBarDurations ? performedShape(performance, writtenBarDurations) : '';
    // A bar added or removed, a repeat, a meter: the edits a sync and a reader feel most. Save them at once
    // rather than after the pause (studio authoring campaign, clause 6 — owed since the save pipeline).
    // Not guarded on `dirty`: an undo back to the saved document while a save is in flight
    // reads clean NOW and dirty once that save lands. checkpoint() is a no-op when clean
    // and idle, and while a save is in flight it queues one that runs only if still dirty.
    if (shapeBefore && this.scoreShape !== shapeBefore && this.touched && !this.viewing) void this.session?.checkpoint();
    void this.stampImportedSyncs();
    this.requestUpdate();
  }

  // ── imported syncs: remember the bars they were good for ────────────────
  // A Soundslice sync addresses performed bars by index and has nothing to
  // re-derive from, so the only way to know the bars moved under it is to
  // remember the shape it was last known good for. Nothing stamps them on the
  // way in (the operator ingest knows no score), so Studio does on first sight:
  // the sync plays today, and from here on a bar inserted, a repeat added or a
  // re-export with different bars shows in the Source sheet. Once per recording.
  private async stampImportedSyncs() {
    const piece = this.snapshot?.piece.id, shape = this.scoreShape, generation = this.generation;
    if (!piece || !shape || this.readOnly) return;
    for (const row of this.snapshot!.recordings.filter(r => isImportedSync(r) && storedScoreShape(r.provenance) === null)) {
      try {
        const saved = await this.enqueue(async () => {
          const current = this.snapshot?.piece.id === piece ? this.snapshot : null;
          if (!current || generation !== this.generation) return null;
          return this.client.saveRecording(piece, row.id, current.piece.revision, { name: row.name || 'Recording', scoreShape: shape });
        });
        if (!saved || generation !== this.generation) return;
        this.snapshot = { ...saved.snapshot, tags: saved.snapshot.tags ?? this.snapshot?.tags ?? [] };
        this.setRecordings(this.snapshot);
      } catch { return; /* a stamp is a convenience: the next open tries again */ }
    }
  }

  private tag(dimension: string): string | null {
    return this.snapshot?.tags.find(t => t.dimension === dimension)?.shown ?? null;
  }

  private setRecordings(snapshot: LibrarySnapshot | null) {
    const recordings: RecordingSource[] = (snapshot?.recordings ?? []).filter(r => r.kind === 'audio' || (r.kind === 'youtube' && r.external_id)).map(r => {
      let syncpoints: unknown = null;
      try { syncpoints = r.syncpoints === null ? null : JSON.parse(r.syncpoints); } catch { syncpoints = r.syncpoints; }
      const syncSegments = storedSyncSegments(r.provenance) ?? undefined;
      const cents = storedTuningCents(r.provenance), tuning = cents === null ? {} : { tuningCents: cents };
      return r.kind === 'youtube' ? { kind: 'youtube', id: r.id, name: r.name || 'YouTube recording', video: r.external_id!, syncpoints, syncSegments, ...tuning } : { kind: 'audio', id: r.id, name: r.name || 'Audio recording', media: this.client.recordingUrl(r.id), syncpoints, syncSegments, ...tuning };
    });
    if (JSON.stringify(recordings) !== JSON.stringify(this.recordings)) this.recordings = recordings;
  }
  private async refreshSnapshot() {
    const generation = this.generation;
    try {
      const snapshot = (await this.client.piece(this.pieceId)).snapshot;
      if (generation !== this.generation) return;
      const pointer = snapshot.piece.canonical_rendition_id;
      if (this.snapshot?.piece.canonical_rendition_id !== pointer && pointer !== this.session?.baseRenditionId) {
        // Saved somewhere else. Clean, reopen it; with edits here, keep them — the next checkpoint reports the conflict.
        if (!this.session?.dirty) { await this.load(); return; }
      }
      this.player?.pause(); this.snapshot = snapshot; this.setRecordings(snapshot);
    } catch { /* keep what we have */ }
  }

  // ── the sync bar's edits, stored in the library ─────────────────────────
  // The player has already applied the edit to what is playing; this only
  // persists it. The segments ride as the sync's provenance beside the derived
  // tuples, through the same route a recording's name is saved by.
  private onSyncEdit(event: CustomEvent<SyncEdit>) {
    if (this.readOnly) return;
    this.pendingSync = { ...event.detail, piece: this.snapshot?.piece.id ?? this.pieceId };
    clearTimeout(this.syncTimer);
    this.syncTimer = setTimeout(() => void this.flushSync(), 700);
  }
  private async flushSync() {
    clearTimeout(this.syncTimer);
    const edit = this.pendingSync, snapshot = this.snapshot;
    if (this.syncSaving || !edit || !snapshot) return;
    const piece = edit.piece;
    const row = snapshot.recordings.find(r => r.id === edit.sourceId);
    this.pendingSync = null;
    if (!row || snapshot.piece.id !== piece) return;
    this.syncSaving = true;
    const generation = this.generation;
    const rawSync: StudioSyncPayload = { format: SYNC_SEGMENTS_FORMAT, segments: edit.segments, syncpoints: edit.syncpoints };
    const save = (revision: number) => this.client.saveRecording(piece, row.id, revision, { name: row.name || 'Recording', rawSync });
    try {
      // In the page's one write queue: a checkpoint and a sync save move the same revision.
      const saved = await this.enqueue(async () => {
        try { return await save((this.snapshot?.piece.id === piece ? this.snapshot : snapshot).piece.revision); }
        catch (error) {
          // Another save (a tag, the recording's name) moved the revision: the
          // segments are still this reader's latest intent, so retry on the new one.
          if (!(error instanceof LibraryRequestError) || error.status !== 409) throw error;
          return save((await this.client.piece(piece)).snapshot.piece.revision);
        }
      });
      if (generation !== this.generation) return;
      this.snapshot = { ...saved.snapshot, tags: saved.snapshot.tags ?? this.snapshot?.tags ?? [] };
      this.setRecordings(this.snapshot);
      if (this.error.startsWith('The sync was not saved')) this.error = '';
    } catch (error) {
      if (generation === this.generation) this.error = `The sync was not saved: ${error instanceof Error ? error.message : 'the library is unavailable.'}`;
    } finally {
      this.syncSaving = false;
      if (this.pendingSync && generation === this.generation) void this.flushSync();
    }
  }

  // ── what the frame changes, stored per browser ──────────────────────────

  private onViewChange(event: CustomEvent<ViewMode>) {
    this.view = event.detail;
    write(VIEW_KEY, this.view);
  }
  private setDisplay(next: DisplayOptions) {
    this.display = normalizeDisplayPreferences(next);
    write(DISPLAY_KEY, JSON.stringify(this.display));
  }
  private onDisplayChange(event: CustomEvent<DisplayOptions>) {
    this.setDisplay(event.detail);
  }
  private onFocusChange(event: CustomEvent<boolean>) {
    this.focused = event.detail;
    write(FOCUSED_KEY, String(this.focused));
  }
  private onVideoDividerChange(event: CustomEvent<number>) {
    this.videoDividerPercent = event.detail;
    this.schedulePrefs();
  }

  private onUnrolledChange(event: CustomEvent<boolean>) {
    this.unrolled = event.detail;
    write(UNROLLED_KEY, String(this.unrolled));
  }
  private onZoomChange(event: CustomEvent<ZoomPadChange>) {
    const { staffSp, densityH } = event.detail;
    this.staffSp = staffSp;
    this.densityH = densityH;
    // Null restores the product default on the next load; numeric choices are
    // persisted exactly as requested.
    write(STAFF_SP_KEY, staffSp === null ? null : String(staffSp));
    write(SPACE_SP_KEY, densityH === null ? null : String(densityH));
  }
  private onSpacingModeChange(event: CustomEvent<'natural' | 'fill'>) {
    this.spacingMode = event.detail;
    write(SPACING_MODE_KEY, this.spacingMode);
  }
  private readonly densitySteps = () => this.viewer?.densitySteps() ?? null;

  // ── the page or the scrolling view, and who plays (docs/play-along.md) ───

  private static opening(mode: PieceMode, settings: PlayAlongSettings): PlayAlongSettings {
    return mode === 'edit' && settings.mode !== 'keep-up' ? { ...settings, mode: 'keep-up' } : settings;
  }
  /** Somebody other than the tray is followed: the score they play from is not to be edited. */
  private get playingAlong(): boolean { return this.followSettings.mode !== 'keep-up'; }
  private async loadFollow() {
    if (this.followLoading) return;
    this.followLoading = true;
    try {
      const { FollowSession, followOnPage } = await import('./follow.ts');
      if (!this.isConnected) return;
      this.followOnPage = followOnPage;
      const follow = new FollowSession();
      follow.addEventListener('settings-change', event => this.changeFollow((event as CustomEvent<PlayAlongSettings>).detail));
      follow.addEventListener('performance-played', event => void this.onPerformance((event as CustomEvent<PlayedPerformance>).detail));
      follow.addEventListener('performance-deleted', event => void this.onDeleted((event as CustomEvent<string>).detail));
      follow.addEventListener('record-again', event => void this.recordAgain((event as CustomEvent<number>).detail));
      follow.addEventListener('change', () => {
        this.finishing = !!follow.over?.finishing;
        // It is being assessed from the press of Stop, though its sound is still on its way.
        if (this.finishing) { if (this.result?.id !== '') { this.dropResult(); this.result = { id: '', working: 'Assessing your take…', done: 0, scored: null, bars: [] }; } }
        else if (this.result && this.result.id !== (follow.over?.performance?.id ?? null)) this.dropResult();
      });
      this.follow = follow;
    } catch (error) {
      this.error = `Playing along could not be opened: ${error instanceof Error ? error.message : String(error)}`;
      this.followSettings = { ...this.followSettings, mode: 'keep-up' };
      this.setMode('edit');
    } finally { this.followLoading = false; }
  }
  private followOnPage: typeof import('./follow.ts').followOnPage | null = null;
  /** Tell whoever plays along what this page has. On the page, keeping up with the tray is what the page does by itself. */
  private syncFollow() {
    const active = !!this.doc && !!this.binding && (this.mode === 'follow' || this.playingAlong), { follow } = this;
    if (!follow) { if (active) void this.loadFollow(); return; }
    follow.update({
      active, player: this.player ?? null, document: this.doc?.mnxJson ?? null, settings: this.followSettings,
      keep: this.snapshot ? whereabouts(this.pieceId, this.heading, this.viewing?.id ?? this.session?.baseRenditionId ?? this.snapshot.piece.canonical_rendition_id ?? null, !this.viewing && !!this.session?.dirty) : null,
    });
    const lend = active && this.mode === 'edit' ? this.binding : null;
    if (lend !== (this.pageLent?.binding ?? null)) {
      this.pageLent?.end();
      this.pageLent = lend && { binding: lend, end: this.followOnPage!(follow, lend) };
    }
  }
  private changeFollow(settings: PlayAlongSettings) {
    const was = this.playingAlong, will = settings.mode !== 'keep-up', bar = was ? this.follow?.bar : undefined;
    if (!was && will && this.mode === 'edit') this.handOver();
    this.followSettings = settings;
    writePlayAlongSettings(settings);
    // The cursor is back: where they had got to.
    if (was && !will && this.mode === 'edit' && bar !== undefined && bar !== this.barNow) this.goToBar(bar);
  }
  /** A take, from the bar the reader is at: the session starts it, and asks for the old way back when it stops. */
  private record() { if (this.doc && this.followSettings.mode !== 'microphone') this.changeFollow({ ...this.followSettings, mode: 'microphone' }); }
  /** Another, from where the last began. */
  private async recordAgain(bar: number) {
    if (this.loaded !== NEW_TAKE) await this.loadSlot(NEW_TAKE);
    if (this.mode === 'edit' && !this.playingAlong) this.goToBar(bar);
    else this.follow?.goTo(bar);
    this.record();
  }
  /** What a take's result says to do next: the synth, round those bars at that tempo. Nothing starts. */
  private async practise({ bars, rate }: Practice) {
    this.closePanel();
    this.follow?.putAway();
    if (this.loaded !== SYNTH) await this.loadSlot(SYNTH);
    const { player } = this;
    if (!player || this.loaded !== SYNTH) return;
    player.setLoopBars(bars);
    player.setRate(rate);
    const bar = bars?.first ?? 0;
    if (this.mode === 'edit' && !this.playingAlong) this.goToBar(bar); else this.follow?.goTo(bar);
  }
  /** The cursor's place becomes the tray's, and what is half typed is typed. */
  private handOver() {
    this.editor?.refresh();
    this.editor?.closeInspector();
    // A move the player has not caught up with yet is where whoever plays starts.
    const bar = this.barNow;
    // The editor would send it there in a moment, which is too late for whoever starts now.
    if (!this.binding?.cursor.playing && bar !== this.player?.scorePosition?.ordinal) this.player?.seek(bar);
  }
  /** The bar the reader is at: the playhead while it plays, else where Play would start from the cursor. */
  private get barNow(): number {
    const cursor = this.binding?.cursor;
    return (cursor?.playing ? undefined : this.editor?.session.playStart?.ordinal) ?? cursor?.playhead?.ordinal ?? 0;
  }
  private setMode(mode: PieceMode) {
    if (mode === this.mode) return;
    if (mode === 'follow') {
      if (!this.playingAlong) this.handOver();
    } else {
      // Playing, the playhead is the cursor. Paused in the bar it is in already, the cursor keeps its note.
      const bar = this.follow?.active ? this.follow.bar : this.barNow;
      if (!this.playingAlong && !this.binding?.cursor.playing && bar !== this.barNow) this.goToBar(bar);
      // The score was out of reach until the frame is uncovered.
      void this.updateComplete.then(() => this.frame?.updateComplete).then(() => { if (this.mode === 'edit' && !this.playOnly) this.viewer?.focus({ preventScroll: true }); });
    }
    this.mode = mode;
    writeMode(mode);
  }
  private goToBar(ordinal: number) {
    // The editor's cursor takes the player with it; without an editor the playhead is all there is.
    if (this.editor) this.editor.handleIntent({ type: 'goToPerformed', ordinal, onset: [0, 1] });
    else this.binding?.cursor.seek({ ordinal, offset: rational(0n, 1n) });
  }

  // ── the side panels: one at a time ──────────────────────────────────────

  private openPanel(which: 'edit' | 'play' | 'recording' | 'save' | 'keys' | null) {
    // What plays is the player's, which Follow has too; the other panels are the score's.
    if (which && which !== 'play' && which !== 'recording') this.setMode('edit');
    // The inspector gives way to a side panel; the lyrics are in the left column, and stay.
    this.editor?.closeInspector();
    this.keysOpen = which === 'keys';
    this.saveOpen = which === 'save';
    this.editOpen = which === 'edit';
    // The panel is in the video's place, and a take is not to go on behind it: both stop, as by their own button.
    if (which === 'play' || which === 'recording') { const lead = this.player?.follow?.lead; if (lead) lead.stop(); else this.player?.pause(); }
    this.playOpen = which === 'play';
    this.recordingsOpen = which === 'recording';
  }
  private closePanel() { this.playOpen = this.recordingsOpen = false; }
  /** Once the panel is off the page and the video is back in its place. */
  private async panelGone() {
    await this.updateComplete;
    await new Promise(requestAnimationFrame);
    await this.renderRoot.querySelector('mnx-score-frame')?.updateComplete;
  }
  /** What was played stops being the page's once the library, or this browser, has it. */
  private async onPerformance(performance: PlayedPerformance) {
    const { follow } = this, keeping = keepPerformance(this.client, performance);
    this.keeping.set(performance.id, keeping);
    if (this.pieceId === performance.where.piece) {
      const { id, file, seconds, playedAt } = performance, take: Take = { id, file, duration_s: seconds, played_at: playedAt, expires_at: null };
      this.fresh = [take, ...this.fresh];
      if (follow?.over?.performance?.id === id) void this.assessTake(take);
      // What was just played is what the button plays next, unless another has been begun or something else chosen.
      if (this.loaded === NEW_TAKE && this.followSettings.mode !== 'microphone') void this.loadSlot(id, take);
    }
    const kept = await keeping;
    this.keeping.delete(performance.id);
    follow?.takeKept(performance.id, kept);
    if (this.pieceId !== performance.where.piece) return;
    this.performed++;
    // The strip over the footer says it, if it is still about this one.
    if (follow?.over?.performance?.id === performance.id) return;
    if (kept === 'saved') this.showNotice('Performance saved');
    else this.showNotice(kept === 'waiting' ? 'The library could not be reached. Your performance is kept in this browser and will be saved later.' : 'Your performance could not be saved.', 'warning');
  }
  private readonly keeping = new Map<string, Promise<unknown>>();
  /** What takes are judged against, the recording its owner plays first. */
  private get originals(): OriginalRecording[] {
    return [...this.recordings].sort((a, b) => Number(b.id === this.chosenRecordingId) - Number(a.id === this.chosenRecordingId)).map(r => ({ id: r.id, kind: r.kind, syncpoints: r.syncpoints, cents: r.tuningCents ?? 0 }));
  }
  /** How the take that has just stopped went, over the footer, from the moment it stops. */
  @state() private result: { readonly id: string; readonly working: string; readonly done: number; readonly scored: Scored | null; readonly bars: readonly NamedBar[] } | null = null;
  private assessor: Assessor | null = null;
  private dropResult() { this.assessor?.close(); this.assessor = null; this.result = null; }
  private async assessTake(take: Take) {
    this.dropResult();
    const document = this.doc?.mnxJson ?? null, put = (change: Partial<NonNullable<typeof this.result>>) => { if (this.result?.id === take.id) this.result = { ...this.result, ...change }; };
    this.result = { id: take.id, working: 'Assessing your take…', done: 0, scored: null, bars: [] };
    try {
      const { Assessor, barsOf } = await import('./assessments.ts'), bars = await barsOf(document);
      if (this.result?.id !== take.id) return;
      put({ bars });
      const assessor = this.assessor = new Assessor(this.client, this.pieceId);
      await assessor.assess([take], this.originals, bars, { working: (working, done = 0) => put({ working, done }), scored: (_, scored) => put({ scored, working: '' }) }, false);
      assessor.close();
      if (this.assessor === assessor) this.assessor = null;
    } catch { put({ working: '', scored: { assessment: null, original: 'none' } }); }
  }
  private async onDeleted(id: string) {
    if (this.loaded === id) void this.loadSlot(NEW_TAKE);
    this.fresh = this.fresh.filter(t => t.id !== id);
    await this.keeping.get(id);
    try { await discardPerformance(this.client, id); }
    catch { this.showNotice('The library could not be reached, so your take is still there. Delete it beside the footer’s button.', 'warning'); }
    this.performed++;
  }
  // ── the lyrics in the left column ───────────────────────────────────────

  /** Whether the lyrics belong open on this piece: the owner's choice, else whether there are any. */
  private wantsLyrics(): boolean {
    return this.lyricsChoice ?? (!!this.doc && hasLyrics(this.doc.mnxJson));
  }
  /** Put the lyrics back where the owner left them, without taking the keyboard: on opening the
   *  piece, and after an older version or a lock that put them away has gone. */
  private restoreLyrics() {
    if (this.prefsRead && this.editor && !this.editor.lyricsOpen && this.wantsLyrics()) this.editor.openLyrics({ focus: false });
    this.editorLyrics = !!this.editor?.lyricsOpen;
  }
  /** The way back to lyrics put away under a video — Shift+L's, by pointer. */
  private showLyrics() {
    this.editor?.openLyrics();
    if (!this.editor?.lyricsOpen) return;
    this.lyricsChoice = true;
    this.editorLyrics = true;
    this.schedulePrefs();
  }

  // ── the lyrics, for reading, on a device that plays ─────────────────────
  // Studio does not edit on a touch device (roadmap/rejected/studio-editor-touch.md), but reading
  // the words is not editing: a long press on a syllable opens the lyric panel there, read-only,
  // and it follows the music as the score's own lyric does. A tap on a word in it seeks there.

  private pressBound = false;
  private pressTimer: ReturnType<typeof setTimeout> | undefined;
  private pressFrom: { x: number; y: number } | null = null;
  private unfollow: (() => void) | null = null;

  /** The drawn syllable (or a verse row's empty place under a note) a press is on. */
  private static syllableAt(event: Event): { key: string; line: string } | null {
    const ink = event.composedPath().find((node): node is Element =>
      node instanceof Element && node.matches('.lyric[data-playback-id], .lyric-gap[data-playback-id]'));
    return ink ? { key: ink.getAttribute('data-playback-id')!, line: ink.getAttribute('data-lyric-line') ?? '' } : null;
  }
  private readonly onPressStart = (event: PointerEvent) => {
    this.cancelPress();
    const syllable = PiecePage.syllableAt(event);
    if (!syllable || !event.isPrimary) return;
    this.pressFrom = { x: event.clientX, y: event.clientY };
    this.pressTimer = setTimeout(() => { this.pressTimer = undefined; void this.openLyrics(syllable.key, syllable.line); }, LONG_PRESS_MS);
  };
  /** A finger that moves is scrolling or zooming, not pressing. */
  private readonly onPressMove = (event: PointerEvent) => {
    if (this.pressFrom && Math.hypot(event.clientX - this.pressFrom.x, event.clientY - this.pressFrom.y) > 10) this.cancelPress();
  };
  private readonly cancelPress = () => { clearTimeout(this.pressTimer); this.pressTimer = undefined; this.pressFrom = null; };
  /** On a syllable a long press is the lyrics', not the system's menu. */
  private readonly onContextMenu = (event: Event) => { if (PiecePage.syllableAt(event)) event.preventDefault(); };

  private async openLyrics(noteKey: string, lineId: string) {
    const doc = this.doc?.mnxJson;
    if (!doc) return;
    const [{ lyricPlaceOfSyllable }] = await Promise.all([
      import('../../../src/edit/lyricText.ts'), import('../../../src/elements/LyricTextEditor.ts')
    ]);
    const { key, visit } = this.viewer.locate(noteKey);
    const at = lyricPlaceOfSyllable(doc, key, lineId, visit);
    if (!at || this.doc?.mnxJson !== doc) return;
    this.lyricsOpen = true;
    this.lyricsAt = at;
    // Paused, the playhead goes to the word, so the score and the panel point at one place.
    if (!this.binding?.cursor.playing) this.seekTo(at.place);
    this.unfollow ??= this.binding?.cursor.subscribe(this.followLyrics) ?? null;
  }
  /** The header asked for another part or voice: the panel again, there, at the playhead. */
  private async retargetLyrics({ partIndex, voiceIndex }: LyricTargetDetail) {
    const doc = this.doc?.mnxJson, head = this.binding?.cursor.playhead;
    if (!doc || !this.lyricsAt) return;
    const { lyricVoiceOf, lyricVoices } = await import('../../../src/edit/lyricText.ts');
    if (this.doc?.mnxJson !== doc || !this.lyricsAt) return;
    this.lyricsAt = {
      partIndex,
      voiceIndex: voiceIndex ?? lyricVoiceOf(doc, partIndex) ?? lyricVoices(doc, partIndex)[0] ?? 0,
      place: head ? { ordinal: head.ordinal, onset: onsetOf(head.offset) } : this.lyricsAt.place
    };
  }
  private seekTo(place: LyricPlace) {
    this.binding?.cursor.seek({ ordinal: place.ordinal, offset: rational(BigInt(place.onset[0]), BigInt(place.onset[1])) });
  }
  /** The panel follows the playhead, as the score's lyric lamp does. */
  private readonly followLyrics = () => {
    const panel = this.renderRoot.querySelector('mnx-lyric-text-editor');
    const head = this.binding?.cursor.playhead;
    if (!panel || !head) return;
    panel.showPlace({ ordinal: head.ordinal, onset: onsetOf(head.offset) }, false);
  };

  // ── what the footer's button does next ─────────────────────────────────

  /** Load a take to be, the synth, a recording or a take. Nothing starts. */
  private async loadSlot(id: string, take?: Take) {
    const turn = ++this.loadTurn, doc = this.doc?.mnxJson, { player } = this;
    if (!player || !doc) return;
    player.pause();
    if (take) {
      const source = await takeSource(this.client, take, doc, this.cents);
      if (turn !== this.loadTurn) return;
      // The one before stays until this one is what the player has.
      this.takeSources = [...this.takeSources.filter(t => t.id !== id), source];
      await this.updateComplete; await player.updateComplete;
      if (turn !== this.loadTurn) return;
      this.takeSynth = false;
      this.loaded = id;
      await player.selectSource(id);
      if (turn !== this.loadTurn) return;
      // Play can be pressed while it loads, and is not taken back by going to the beginning.
      const wanted = player.playback?.wantsPlayback;
      player.toStart();
      if (wanted) void player.play();
      this.takeSources = [source];
      return;
    }
    this.loaded = id;
    await player.selectSource(id === NEW_TAKE ? SYNTH : id);
    if (turn === this.loadTurn && this.takeSources.length) this.takeSources = [];
  }
  /** The bars have changed: the take loaded goes with them where it still does. */
  private async rereadTake() {
    const held = this.takeSources.find(t => t.id === this.loaded), take = held && { id: held.id, ...(held.media instanceof Blob ? { file: held.media } : {}) }, turn = this.loadTurn;
    if (!held || !take || !this.doc) return;
    const again = { ...await takeSource(this.client, { ...take, played_at: '', duration_s: 0, expires_at: null }, this.doc.mnxJson, this.cents), name: held.name };
    if (turn === this.loadTurn && JSON.stringify(again.syncpoints) !== JSON.stringify(held.syncpoints)) this.takeSources = [again];
  }
  /** The player has another source, whoever chose it. */
  private onSource(id: string) {
    if (this.takeSources.some(t => t.id === id)) { this.loaded = id; return; }
    if (id === SYNTH) { if (this.loaded === NEW_TAKE) return; this.loaded = SYNTH; this.listening = null; }
    else this.loaded = this.listening = this.chosenRecordingId = id;
    this.schedulePrefs();
  }
  /** The tuning of the original played along with. */
  private get cents() { return (this.recordings.find(r => r.id === this.chosenRecordingId) ?? this.recordings[0])?.tuningCents ?? 0; }
  private heldRecordings: { from: readonly unknown[]; all: readonly RecordingSource[] } | null = null;
  /** What the player can have: a new list only when there is something new in it. */
  private get playerRecordings(): readonly RecordingSource[] {
    const from = [this.recordings, this.takeSources] as const, held = this.heldRecordings;
    if (held && held.from.every((x, i) => x === from[i])) return held.all;
    const all = [...this.recordings, ...this.takeSources];
    this.heldRecordings = { from, all };
    return all;
  }
  /** What sounds: the synth when it is what is loaded, or when it is to play along. */
  private get sounding(): MixLayers {
    const take = this.takeSources.some(t => t.id === this.loaded);
    return { ...this.layers, synth: take ? this.takeSynth : !this.selectedRecordingId || this.layers.synth };
  }
  private setLayers(layers: MixLayers) {
    const { synth } = this.layers;
    if (this.takeSources.some(t => t.id === this.loaded)) this.takeSynth = layers.synth;
    this.layers = this.selectedRecordingId ? layers : { ...layers, synth };
    this.schedulePrefs();
  }
  private deleteTake(id: string) {
    // The one that has just stopped can be had back.
    if (this.follow?.over?.performance?.id === id) this.follow.deleteTake();
    else void this.onDeleted(id);
  }
  /** The name beside the button, and what it is. */
  private loadedSlot() {
    const take = [...this.takeSources].reverse().find(t => t.id === this.loaded), original = this.recordings.find(r => r.id === this.loaded), { tick } = this.followSettings;
    const { synth, click } = this.sounding, along = [(take || original) && synth ? 'synth' : '', click ? 'click' : ''].filter(Boolean).join(' and ');
    const record = this.loaded === NEW_TAKE;
    return {
      name: this.finishing ? 'Your take' : record ? 'New take' : take?.name ?? original?.name ?? 'Synth',
      detail: this.finishing ? 'Finishing…' : record ? (tick ? 'Records you, tick on' : 'Records you') : along ? `with ${along}` : take ? 'You' : original ? (original.kind === 'youtube' ? 'YouTube' : 'Recording') : 'From the tab',
      record, open: this.playOpen, busy: this.finishing && record,
    };
  }
  /** The editor on one recording, read fresh so its revision is current. */
  private async editRecording(id: string) {
    const generation = this.generation;
    this.player?.pause();
    await this.refreshSnapshot();
    if (generation !== this.generation) return;
    this.addingRecording = false;
    this.editingRecordingId = id;
    this.openPanel('recording');
  }
  private addRecording() {
    this.player?.pause();
    this.addingRecording = true;
    this.editingRecordingId = null;
    this.openPanel('recording');
    void this.refreshSnapshot();
  }

  // ── the owner's own setup for this piece ────────────────────────────────
  // Which source they last played, where they left the video divider and how
  // they left the Instruments sheet, kept per owner and piece in the library
  // beside `opened_at` (docs/studio-storage.md) so it holds across devices and
  // survives a cleared browser.
  // localStorage stays the cache underneath: it paints the sheet before the
  // snapshot lands, and it is the whole story for a shell with no library.

  /** What the library kept, applied once the document's parts are known. */
  private async applyPrefs(snapshot: LibrarySnapshot | null, partCount: number, generation: number) {
    const stored = normalizePiecePrefs(snapshot?.prefs);
    this.savedPrefs = canonicalJson(stored);
    this.videoDividerPercent = stored.videoDividerPercent ?? null;
    this.lyricsChoice = stored.lyrics ?? null;
    this.prefsRead = true;
    this.restoreLyrics();
    const playing = stored.source && this.recordings.some(r => r.id === stored.source) ? stored.source : undefined;
    // Where the synth was what played, `synth` said so, and not that it plays along.
    this.layers = { ...(stored.layers ?? DEFAULT_LAYERS), synth: !!playing && !!stored.layers?.synth };
    this.listening = playing ?? null;
    this.chosenRecordingId = [stored.chosen, playing].find(id => id && this.recordings.some(r => r.id === id)) ?? null;
    if (stored.parts && stored.parts.count === partCount) {
      this.hiddenParts = stored.parts.hidden;
      this.partMix = stored.parts.mix;
      writeParts(this.pieceId, { hidden: stored.parts.hidden, mix: stored.parts.mix });
    } else if (!stored.parts && (this.hiddenParts.length || Object.keys(this.partMix).length)) {
      // Nothing stored yet and this browser remembers a mix: seed the library
      // from it, so the setup made before preferences moved up is not lost.
      this.schedulePrefs();
    }
    await this.cueStoredSource(stored.source, generation);
  }
  /** The source they last played, CUED and left paused — opening a piece never
   *  starts anything. A recording since deleted is ignored, and the player's own
   *  reconciliation leaves the synth selected. */
  private async cueStoredSource(id: string | undefined, generation: number) {
    if (!id || id === 'synth' || !this.recordings.some(r => r.id === id)) return;
    await this.updateComplete;
    await this.player?.updateComplete;
    if (generation !== this.generation || this.loadTurn !== this.openingTurn) return;
    await this.player?.selectSource(id);
    // Selecting carries the intent to play — that is what makes switching source
    // mid-piece continue — so opening a piece pauses after the handoff. A piece
    // that opens playing is never what was asked for.
    this.player?.pause();
  }
  private currentPrefs(): PiecePreferences {
    const touched = this.hiddenParts.length > 0 || Object.keys(this.partMix).length > 0;
    return {
      ...(this.listening ? { source: this.listening } : {}),
      ...(this.chosenRecordingId && this.chosenRecordingId !== this.listening ? { chosen: this.chosenRecordingId } : {}),
      layers: this.layers,
      ...(this.videoDividerPercent !== null ? { videoDividerPercent: this.videoDividerPercent } : {}),
      ...(this.lyricsChoice !== null ? { lyrics: this.lyricsChoice } : {}),
      // The rendition the mix was left against — provenance for `count`, and
      // meaningless without it.
      ...(touched && this.snapshot?.piece.canonical_rendition_id ? { rendition: this.snapshot.piece.canonical_rendition_id } : {}),
      ...(touched ? { parts: { hidden: [...this.hiddenParts], mix: this.partMix, count: this.doc?.mnxJson.parts.length ?? 0 } } : {}),
    };
  }
  private schedulePrefs() {
    if (!this.snapshot) return;
    this.pendingPrefs = { piece: this.pieceId, prefs: this.currentPrefs() };
    clearTimeout(this.prefsTimer);
    this.prefsTimer = setTimeout(() => void this.flushPrefs(), 700);
  }
  private async flushPrefs() {
    clearTimeout(this.prefsTimer);
    const pending = this.pendingPrefs;
    this.pendingPrefs = null;
    if (!pending) return;
    const text = canonicalJson(pending.prefs);
    if (text === this.savedPrefs) return;
    this.savedPrefs = text;
    // A convenience, never a gate: a failed write is retried by the next change
    // and is never shown — the piece and its edits are unaffected either way.
    const write = this.prefsWrite.then(() => this.client.savePrefs(pending.piece, pending.prefs));
    this.prefsWrite = write.catch(() => {});
    try { await write; }
    catch { if (this.pieceId === pending.piece) this.savedPrefs = ''; }
  }

  // ── the Instruments sheet ───────────────────────────────────────────────

  private setParts(hidden: readonly number[], mix: PartMix) {
    this.hiddenParts = hidden;
    this.partMix = mix;
    writeParts(this.pieceId, { hidden, mix });
    this.schedulePrefs();
  }
  /** How each part is routed now, and the designs to offer. */
  private hostRouting(doc: MnxDocument) {
    const performance = this.player?.performance;
    if (!performance) return null;
    if (!this.designsRequested) {
      this.designsRequested = true;
      void loadFactoryDesigns().then(designs => { this.factoryDesigns = designs; });
    }
    return hostSetup(performance, doc.mnxJson, this.partMix);
  }
  private instrumentParts(doc: MnxDocument): MixPart[] {
    const performance = this.player?.performance ?? null;
    return doc.mnxJson.parts.map((part, index) => {
      const lab = part._x?.mnxLab;
      const kit = 'kit' in part || (performance ? isKitPart(performance, index) : false);
      const strings = lab?.strings?.length;
      const detail = kit
        ? 'Percussion'
        : [strings ? `${strings} strings` : '', lab?.capo ? `Capo ${lab.capo}` : '', (part.staves ?? 1) > 1 ? `${part.staves} staves` : '']
            .filter(Boolean)
            .join(' · ');
      return { index, name: part.name || `Part ${index + 1}`, detail, kit };
    });
  }

  render() {
    // Edited here, the heading reads the document; the library's tags catch up at the next save.
    // An older version on screen is read the same way: its own document, then what only the sidecar knows.
    const fromDocument = this.touched || !!this.viewing;
    const sidecar = (dimension: string) => this.snapshot?.tags.find(t => t.dimension === dimension && t.origin === 'derived' && (t.source_ref === 'sidecar' || (dimension === 'title' && t.source_ref === 'library-title')))?.shown ?? null;
    const title = this.doc ? (fromDocument ? documentTitle(this.doc.mnxJson) ?? sidecar('title') : this.tag('title')) ?? this.doc.name : '';
    this.heading = title;
    const artist = this.doc ? (fromDocument ? documentArtist(this.doc.mnxJson) ?? sidecar('artist') : this.tag('artist') ?? documentArtist(this.doc.mnxJson)) ?? '' : '';
    const chip = this.save ? saveChip(this.save, this.now) : null;
    const routing = this.playOpen && this.doc ? this.hostRouting(this.doc) : null;
    const following = this.mode === 'follow' && !!this.doc;
    const activeRecording = this.snapshot?.recordings.find(r => r.id === this.selectedRecordingId);
    const playable = this.snapshot?.recordings.filter(r => this.recordings.some(s => s.id === r.id)) ?? [];
    return html`
      <mnx-score-frame
        .heading=${title}
        .subheading=${artist}
        .view=${this.resolvedView}
        .views=${this.offeredViews}
        .display=${this.display}
        .unrolled=${this.unrolled}
        .theme=${this.theme}
        .staffSp=${this.staffSp}
        .densityH=${this.densityH}
        .spacingMode=${this.spacingMode}
        .effectiveStaffSp=${this.effectiveStaffSp}
        .densitySteps=${this.densitySteps}
        .pads=${!!this.doc}
        .covered=${following}
        .coverRows=${following ? playAlongRows(this.followSettings) : null}
        .extraRows=${this.doc ? followRows(this.followSettings) : []}
        @row-change=${(e: CustomEvent<PadRowChange>) => { if (e.detail.key === CALIBRATE) void this.follow?.calibrate(); else this.changeFollow(withPlayAlongRow(this.followSettings, e.detail)); }}
        .staffView=${false}
        .focused=${this.focused}
        .videoDividerPercent=${this.videoDividerPercent}
        .videoControls=${false}
        @focus-change=${this.onFocusChange}
        @video-divider-change=${this.onVideoDividerChange}
        @view-change=${this.onViewChange}
        @display-change=${this.onDisplayChange}
        @unrolled-change=${this.onUnrolledChange}
        @theme-change=${this.onThemeChange}
        @zoom-change=${this.onZoomChange}
        @spacing-mode-change=${this.onSpacingModeChange}
      >
        ${backLink('Library', libraryReturnHref(), returnToLibrary)}
        ${this.doc
          ? html`<button slot="title-action" class="edit-piece" type="button" aria-label="Edit piece"
              aria-expanded=${this.editOpen} @click=${() => this.openPanel(this.editOpen ? null : 'edit')}>${pencilGlyph}</button>
            <span slot="actions" class="mode" role="group" aria-label="The score as">
              ${([['edit', 'Page', this.playOnly ? 'The whole score' : 'The whole score, to read and edit'], ['follow', 'Scroll', 'A few bars at a time, moving under a cursor']] as const).map(([mode, word, title]) =>
                html`<button type="button" title=${title} aria-pressed=${this.mode === mode} @click=${(e: MouseEvent) => { this.setMode(mode); if (e.detail) (e.currentTarget as HTMLElement).blur(); }}>${word}</button>`)}
            </span>
            <span slot="actions" class="rule" aria-hidden="true"></span>
            ${this.save && !this.playOnly
              ? html`<button slot="actions" class="icon keys" type="button" aria-label="Keys" title="Keys" aria-pressed=${this.keysOpen} @click=${() => this.openPanel(this.keysOpen ? null : 'keys')}>
                  ${keysGlyph}
                </button>`
              : nothing}`
          : nothing}
        ${this.newerCommit || (this.doc && this.save)
          ? html`<span slot="chips">
              ${this.newerCommit
                ? html`<button type="button" class="update" title=${`Build ${this.newerCommit} is deployed; this is ${COMMIT}. Reload to use it.`}
                    @click=${() => void this.reloadForUpdate()}>Update</button>`
                : nothing}
              ${this.doc && this.save
                ? html`
                  <!-- Play only is the glyph alone, its words in the tooltip: on a
                       phone the title is what the head row has room for. -->
                  <button type="button" class=${`save ${chip!.tone}`} data-save=${this.save.status} aria-pressed=${this.saveOpen}
                    aria-label=${this.playOnly ? 'Play only on this device' : nothing} title=${this.playOnly ? 'Play only on this device' : nothing}
                    @click=${() => this.openPanel(this.saveOpen && !following ? null : 'save')}>
                    ${saveGlyph}${this.playOnly ? nothing : html`<span>${this.readOnly ? 'Open in another tab · read only' : chip!.text}</span>`}
                  </button>`
                : nothing}
            </span>`
          : nothing}
        ${this.loading ? html`<p class="notice" role="status">Loading…</p>` : nothing}
        ${!this.loading && !this.doc
          ? html`<div class="notice">
              <h1>Could not open this piece</h1>
              <p role="alert">${this.error}</p>
              <p><a href=${libraryReturnHref()} @click=${returnToLibrary}>Back to the library</a></p>
            </div>`
          : nothing}
        ${this.doc && this.error ? html`<p class="notice" role="alert">${this.error}</p>` : nothing}
        ${this.viewing ? html`<p class="viewing" role="status"><span>Looking at an older version: <b>${this.viewing.label}</b>. Nothing has changed.</span>
          <button type="button" ?disabled=${this.versionBusy} @click=${() => this.closeVersion()}>Back to current</button>
          <button type="button" ?disabled=${this.readOnly || this.versionBusy} @click=${() => void this.makeVersionCurrent(this.viewing!.id)}>Make this the current version</button></p>` : nothing}
        ${this.versionTitle && this.viewing?.id === this.versionTitle.id ? html`
          <form class="version-title viewing" @submit=${(e: SubmitEvent) => { e.preventDefault(); if (this.versionTitle) void this.makeVersionCurrent(this.versionTitle.id, this.versionTitle.title.trim()); }}>
            <label>Library title <input required .value=${this.versionTitle.title} ?disabled=${this.versionBusy}
              @input=${(e: Event) => { if (this.versionTitle) this.versionTitle = { ...this.versionTitle, title: (e.target as HTMLInputElement).value }; }}></label>
            <span>This version has no title. This names the library piece; the original score is unchanged. You can add a score title in Edit piece afterward.</span>
            ${!this.versionTitle.title.trim() ? html`<span role="alert">Enter a library title.</span>` : nothing}
            <button type="submit" ?disabled=${this.versionBusy || !this.versionTitle.title.trim()}>Make current</button>
            <button type="button" ?disabled=${this.versionBusy} @click=${() => { this.versionTitle = null; }}>Cancel</button>
          </form>` : nothing}
        ${this.notice ? html`<p class=${this.notice.tone === 'warning' ? 'toast warning' : 'toast'} role="status">${this.notice.message}</p>` : nothing}
        ${following ? html`<mnx-play-along slot="cover" .session=${this.follow}></mnx-play-along>` : nothing}
        ${this.doc && this.follow ? html`<mnx-follow-panel slot="playing" .hostPlays=${true} .session=${this.follow}>${this.result ? html`<mnx-studio-take-result slot="result" @practise=${(e: CustomEvent<Practice>) => void this.practise(e.detail)} .scored=${this.result.scored} .bars=${this.result.bars} .working=${this.result.working} .done=${this.result.done}></mnx-studio-take-result>` : nothing}</mnx-follow-panel>` : nothing}
        <div class="editor-overlay"></div>
        <mnx-document-viewer
          ?hidden=${!this.doc}
          .view=${this.view}
          .unrolled=${this.unrolled}
          .lyrics=${this.display.lyrics}
          .timeSignatures=${this.display.timeSignatures}
          .clefs=${this.display.clefs}
          .scoreTitle=${this.display.title}
          .barNumbers=${this.display.barNumbers}
          .instrumentNames=${this.display.instrumentNames}
          .beams=${this.display.beams}
          .zoom=${this.staffSp}
          .densityH=${this.densityH}
          .spacingMode=${this.spacingMode}
          .hiddenParts=${this.hiddenParts}
          @render-scale=${(e: CustomEvent<RenderScale>) => (this.effectiveStaffSp = e.detail.staffSp)}
        ></mnx-document-viewer>
        <mnx-player slot="player" .loaded=${this.doc ? this.loadedSlot() : null} @record=${() => this.record()} .recordings=${this.playerRecordings} .syncWarningsInPanel=${true}
          .layers=${this.sounding} .recordingChoice=${this.chosenRecordingId}
          @loaded-toggle=${() => this.openPanel(this.playOpen ? null : 'play')} @loaded-start=${(e: CustomEvent<LoadedStart>) => { if (this.playOpen || this.recordingsOpen) { this.closePanel(); if (this.player?.playback?.kind === 'youtube') e.detail.waitUntil(this.panelGone()); } }}
          @volume-changed=${(e: CustomEvent<{ volume: number }>) => (this.masterVolume = e.detail.volume)}
          .partMix=${this.partMix} .sampleRate=${soundRate(this.sound)} .auditionNotes=${this.auditionNotes} .sourceControl=${false}
          .syncToggleShown=${false} .syncEditable=${!!this.snapshot && !!activeRecording && !following && !this.playingAlong} @sync-edit=${this.onSyncEdit} @sync-refresh=${this.onSyncEdit}
          @playback-position=${(e: CustomEvent<{ sourceId?: string; kind?: string; syncWarning?: string }>) => {
            const { sourceId, kind, syncWarning } = e.detail;
            if (kind !== this.playbackKind) this.playbackKind = kind;
            if (this.recordingWarning?.id === sourceId && this.recordingWarning?.message === syncWarning) return;
            this.recordingWarning = sourceId && syncWarning ? { id: sourceId, message: syncWarning } : null;
          }}
          @source-selected=${(e: CustomEvent<{ id: string }>) => this.onSource(e.detail.id)}>
        </mnx-player>
        ${this.recordingsOpen && this.snapshot && this.doc ? keyed(this.addingRecording ? 'new' : this.editingRecordingId, html`<mnx-studio-recordings slot="panel" .syncWarning=${!this.addingRecording && this.recordingWarning?.id === this.editingRecordingId ? this.recordingWarning.message : ''} .recordingId=${this.addingRecording ? null : this.editingRecordingId} .client=${this.client} .snapshot=${this.snapshot} .document=${this.doc}
          @recordings-changed=${async (e: CustomEvent<LibrarySnapshot>) => { this.player?.pause(); if (this.snapshot?.piece.canonical_rendition_id !== e.detail.piece.canonical_rendition_id) { await this.load(); return; } this.snapshot = { ...e.detail, tags: this.snapshot?.tags ?? [] }; this.setRecordings(e.detail); }}
          @recording-saved=${async (e: CustomEvent<{ id: string }>) => { if (!this.snapshot?.recordings.some(r => r.id === e.detail.id)) return; this.addingRecording = false; this.editingRecordingId = e.detail.id; await this.updateComplete; await this.player?.updateComplete; await this.loadSlot(e.detail.id); }}
          @recording-deleted=${() => {
            // Back to the list. Where the one deleted was loaded, the player has gone back to the synth by itself.
            this.addingRecording = false; this.editingRecordingId = null; this.openPanel('play');
            if (!this.recordings.some(r => r.id === this.chosenRecordingId)) this.chosenRecordingId = null;
          }}
          @back=${() => this.openPanel('play')}
          @close=${() => (this.recordingsOpen = false)}></mnx-studio-recordings>`) : nothing}
        ${this.editOpen && this.doc
          ? html`<mnx-studio-edit-piece slot="side"
              .client=${this.client}
              .snapshot=${this.snapshot}
              .work=${this.doc.mnxJson._x?.mnxLab?.work}
              .readOnly=${this.readOnly || !!this.viewing || this.playingAlong}
              .readOnlyReason=${this.playingAlong ? 'The score is locked while you record. Stop recording to edit it.' : this.viewing ? 'This is an older version. Go back to the current one to edit, or make this one current.' : this.playOnly ? 'This device plays. Open the piece on a computer with a keyboard to edit it.' : ''}
              .canDelete=${!!this.snapshot && !!this.session && !this.viewing}
              .canUndo=${!!this.editor?.canUndo}
              .canRedo=${!!this.editor?.canRedo}
              @work-change=${(e: CustomEvent<WorkChange>) => this.applyIntent({ type: 'setWork', work: e.detail })}
              @tags-changed=${(e: CustomEvent<EditPieceSnapshot>) => { if (this.snapshot) this.snapshot = { ...this.snapshot, ...e.detail, piece: { ...this.snapshot.piece, ...e.detail.piece } }; void this.refreshSnapshot(); }}
              @aliases-changed=${() => this.refreshSnapshot()}
              @undo=${() => this.undoEdit()}
              @redo=${() => this.redoEdit()}
              @piece-delete=${() => void this.deletePiece()}
              @close=${() => (this.editOpen = false)}></mnx-studio-edit-piece>`
          : nothing}
        ${this.editor && !this.editorLyrics && activeRecording?.kind === 'youtube' && this.doc && hasLyrics(this.doc.mnxJson)
          ? html`<button slot="lyrics" class="lyrics-bar" type="button" title="Show lyrics (Shift+L)" @click=${() => this.showLyrics()}>
              <span>Lyrics</span><kbd>⇧L</kbd>
            </button>`
          : nothing}
        ${this.lyricsOpen && this.lyricsAt && this.doc
          ? keyed(`${this.lyricsAt.partIndex}.${this.lyricsAt.voiceIndex}`, html`<mnx-lyric-text-editor slot="lyrics"
              .doc=${this.doc.mnxJson}
              .partIndex=${this.lyricsAt.partIndex}
              .voiceIndex=${this.lyricsAt.voiceIndex}
              .partLabel=${this.doc.mnxJson.parts[this.lyricsAt.partIndex]?.name ?? ''}
              .focusPlace=${this.lyricsAt.place}
              .readOnly=${true}
              @lyric-editor-caret=${(e: CustomEvent<LyricPlace>) => { if (!this.binding?.cursor.playing) this.seekTo(e.detail); }}
              @lyric-editor-target=${(e: CustomEvent<LyricTargetDetail>) => void this.retargetLyrics(e.detail)}
              @lyric-editor-close=${() => (this.lyricsOpen = false)}></mnx-lyric-text-editor>`)
          : nothing}
        ${this.keysOpen && this.editor
          ? html`<mnx-studio-keys slot="side"
              .groups=${this.editor.keys()}
              .level=${RUNG_NAMES[this.editor.session.selectionLevel] ?? ''}
              .readOnly=${this.readOnly || !!this.viewing}
              @close=${() => (this.keysOpen = false)}></mnx-studio-keys>`
          : nothing}
        ${this.saveOpen && this.save
          ? html`<mnx-studio-save slot="side"
              .save=${this.save}
              .losses=${this.losses}
              .document=${this.doc?.mnxJson ?? null}
              .conversionNotes=${this.conversionNotes}
              .now=${this.now}
              .readOnly=${this.readOnly}
              .versions=${this.versions()}
              .viewingId=${this.viewing?.id ?? null}
              @version-view=${(e: CustomEvent<{ id: string }>) => void this.viewVersion(e.detail.id)}
              @version-close=${() => this.closeVersion()}
              @version-restore=${(e: CustomEvent<{ id: string }>) => void this.makeVersionCurrent(e.detail.id)}
              @save-now=${() => void this.session?.checkpoint()}
              @save-version=${(e: CustomEvent<{ name: string }>) => void this.session?.checkpoint(e.detail.name)}
              @save-copy=${() => void this.saveMineAsCopy()}
              @discard-mine=${() => void this.discardMine()}
              @close=${() => (this.saveOpen = false)}></mnx-studio-save>`
          : nothing}
        ${this.playOpen && this.doc
          ? html`<mnx-studio-play-panel slot="panel"
              .client=${this.snapshot ? this.client : null}
              .pieceId=${this.pieceId}
              .recordings=${playable}
              .document=${this.doc}
              .loaded=${this.loaded}
              .layers=${this.sounding}
              .tick=${this.followSettings.tick}
              .syncWarning=${this.recordingWarning && this.recordingWarning.id === this.selectedRecordingId ? this.recordingWarning.message : ''}
              .scoreShape=${this.scoreShape}
              .fresh=${this.fresh} .latest=${this.performed} .undoable=${this.follow?.over?.performance?.id ?? null}
              .originals=${this.originals}
              .parts=${this.instrumentParts(this.doc)}
              .routing=${routing?.parts ?? []}
              .routingNotes=${routing?.diagnostics ?? []}
              .designs=${this.factoryDesigns}
              .hiddenParts=${this.hiddenParts}
              .mix=${this.partMix}
              .master=${this.masterVolume}
              .sound=${this.sound}
              .auditionNotes=${this.auditionNotes}
              @load=${async (e: CustomEvent<{ id: string; take?: Take }>) => {
                // Chosen, and put away. A video is loaded where it can be seen.
                const { id, take } = e.detail, { generation } = this;
                this.closePanel();
                if (id === this.loaded) return;
                if (this.recordings.some(r => r.id === id && r.kind === 'youtube')) { await this.panelGone(); if (generation !== this.generation) return; }
                void this.loadSlot(id, take);
              }}
              @practise=${(e: CustomEvent<Practice>) => void this.practise(e.detail)}
              @take-delete=${(e: CustomEvent<{ id: string }>) => this.deleteTake(e.detail.id)}
              @recording-edit=${(e: CustomEvent<{ id: string }>) => void this.editRecording(e.detail.id)}
              @recording-add=${() => this.addRecording()}
              @tick-change=${(e: CustomEvent<boolean>) => this.changeFollow({ ...this.followSettings, tick: e.detail })}
              @layers-change=${(e: CustomEvent<MixLayers>) => this.setLayers(e.detail)}
              @hidden-change=${(e: CustomEvent<number[]>) => this.setParts(e.detail, this.partMix)}
              @mix-change=${(e: CustomEvent<PartMix>) => this.setParts(this.hiddenParts, e.detail)}
              @master-change=${(e: CustomEvent<number>) => this.player?.setMasterVolume(e.detail)}
              @sound-change=${(e: CustomEvent<'full' | 'light'>) => { this.sound = e.detail; write(SOUND_KEY, this.sound === 'light' ? 'light' : null); }}
              @audition-change=${(e: CustomEvent<boolean>) => { this.auditionNotes = e.detail; write(AUDITION_KEY, e.detail ? null : 'off'); }}
              @close=${() => (this.playOpen = false)}></mnx-studio-play-panel>`
          : nothing}
      </mnx-score-frame>
    `;
  }
}
