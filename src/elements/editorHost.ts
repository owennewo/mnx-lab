/**
 * The editor's mount, promoted: bind an `EditorSession` to a
 * `<mnx-document-viewer>` from plain DOM, the way `playbackHost.ts` binds the
 * player (roadmap: core-editor-element-promotion, slice 1 — keyboard only).
 *
 * The editing LOGIC never moved and does not move now: intents, the keymap, the
 * cursor and the session are `src/edit/`, pure and DOM-free. What lived in the
 * workbench's scenario page was the wiring — who hears the keys, who holds the
 * half-typed fret, who turns a session into what the viewer draws — and that is
 * what this is. The keyboard's core came first (slice 1):
 *
 *   navigation · the selection ladder · fret and pitch entry · durations ·
 *   ties · delete · undo / redo · Escape and Enter's pending pair
 *
 * and then the surfaces that hang off it (slices 2–3), mounted when the host
 * gives the binding somewhere to put them (`overlay`): **Enter** opens the rung
 * inspector over the selection — which is where every setup verb now lives; the
 * Shift+letter popovers retired into it — **Shift+L** the lyric text editor,
 * and copy / cut / paste work when the host supplies a clipboard store. Without
 * an `overlay` those keys stay unbound rather than half-working. The command
 * palette is the workbench's own and is not mounted here.
 *
 * Both shells sit on this — it is the one editor surface. What a HOST keeps is
 * what is genuinely its own, and the options are where it plugs in: which
 * session is in force (`session`; a host that replaces its session disposes and
 * rebinds), the neighbouring document at the top rung (`onEscalate`), inspector
 * words that address the host's state rather than the document (`inspector`),
 * and whether keys typed with nothing focused are the editor's (`claimUnfocused`).
 *
 * **Scope is structural.** The listener is on `scope`, the host's own element,
 * not on `window`: a key reaches the editor because focus is inside it, which
 * is the containment a window listener could only test for (`keyScope.ts`).
 * Two editors on a page do not fight, and an embed that never
 * binds one pays nothing — nothing in the viewer or the player imports this
 * module, so it is its own chunk behind a dynamic `import()`.
 *
 * The host owns the document's fate. The binding edits in memory and reports:
 * `onChange(document)` whenever the document is a different one (an edit, an
 * undo, a redo), by reference — the same objects `EditHistory` hands back, so
 * a host can tell "back to what I saved" without comparing scores.
 */
import { EditorSession } from '../edit/session.ts';
import type { PointerPlacement } from './pointerHitTest.ts';
import type { EditorIntent } from '../edit/intents.ts';
import {
  EDIT_LAYER, NAVIGATION_LAYER, TAB_DIGIT_LAYER, resolveKeyAction, resolveShellAction, strokeOf, type KeymapLayer
} from '../edit/keymap.ts';
import { KEY_DOCS, KEY_GROUP_LABELS, type CheatGroup } from '../edit/keymapDocs.ts';
import { TabDigitResolver } from '../edit/tabDigitResolver.ts';
import { lyricPlanOps, lyricVoiceOf, lyricVoices } from '../edit/lyricText.ts';
import { applyOp } from '../edit/ops.ts';
import type { SelectionClipboardStore } from '../edit/selectionClipboard.ts';
import { copySelectionToStore, cutSelectionToStore, pasteSelectionFromStore } from '../edit/selectionClipboardActions.ts';
import { copySelectionNotice, cutSelectionNotice, deleteSelectionNotice, pasteSelectionNotice, type ClipboardNotice, type RefusalContext, type RefusalReason } from '../edit/clipboardFeedback.ts';
import { neighbourSystemMeasure } from '../engine/layout/spacing.ts';
import type { MnxStructure } from '../model/mnx.ts';
import type { DocumentViewer } from './DocumentViewer.ts';
import { focusUnclaimed, focusWithin, isTextEntry, realTarget } from './keyScope.ts';
import { selectionContextFor } from './editorSelection.ts';
import { buildInspectorView, type InspectorView } from './inspectorRows.ts';
import { INSPECTOR_REFUSAL, fireFromInspector, inspectorLineIntent, mirrorOverlayAt } from './inspectorMount.ts';
import type { OverlayAnchor } from './overlayPlacement.ts';
import type { RungInspector } from './RungInspector.ts';
import type { LyricCommitDetail, LyricPlace, LyricTargetDetail, LyricTextEditor } from './LyricTextEditor.ts';
import './RungInspector.ts';
import './LyricTextEditor.ts';
import './EditorSurfaces.ts';
import type { SelectionContext } from './mnxContext.ts';
import type { CursorPlayback, PerformedPosition } from './cursorPlayback.ts';
import { CURSOR_LABEL_MS, type CursorLabel } from './CursorLabel.ts';
import './CursorLabel.ts';
import type { PassNotice, PerformedPlace } from '../edit/session.ts';
import { entryStart } from '../edit/performedCursor.ts';
import { slotAt } from '../edit/cursor.ts';
import { findNoteAddress } from '../model/noteWalk.ts';
import { PILL_OF, lyricVisit, type ElementPress } from '../engine/render/clickTargets.ts';
import { barSeekTarget } from '../model/playback.ts';
import { hasRepeatStructure } from '../model/passes.ts';
import { rational, type Rational } from '../model/time.ts';

/** How long a paused cursor rests before the player follows it: held keys make one seek, not one per repeat. */
const SEEK_SETTLE_MS = 150;
/** How long ←/→ while playing wait for another press before the counted bars become one seek. */
const BAR_SEEK_MS = 300;
/** After this cursor seeks, how long a playhead report may still be the old place rather than someone else's seek. */
const OWN_SEEK_GRACE_MS = 800;

const placeKey = (place: PerformedPlace | null) => place ? `${place.ordinal}:${place.onset.num}/${place.onset.den}` : '';
const headKey = (head: PerformedPosition | null) => head ? `${head.ordinal}:${head.offset.num}/${head.offset.den}` : '';
const toPosition = (place: PerformedPlace): PerformedPosition =>
  ({ ordinal: place.ordinal, offset: rational(BigInt(place.onset.num), BigInt(place.onset.den)) });
/** A playhead offset as a grid onset — floored to 1/3840 of a whole note, which is only ever compared with stops. */
const onsetOf = (offset: Rational) => ({ num: Number((offset.num * 3840n) / offset.den), den: 3840 });
const noticeText = (notice: PassNotice) => notice.kind === 'pass' ? `Pass ${notice.pass}` : 'Not played';
/** Moves that land the cursor ON a note — a press and the arrows — and so sound it when
 *  the player can (roadmap: core-note-audition). Rung, range and projection changes do not. */
const AUDITION_MOVES = new Set<EditorIntent['type']>([
  'goToPointer', 'nextPosition', 'prevPosition', 'nextMeasure', 'prevMeasure', 'lineDown', 'lineUp',
  'jumpNext', 'jumpPrev', 'jumpUp', 'jumpDown', 'goToMeasure', 'goToEdge', 'cycleSlot',
]);
const HORIZONTAL_STEPS: Partial<Record<EditorIntent['type'], 1 | -1>> = { nextPosition: 1, prevPosition: -1, jumpNext: 1, jumpPrev: -1 };

export interface EditorBindingOptions {
  /** Stamped into the session's traces; '' when the document is not a corpus scenario. */
  documentId?: string;
  /** The document is a different one: an edit, an undo or a redo. The host shows and saves it. */
  onChange(document: MnxStructure): void;
  /** Look, do not touch: navigation still works, nothing mutates. Asked per key, so a host can change its mind. */
  readOnly?(): boolean;
  /** The cursor or the history moved: a host showing either (a key list, an undo button) redraws. */
  onState?(): void;
  /**
   * Somewhere to put the editor's surfaces: a positioned box over the score
   * pane. Given one, Enter opens the rung inspector at the selection and
   * Shift+L the lyric text editor. The box must be the offset parent the
   * viewer's rects can be measured against — the host's score pane.
   */
  overlay?: HTMLElement;
  /** A score frame whose side slot hosts the lyric panel in flow. */
  lyricPanel?: HTMLElement;
  /** Which of `lyricPanel`'s slots the panel takes: `side` (beside the score, with the host's other
   *  side panels) unless the host names another — studio's is `lyrics`, the frame's left column. */
  lyricSlot?: string;
  /** Let the shell put away other side panels before lyrics opens. */
  onOpenLyrics?: () => void;
  /**
   * The person opened the lyric panel or put it away — Shift+L, its close button or Escape, a
   * syllable double-pressed — for a host that remembers the choice. The panel coming or going
   * for any other reason (the host's own `openLyrics`, an older version on screen, a lock) is
   * not their choice and is not reported.
   */
  onLyricsChoice?(open: boolean): void;
  /** What the inspector's top crumb calls the document. Asked when it opens. */
  title?(): string;
  /** A document to DRAW without it becoming the document — the lyric editor's live preview; null puts the real one back. */
  onPreview?(document: MnxStructure | null): void;
  /**
   * Where the lyric panel keeps text it could not commit (it does not parse, or
   * the edit was refused), per part and voice, so a reload or a closed panel does not
   * lose it. Without one, such text lives as long as the panel does.
   */
  lyricDrafts?: {
    read(partIndex: number, voiceIndex: number): string | null;
    write(partIndex: number, voiceIndex: number, text: string | null): void;
  };
  /** Where cut and copied selections go. Without one the clipboard keys are unbound. */
  clipboard?: SelectionClipboardStore;
  /** What a copy, cut or paste did, or the precise sentence for why it did not. */
  onNotice?(notice: ClipboardNotice): void;
  /** The viewer is showing some OTHER document (an older version, say): no cursor, no keys, until it is not. */
  suspended?(): boolean;
  /** Somebody is playing along (docs/play-along.md): the score they play from stays as it is, and keys and
   *  presses move them rather than the cursor, which is not drawn. The host refreshes when it changes. */
  playingAlong?(): boolean;
  /**
   * A session the host already built — a replay from `{}`, a rung carried in
   * from the neighbouring document. The binding adopts it instead of making
   * one, and `document` is not read. A binding holds ONE session for its whole
   * life: a host that replaces its session (revert, replay) disposes the
   * binding and binds the new one.
   */
  session?: EditorSession;
  /**
   * ↑/↓ at the document rung: the neighbouring DOCUMENT, which belongs to the
   * host's collection — the workbench walks its rail, studio would walk the
   * library. It leaves the document entirely, so it is a hook and not an
   * intent: there is nothing for a trace to replay. Unset, the keys do nothing.
   */
  onEscalate?(delta: 1 | -1): void;
  /**
   * An intent was declined, and WHY — so a host can say something useful
   * instead of leaving a keystroke to vanish.
   *
   *  - `read-only` — this piece cannot be edited here at all (another tab holds
   *    it). The mount used to swallow this one entirely: it returned before
   *    reaching the session, so the single most confusing refusal there is —
   *    a cursor sitting exactly where you put it, taking nothing you type —
   *    was the one nothing could report.
   *  - `suspended` — the host is showing some other document, so there is no
   *    session to edit.
   *  - `unavailable` — the session itself declined: a rung this document does
   *    not present, an edit this position cannot take.
   *
   * A host is expected to stay quiet about `unavailable` on NAVIGATION, which
   * is an edge rather than a refusal — walking off the end of the score should
   * not nag.
   */
  /** `context` says where it was pressed, so the host's sentence can say why (refusalNotice). */
  onRefused?(intent: EditorIntent, reason: RefusalReason, context?: RefusalContext): void;
  /**
   * This editor is the only thing on the page a keystroke could be meant for,
   * so keys typed while NOTHING is focused (the page on load, a click on dead
   * space) are its keys too. Precisely the leniency an embed must not have, so
   * it is opt-in: the binding then also listens on the window, for unclaimed
   * keys and for the causes of a focus change it could not otherwise see.
   */
  claimUnfocused?: boolean;
  /**
   * Words the HOST answers in the rung inspector, beside the editor's own —
   * the workbench's `iteration`, which addresses its pass model and not the
   * document. `extend` adds them to the view; `apply` is offered every typed
   * line first and returns undefined when the line is not the host's, null when
   * it took it, or the sentence that says why not.
   */
  inspector?: {
    extend?(view: InspectorView): InspectorView;
    apply?(word: string | null, text: string, key?: string): string | null | undefined;
  };
  /**
   * The player this cursor IS (roadmap/proposed/core-single-cursor.md). Paused,
   * every settled cursor move seeks it, so Play starts at the cursor — or, with
   * a range or a bar selected, at the selection's first event, which Play
   * collapses to. Playing, nothing is edited (*Pause to edit* beside the
   * playhead), ←/→ seek a whole bar at a time with quick presses counted into
   * one seek, and a pause parks the cursor on the note that was sounding. A
   * move that changes the pass says so beside the cursor. Without one the
   * cursor is the editor's alone, as it always was.
   */
  playback?: CursorPlayback;
}

export interface EditorBinding {
  readonly session: EditorSession;
  /** The document as it is now — the very object the history holds. */
  readonly document: MnxStructure;
  readonly canUndo: boolean;
  readonly canRedo: boolean;
  /** Escape put the cursor away; the next intent brings it back. A host drawing the ladder (a HUD, a chip) asks. */
  readonly cursorHidden: boolean;
  /** Will the next keystroke reach this editor? The one predicate behind both the key gate and the dimmed cursor. */
  readonly hasKeyboard: boolean;
  /** An intent from a surface the host owns (a sheet, a button): same funnel as a key. */
  handleIntent(intent: EditorIntent): boolean;
  /** The host drove the SESSION itself (a sweep, a walk through the op queue): end the fret window, show the cursor, report. */
  sessionMoved(): void;
  /** Enter's door, for a host surface that opens it by pointer. Needs an `overlay`. */
  openInspector(): void;
  /** Shift+L's door, for a host's palette. Needs an `overlay`. `focus: false` opens it without
   *  taking the keyboard — a host putting back a panel the person left open. */
  openLyrics(options?: { focus?: boolean }): void;
  /** The lyric panel is open. */
  readonly lyricsOpen: boolean;
  /** The rung inspector alone: a host surface taking the keyboard leaves the lyric panel where it is. */
  closeInspector(): void;
  /** A host overlay is taking the keyboard: two surfaces wanting the same keys is one too many. */
  closeSurfaces(): void;
  undo(): boolean;
  redo(): boolean;
  /** Redraw the cursor — after the host changed the view, or took the keyboard away and gave it back. */
  refresh(): void;
  /** What the keyboard can do RIGHT NOW, here: the keymap's meaning table, filtered to the rung, the pane, and the
   *  keys this mount actually binds — so the sheet never advertises a surface that is not mounted yet. */
  keys(): CheatGroup[];
  dispose(): void;
}

const NO_SELECTION: SelectionContext = { activePartId: null, activeMeasureIndex: null, activeVoiceIndex: null, activeEventIndex: null, selectedNoteIds: [] };

/** Navigation never mutates; everything else does. Used to hold a read-only binding to its word. */
const NAVIGATION = new Set<EditorIntent['type']>([
  'nextPosition', 'prevPosition', 'nextMeasure', 'prevMeasure', 'lineDown', 'lineUp', 'goToMeasure', 'goToEdge',
  'relaxSelection', 'tightenSelection', 'goToLevel', 'extendSelection', 'closeSelection', 'setProjection', 'cycleSlot',
  'setPart', 'setStaff', 'jumpNext', 'jumpPrev', 'jumpUp', 'jumpDown', 'goToPointer', 'goToPerformed'
]);

export function bindEditor(scope: HTMLElement, viewer: DocumentViewer, document: MnxStructure, options: EditorBindingOptions): EditorBinding {
  const document_ = scope.ownerDocument;
  const session = options.session ?? new EditorSession(document, options.documentId ?? '');
  let shown = session.doc;
  let cursorHidden = false;
  let pendingFret: number | null = null;
  let disposed = false;
  /** A footprint lit without moving the session: the lyric editor's caret. */
  let anchor: OverlayAnchor | null = null;
  let paneWidth = 0;
  let inspector: RungInspector | null = null;
  let inspectorError: string | null = null;
  let lyrics: LyricTextEditor | null = null;
  /** Where the cursor stood when the lyric panel last outlined its word. */
  let lyricsPlace = '';
  /**
   * The element a press selected (core-editor-click-targets.md), and where the
   * cursor stood when it did: the selection is the element's only while the
   * cursor stays there, so any move away lets it go without anyone clearing it.
   */
  let focused: { press: ElementPress; place: string } | null = null;
  /** The document this lyric visit's last commit produced: while it is still the document, the next commit replaces that step. */
  let lyricStep: MnxStructure | null = null;
  const surfaces = options.overlay ? options.overlay.appendChild(document_.createElement('mnx-editor-surfaces')) : null;
  // ── the cursor as the playhead (core-single-cursor.md) ──
  const playback = options.playback ?? null;
  let playing = playback?.playing ?? false;
  /** ←/→ while playing: the visit the counted presses have reached, until the seek fires. */
  let pendingBar: number | null = null;
  let barTimer: ReturnType<typeof setTimeout> | undefined;
  let seekTimer: ReturnType<typeof setTimeout> | undefined;
  /** Where the player was last put (or found, on a pause) — a settle that names the same place seeks nothing. */
  let lastSought = placeKey(session.playStart);
  let lastSeekAt = 0;
  /** The playhead as last reported: a paused playhead that MOVED, and not by this cursor, takes the cursor with it. */
  let lastHead = headKey(playback?.playhead ?? null);
  let label: CursorLabel | null = null;
  /** The note last sounded, as `key@ordinal`: an arrow that stays on it (a bar edge) does not sound it again. */
  let lastSounded: string | null = null;
  /** Sound the note the cursor stands on; a press always does, even on the same note. */
  const audition = (pressed: boolean) => {
    const slot = slotAt(session.positions, session.cursor, session.projection), ordinal = session.performedOrdinal;
    const key = slot && ordinal !== null ? `${slot.noteKey}@${ordinal}` : null;
    if (key === null || (!pressed && key === lastSounded)) { lastSounded = key; return; }
    lastSounded = key;
    playback?.audition?.({ noteKey: slot!.noteKey, ordinal: ordinal! });
  };
  /**
   * The performed bars the selection covers (roadmap/inprogress/studio-player-practice.md): from
   * where Play would start — the selection's first bar on the anchor's pass — to the first
   * playing of its last bar after that. A selection across a repeat sign therefore covers
   * what is played between them, in the order it is played. Null when there is none.
   */
  const selectionBars = (start: PerformedPlace | null): { first: number; last: number } | null => {
    if (!start) return null;
    const selection = session.selection, entries = session.passModel.entries;
    let last: number;
    if (selection.level === 'document') return entries.length ? { first: 0, last: entries.length - 1 } : null;
    if (selection.extent.kind === 'cursor') last = Math.max(selection.anchor.measureIndex, selection.extent.cursor.measureIndex);
    else {
      const members = session.resolvedSelection.members;
      last = Math.max(-1, ...members.map(m => ('measureIndex' in m ? m.measureIndex : -1)));
    }
    const end = entries.find(entry => entry.ordinal >= start.ordinal && entry.measureIndex === last);
    return end ? { first: start.ordinal, last: end.ordinal } : null;
  };
  /** Where the cursor stands, as one comparable value: an element stays selected while this holds. */
  const cursorPlace = () => JSON.stringify([session.cursor, session.selectionLevel, session.performedOrdinal]);
  /** The note under the cursor and what decides its sound — pitch, string, fret — or null. */
  const cursorNote = () => {
    const slot = slotAt(session.positions, session.cursor, session.projection);
    if (!slot) return null;
    const note = findNoteAddress(session.doc, slot.noteKey)?.note;
    return { key: slot.noteKey, sound: JSON.stringify([note?.pitch, note?._x?.mnxLab?.string, note?._x?.mnxLab?.fret]) };
  };
  /** An edit made the note under the cursor, or changed how it sounds: sound it, once the
   *  player has the edit (`edited`). Deleting, or an edit elsewhere, sounds nothing. */
  const auditionEdit = (before: ReturnType<typeof cursorNote>) => {
    const after = cursorNote(), ordinal = session.performedOrdinal;
    if (!after || ordinal === null || (before?.key === after.key && before.sound === after.sound)) return;
    lastSounded = `${after.key}@${ordinal}`;
    playback?.audition?.({ noteKey: after.key, ordinal, edited: true });
  };
  let labelTimer: ReturnType<typeof setTimeout> | undefined;
  /** While playing the playhead is the cursor, so the editor's own is not drawn — except where counted presses are headed. */
  const playingHides = () => playing && pendingBar === null;

  const playingAlong = () => options.playingAlong?.() ?? false;
  const suspended = () => (options.suspended?.() ?? false) || playingAlong();
  /** The inspector is ours too; unclaimed focus only for a host that asked for it. */
  const hasKeyboard = () => focusWithin(scope) || (lyrics !== null && focusWithin(lyrics)) || (surfaces !== null && focusWithin(surfaces)) || (!!options.claimUnfocused && focusUnclaimed());
  /** The cursor's performed place, as the lyric text names one. */
  const lyricPlace = (): LyricPlace | null => {
    const start = session.playStart;
    return start ? { ordinal: start.ordinal, onset: [start.onset.num, start.onset.den] } : null;
  };
  const showLyricWord = () => {
    lyricsPlace = cursorPlace();
    return lyrics?.showPlace(lyricPlace()) ?? false;
  };
  const draw = () => {
    if (disposed) return;
    if (focused && (cursorHidden || focused.place !== cursorPlace())) focused = null;
    viewer.selection = suspended()
      ? NO_SELECTION
      : { ...selectionContextFor(session, { cursorHidden: cursorHidden || playingHides(), pendingFret }), focusedElement: focused?.press.key ?? null };
    // The tray names the cursor's exact place while it is drawn and the music is not playing.
    const start = session.playStart;
    playback?.place?.(start && !playing && !cursorHidden && !suspended() ? toPosition(start) : null);
    // The bars the selection covers, for the player's Loop button.
    if (!playing) playback?.range?.(suspended() ? null : selectionBars(start));
    // A cursor drawn while the keys go elsewhere is a lie about who owns the keyboard.
    viewer.selectionInactive = !hasKeyboard();
    // The lyric panel outlines the cursor's word — following it while nobody is typing there.
    if (lyrics && !playing && !lyrics.matches(':focus-within') && lyricsPlace !== cursorPlace()) showLyricWord();
    if (inspector) {
      const built = buildInspectorView(options.title?.() ?? '', session, cursorHidden);
      const view = options.inspector?.extend?.(built) ?? built;
      Object.assign(inspector, { crumbs: view.crumbs, pills: view.pills, words: view.words, secondary: view.secondary, note: view.note, error: inspectorError, anchor });
    }
    options.onState?.();
  };
  /** After anything that may have moved the session: report a new document, redraw, and let the player follow. */
  const settle = (immediate = false) => {
    if (session.doc !== shown) { shown = session.doc; options.onChange(shown); reunite(); }
    draw();
    followCursor(immediate);
  };
  /**
   * An edit replaced the player's performance, and an idle player may come out
   * of that somewhere else (back at the top). Paused, the CURSOR is the truth:
   * the playhead is put back under it, and what the player reports meanwhile
   * is not taken for someone else's seek.
   */
  function reunite() {
    if (!playback || playing) return;
    lastSeekAt = Date.now();
    clearTimeout(seekTimer);
    seekTimer = setTimeout(() => {
      seekTimer = undefined;
      const head = playback.playhead, target = session.playStart;
      if (target && head?.ordinal !== target.ordinal) seekNow(target);
    }, SEEK_SETTLE_MS);
  }
  /** Put the player at a performed place now, and remember it was this cursor that did. */
  const seekNow = (place: PerformedPlace | null = session.playStart) => {
    clearTimeout(seekTimer); seekTimer = undefined;
    if (!playback || !place || disposed) return;
    lastSought = placeKey(place); lastSeekAt = Date.now();
    playback.seek(toPosition(place));
  };
  /** Paused, the player follows the cursor once it rests — at once for a press, which names a moment. */
  function followCursor(immediate: boolean) {
    if (!playback || playing || suspended()) return;
    const target = session.playStart;
    if (!target || placeKey(target) === lastSought) return;
    clearTimeout(seekTimer);
    if (immediate) seekNow(target);
    else seekTimer = setTimeout(() => seekNow(), SEEK_SETTLE_MS);
  }
  /** The overlay's coordinates for a viewport rect. */
  const inOverlay = (rect: DOMRect | null): OverlayAnchor | null => {
    const box = options.overlay?.getBoundingClientRect();
    return rect && box ? { x: rect.left - box.left, y: rect.top - box.top, width: rect.width, height: rect.height } : null;
  };
  /** One line beside the cursor — or beside the playhead, which is the cursor while the music plays. */
  const showLabel = (text: string) => {
    if (!surfaces || disposed) return;
    if (!label) { label = document_.createElement('mnx-cursor-label'); surfaces.append(label); }
    label.flash(text, playingHides() ? inOverlay(viewer.playheadRect()) : anchor);
    clearTimeout(labelTimer);
    labelTimer = setTimeout(() => { if (label) label.hidden = true; }, CURSOR_LABEL_MS);
  };
  const refusePlaying = (intent: EditorIntent) => {
    showLabel('Pause to edit');
    options.onRefused?.(intent, 'playing');
  };
  /** Stand the cursor where the playhead is, without seeking — the player is already there, to the exact time. */
  const park = (head: PerformedPosition) => {
    const onset = onsetOf(head.offset);
    session.handleIntent({ type: 'goToPerformed', ordinal: head.ordinal, onset: [onset.num, onset.den] });
    lastSought = placeKey(session.playStart);
  };
  /** ←/→ while playing: whole visits, to a visit's start, counted until the presses stop. */
  const barStep = (delta: 1 | -1) => {
    const head = playback?.playhead;
    const model = session.passModel;
    if (!playback || !head || model.entries.length === 0) return;
    const from = model.entries[pendingBar ?? head.ordinal];
    pendingBar = barSeekTarget(model.entries.length, head.ordinal, pendingBar, delta);
    const entry = model.entries[pendingBar];
    const start = entryStart(entry);
    // The cursor shows where the count has got to; the music plays on until the seek.
    session.handleIntent({ type: 'goToPerformed', ordinal: pendingBar, onset: [start.num, start.den] });
    cursorHidden = false;
    draw();
    if (from && from.iteration !== entry.iteration && hasRepeatStructure(session.doc)) showLabel(`Pass ${entry.iteration}`);
    clearTimeout(barTimer);
    barTimer = setTimeout(() => {
      barTimer = undefined;
      const target = pendingBar;
      pendingBar = null;
      const visit = target === null ? undefined : session.passModel.entries[target];
      if (visit) seekNow({ ordinal: visit.ordinal, onset: entryStart(visit) });
      draw();
    }, BAR_SEEK_MS);
  };
  const onPlayback = () => {
    if (disposed || !playback) return;
    const now = playback.playing;
    const head = playback.playhead;
    // A playhead appearing where there was none (a performance just installed)
    // is the player arriving, not the playhead moving.
    const moved = lastHead !== '' && headKey(head) !== lastHead;
    lastHead = headKey(head);
    // Playing, the lyric panel follows the playhead's place as the score's lyric does.
    if (now && lyrics) {
      const onset = head && onsetOf(head.offset);
      lyrics.showPlace(head && onset ? { ordinal: head.ordinal, onset: [onset.num, onset.den] } : null, false);
    }
    if (now !== playing) {
      playing = now;
      if (now) {
        // The lyric panel stays open while the music plays, read-only: following the words is the point.
        // What it holds is committed first — `playing` is not set yet, so the commit is not refused.
        lyrics?.commit();
        tabDigits.flush(); closeInspector(false);
        // A move made just before Play is where Play meant to start.
        if (seekTimer !== undefined) seekNow();
        // Play collapses a range, or a rung wider than the event, to its first event.
        const selection = session.selection;
        const extent = selection.extent.kind === 'cursor' ? selection.extent.cursor : null;
        const point = extent !== null && extent.measureIndex === selection.anchor.measureIndex
          && extent.onset.num * selection.anchor.onset.den === selection.anchor.onset.num * extent.onset.den;
        if (!point || (selection.level !== 'note' && selection.level !== 'event')) {
          const start = session.playStart;
          if (start) session.handleIntent({ type: 'goToPerformed', ordinal: start.ordinal, onset: [start.onset.num, start.onset.den], level: 'note' });
          lastSought = placeKey(session.playStart);
        }
      } else {
        clearTimeout(barTimer); barTimer = undefined;
        const target = pendingBar;
        pendingBar = null;
        const visit = target === null ? undefined : session.passModel.entries[target];
        if (visit) seekNow({ ordinal: visit.ordinal, onset: entryStart(visit) });
        else if (head) park(head);
        // The outline followed the music; paused, it is the cursor's word again.
        lyricsPlace = '';
      }
      if (lyrics) lyrics.playing = playing;
      draw();
      return;
    }
    // Paused, and the playhead MOVED by something other than this cursor (the
    // tray's rail, the sync bar, an address in the URL): the cursor goes with
    // it — there is one. A report that only repeats the old place (a seek the
    // player refused, a state change) moves nothing.
    if (!now && moved && head && seekTimer === undefined && pendingBar === null
      && Date.now() - lastSeekAt > OWN_SEEK_GRACE_MS && head.ordinal !== session.performedOrdinal) {
      park(head); draw();
    }
  };
  const readOnly = () => (options.readOnly?.() ?? false) || playingAlong();
  /** A press landed the cursor: tell the player, before the seek, which bar it named. */
  const pressedBar = () => {
    const at = session.playStart;
    if (at) playback?.pressed?.(at.ordinal);
  };
  const dispatch = (intent: EditorIntent, press = intent.type === 'goToPointer'): boolean => {
    if (disposed) return false;
    // Say WHY, rather than returning quietly. A read-only refusal used to leave
    // this function before anything could observe it, which is why typing a
    // fret into a locked piece did nothing and explained nothing.
    if (suspended()) { options.onRefused?.(intent, playingAlong() ? 'playing-along' : 'suspended'); return false; }
    if (playing && playback && !NAVIGATION.has(intent.type)) { refusePlaying(intent); return false; }
    if (readOnly() && !NAVIGATION.has(intent.type)) { options.onRefused?.(intent, 'read-only'); return false; }
    if (playing && playback && intent.type !== 'goToPerformed') {
      // Playing, the playhead is the cursor: a move starts from where the music
      // is, and where it lands is where the music goes.
      const head = playback.playhead;
      if (head) park(head);
      const moved = session.handleIntent(intent);
      const target = session.playStart;
      if (moved && press) pressedBar();
      if (moved && target && (!head || target.ordinal !== head.ordinal || intent.type === 'goToPointer')) seekNow(target);
      if (session.passNotice) showLabel(noticeText(session.passNotice));
      draw();
      return moved;
    }
    const before = NAVIGATION.has(intent.type) ? null : cursorNote();
    const handled = session.handleIntent(intent);
    cursorHidden = false;
    if (handled && press) pressedBar();
    if (playback && session.passNotice) showLabel(noticeText(session.passNotice));
    // Delete is the one verb whose two presses mean different things, so it says which one this was — including
    // when it declined. Everything else that returns false is a navigation edge, where silence is the right answer.
    const deleted = intent.type === 'delete' ? session.lastDelete : null;
    if (deleted) options.onNotice?.(deleteSelectionNotice(deleted));
    if (!handled) options.onRefused?.(intent, session.lastRefusal ?? 'unavailable', {
      level: session.selectionLevel,
      members: session.resolvedSelection.members.length,
      ...(session.lastRefusalBeats ? { selectedBeats: session.lastRefusalBeats } : {})
    });
    settle(intent.type === 'goToPointer');
    if (handled && AUDITION_MOVES.has(intent.type)) audition(intent.type === 'goToPointer');
    else if (handled && !NAVIGATION.has(intent.type)) auditionEdit(before);
    return handled;
  };

  /** Undo and redo, in one place: the fret window is flushed first, or a
   *  half-typed digit would commit into the document the undo just restored. */
  const undoAction = () => { tabDigits.flush(); return dispatch({ type: 'undo' }); };
  const redoAction = () => { tabDigits.flush(); return dispatch({ type: 'redo' }); };

  // ── the surfaces: the rung inspector and the lyric text editor ───────────
  const closeInspector = (refocus = true) => {
    if (!inspector) return;
    inspector.remove(); inspector = null; inspectorError = null;
    if (refocus) scope.focus();
    draw();
  };
  /** An intent FROM the inspector: through the same funnel as a key, and the ladder put back on its rung. */
  const fromInspector = (intent: EditorIntent) => {
    if (disposed || suspended() || (readOnly() && !NAVIGATION.has(intent.type))) { inspectorError = 'This piece is read-only here.'; draw(); return; }
    tabDigits.flush();
    cursorHidden = false;
    const before = cursorNote();
    const fired = fireFromInspector(session, intent);
    inspectorError = fired ? null : INSPECTOR_REFUSAL;
    settle();
    if (fired && !NAVIGATION.has(intent.type)) auditionEdit(before);
  };
  /** Open the inspector — on `pill`, opened for amending with its value selected, when one is named. */
  const openInspector = (pill?: string) => {
    if (!surfaces || inspector || cursorHidden || suspended()) return;
    tabDigits.flush();
    followProjection();
    const el = document_.createElement('mnx-rung-inspector');
    el.mirrored = anchor ? mirrorOverlayAt(anchor, paneWidth) : false;
    el.addEventListener('inspector-level', e => fromInspector({ type: (e as CustomEvent<{ direction: string }>).detail.direction === 'relax' ? 'relaxSelection' : 'tightenSelection' }));
    el.addEventListener('inspector-step', e => fromInspector({ type: (e as CustomEvent<{ direction: string }>).detail.direction === 'next' ? 'nextPosition' : 'prevPosition' }));
    el.addEventListener('inspector-extend', e => fromInspector({ type: 'extendSelection', direction: (e as CustomEvent<{ direction: 'previous' | 'next' }>).detail.direction }));
    el.addEventListener('inspector-goto', e => fromInspector((e as CustomEvent<{ intent: EditorIntent }>).detail.intent));
    el.addEventListener('inspector-remove', e => fromInspector((e as CustomEvent<{ intent: EditorIntent }>).detail.intent));
    el.addEventListener('inspector-apply', e => {
      const { word, text, key } = (e as CustomEvent<{ word: string | null; key?: string; text: string }>).detail;
      const hosts = options.inspector?.apply?.(word, text, key);
      if (hosts !== undefined) { inspectorError = hosts; draw(); return; }
      const parsed = inspectorLineIntent(session, word, text, key);
      if ('error' in parsed) { inspectorError = parsed.error; draw(); } else fromInspector(parsed.intent);
    });
    el.addEventListener('inspector-close', () => closeInspector());
    inspector = el;
    draw();
    surfaces.append(el);
    if (pill) void el.updateComplete.then(() => { if (inspector === el) el.openPill(pill); });
  };
  function closeLyrics(refocus = true) {
    if (!lyrics) return;
    lyrics.commit();
    lyrics.remove(); lyrics = null; lyricStep = null;
    options.onPreview?.(null);
    if (refocus) scope.focus();
    draw();
  }
  /** The panel is a place beside the score, not a popover: the inspector over the score and the
   *  lyric panel are open together, each until it is put away. */
  /** The voice the panel opens on: the one the part's words are on, else the cursor's, else the first that has notes. */
  const lyricVoiceFor = (partIndex: number): number => {
    const voices = lyricVoices(session.doc, partIndex);
    const cursorVoice = session.cursor.voiceIndex ?? 0;
    return lyricVoiceOf(session.doc, partIndex)
      ?? ((session.cursor.partIndex ?? 0) === partIndex && voices.includes(cursorVoice) ? cursorVoice : voices[0] ?? 0);
  };
  /** Open on the cursor's part — or on `target`, the part and voice asked for. */
  const openLyrics = (focus = true, target?: { partIndex: number; voiceIndex: number | null }): boolean => {
    // A read-only page still SHOWS the words: the panel opens read-only, as it is while playing.
    if (!surfaces || lyrics || suspended()) return false;
    tabDigits.flush();
    options.onOpenLyrics?.();
    const el = document_.createElement('mnx-lyric-text-editor');
    if (options.lyricPanel) el.slot = options.lyricSlot ?? 'side';
    el.takeFocus = focus;
    el.addEventListener('focusin', onFocusChange);
    el.addEventListener('focusout', onFocusChange);
    const partIndex = target?.partIndex ?? session.cursor.partIndex ?? 0;
    const voiceIndex = target?.voiceIndex ?? lyricVoiceFor(partIndex);
    Object.assign(el, {
      playing, readOnly: readOnly(), doc: session.doc, partIndex, voiceIndex, partLabel: session.doc.parts?.[partIndex]?.name ?? '',
      focusPlace: lyricPlace(), draft: options.lyricDrafts?.read(partIndex, voiceIndex) ?? null
    });
    lyricStep = null;
    /** The panel plans against the document its visit opened on. If something else moved the
     *  document since (an edit on the score, an undo), it plans against that instead — and
     *  the visit's next commit is a step of its own. Returns whether it moved. */
    const rebaseLyrics = (): boolean => {
      if (session.doc === el.doc || (lyricStep !== null && session.doc === lyricStep)) return false;
      lyricStep = null;
      el.rebase(session.doc);
      return true;
    };
    // Clean parses draw live on a SCRATCH copy, through the very ops the session would use, until they are committed.
    el.addEventListener('lyric-editor-edits', () => {
      rebaseLyrics();
      // Read after any rebase: the plan against the document the visit now stands on.
      const edits = el.plan;
      options.onPreview?.(edits.length === 0 || !el.doc ? null : applyOp(el.doc, { type: 'batch', ops: lyricPlanOps(edits) }));
    });
    // The caret is the cursor: a word's visit and onset move the one cursor — and so the playhead — there.
    el.addEventListener('lyric-editor-caret', e => {
      const { ordinal, onset } = (e as CustomEvent<{ ordinal: number; onset: [number, number] }>).detail;
      // Typing inside a word sends its place on every keystroke; the cursor already there is not redrawn.
      const place = () => JSON.stringify([placeKey(session.playStart), session.selection]);
      const before = place();
      if (!session.handleIntent({ type: 'goToPerformed', ordinal, onset, level: 'note' })) return;
      if (!playing && !cursorHidden && place() === before) return;
      cursorHidden = false;
      if (playing && playback) { seekNow(); draw(); } else settle(true);
    });
    // The buffer's diff lands as ONE intent: the history records the syllables, never the keystrokes —
    // and each commit of the same visit replaces the last, so the visit is one undo step.
    el.addEventListener('lyric-editor-commit', e => {
      const detail = (e as CustomEvent<LyricCommitDetail>).detail;
      if (rebaseLyrics()) {
        // Replanned against the moved document.
        detail.edits = el.plan;
      }
      const amend = lyricStep !== null;
      if (!amend && detail.edits.length === 0) { detail.accepted = true; return; }
      if (!dispatch({ type: 'applyLyricPlan', edits: detail.edits, ...(amend ? { amend: true } : {}) })) return;
      // A plan back to the visit's start leaves no step to replace.
      lyricStep = detail.edits.length === 0 ? null : session.doc;
      detail.accepted = true;
      options.onPreview?.(null);
    });
    el.addEventListener('lyric-editor-draft', e => options.lyricDrafts?.write(partIndex, voiceIndex, (e as CustomEvent<{ text: string | null }>).detail.text));
    // Another part or voice: a visit of its own — its commits are a step of their own, its draft its own.
    el.addEventListener('lyric-editor-target', e => {
      const { partIndex: part, voiceIndex: voice } = (e as CustomEvent<LyricTargetDetail>).detail;
      closeLyrics(false);
      openLyrics(true, { partIndex: part, voiceIndex: voice });
    });
    el.addEventListener('lyric-editor-close', () => { closeLyrics(); options.onLyricsChoice?.(false); });
    lyrics = el;
    (options.lyricPanel ?? surfaces).append(el);
    return true;
  };
  /** The viewer's enclosure rect, in the overlay's own coordinates: where the inspector hangs. */
  const onAnchored = (event: Event) => {
    const rect = (event as CustomEvent<{ rect: DOMRect | null }>).detail.rect;
    const box = options.overlay?.getBoundingClientRect();
    anchor = rect && box ? { x: rect.left - box.left, y: rect.top - box.top, width: rect.width, height: rect.height } : null;
    paneWidth = box?.width ?? 0;
    if (inspector) inspector.anchor = anchor;
    // A label raised by the move that is only now drawn follows the cursor to where it landed.
    if (label && !label.hidden && !playingHides()) label.anchor = anchor;
  };
  const clipboard = async (verb: 'copySelection' | 'cutSelection' | 'pasteSelection') => {
    const store = options.clipboard;
    if (!store || (verb !== 'copySelection' && readOnly())) return;
    const notice = verb === 'copySelection' ? copySelectionNotice(await copySelectionToStore(session, store))
      : verb === 'cutSelection' ? cutSelectionNotice(await cutSelectionToStore(session, store))
      : pasteSelectionNotice(await pasteSelectionFromStore(session, store));
    if (disposed) return;
    options.onNotice?.(notice);
    cursorHidden = false;
    settle();
  };

  const tabDigits = new TabDigitResolver(
    fret => { pendingFret = null; dispatch({ type: 'enterFret', fret }); },
    candidate => { pendingFret = candidate; draw(); }
  );

  /** Digits belong to the pane on screen: frets when a tab pane is visible and the part has strings. */
  const layers = (): KeymapLayer[] => {
    const view = viewer.resolvedView();
    const frets = session.mode === 'string' && (view === 'tab' || view === 'both') && !readOnly();
    return [...(frets ? [TAB_DIGIT_LAYER] : []), NAVIGATION_LAYER, EDIT_LAYER];
  };
  /** Keep the session's projection following the pane: a notation pane addresses the staff, a tab pane the fingerboard. */
  const followProjection = () => {
    const view = viewer.resolvedView();
    const desired = view === 'tab' ? 'tab' : view === 'notation' ? 'notation' : null;
    if (!desired || desired === session.projection || (desired === 'tab' && session.mode !== 'string')) return;
    session.handleIntent({ type: 'setProjection', projection: desired });
  };
  /** Up and down at the bar rungs mean the neighbouring SYSTEM — a fact about the paint, resolved here into a bar. */
  const systemStep = (intent: EditorIntent): EditorIntent | null | undefined => {
    const level = session.selectionLevel;
    const vertical = (level === 'measure' && (intent.type === 'lineUp' || intent.type === 'lineDown'))
      || (level === 'partMeasure' && (intent.type === 'jumpUp' || intent.type === 'jumpDown'));
    if (!vertical || cursorHidden) return undefined;
    const rows = viewer.systemRows();
    if (!rows?.length) return null;
    const target = neighbourSystemMeasure(rows, session.cursor.measureIndex, intent.type === 'lineDown' || intent.type === 'jumpDown' ? 1 : -1);
    return target === null ? null : { type: 'goToMeasure', measureIndex: target };
  };

  const onKeyDown = (event: KeyboardEvent) => {
    // Tab moves focus with no pointer event, so a keydown is also a focus-change cause — re-ask after it settles.
    if (event.code === 'Tab') onFocusChange();
    if (disposed || event.defaultPrevented || event.isComposing || isTextEntry(realTarget(event))) return;
    const stroke = strokeOf(event);
    if (suspended()) {
      // What would write to the score says why it does not. Space is Play, wherever the focus is.
      const meant = playingAlong() && event.key !== ' ' ? resolveKeyAction(stroke, [TAB_DIGIT_LAYER, NAVIGATION_LAYER, EDIT_LAYER]) : null;
      const intent: EditorIntent | null = meant?.type === 'tabDigit' ? { type: 'enterFret', fret: meant.digit } : meant;
      if (intent && !NAVIGATION.has(intent.type)) { event.preventDefault(); options.onRefused?.(intent, 'playing-along'); }
      return;
    }
    const action = resolveKeyAction(stroke, layers());
    if (playing && playback) {
      // Nothing is written while the music plays: a fret, the inspector, cut and paste all wait. The lyric
      // panel is read-only while it plays, so Shift+L still shows it and puts it away.
      const shellWhilePlaying = resolveShellAction(stroke);
      if (action?.type === 'tabDigit') { event.preventDefault(); refusePlaying({ type: 'enterFret', fret: action.digit }); return; }
      if ((shellWhilePlaying === 'commitPending' && surfaces)
        || ((shellWhilePlaying === 'cutSelection' || shellWhilePlaying === 'pasteSelection') && options.clipboard)) {
        event.preventDefault(); refusePlaying({ type: 'undo' }); return;
      }
    }
    if (action?.type === 'tabDigit') {
      event.preventDefault();
      if (session.projection !== 'tab') session.handleIntent({ type: 'setProjection', projection: 'tab' });
      cursorHidden = false;
      tabDigits.push(action.digit);
      return;
    }
    const shell = resolveShellAction(stroke);
    // Escape and Enter walk the pending list: a half-typed fret first, then — Escape only — the cursor itself.
    if (shell === 'abandonPending' || shell === 'commitPending') {
      if (tabDigits.pending !== null) { event.preventDefault(); if (shell === 'commitPending') tabDigits.flush(); else { tabDigits.cancel(); pendingFret = null; draw(); } return; }
      // Escape puts the selection away AND lets go of its rung: what comes next — a press on a note,
      // an arrow — starts again at the note, not back at the bar it left (the owner, 2026-11-08: "if
      // a bar is selected and I press esc … then click a note it selects the bar").
      if (shell === 'abandonPending' && !cursorHidden) {
        event.preventDefault();
        if (session.selectionLevel !== 'note') session.handleIntent({ type: 'goToLevel', level: 'note' });
        cursorHidden = true; draw();
      }
      // Enter with nothing pending is the inspector's door — last in the walk, so a half-typed fret never opens one.
      // A pressed element is opened for editing instead (core-editor-click-targets.md).
      else if (shell === 'commitPending' && surfaces && !cursorHidden) { event.preventDefault(); if (focused) activateElement(focused.press); else openInspector(); }
      return;
    }
    // Shift+L opens the lyric panel, and puts it away again.
    if (shell === 'lyricTextEditor' && surfaces) {
      event.preventDefault(); tabDigits.flush();
      if (lyrics) { closeLyrics(); options.onLyricsChoice?.(false); } else if (openLyrics()) options.onLyricsChoice?.(true);
      return;
    }
    if ((shell === 'copySelection' || shell === 'cutSelection' || shell === 'pasteSelection') && options.clipboard) {
      // A live TEXT selection means the person is addressing the prose, not the score.
      const text = document_.getSelection();
      if (shell !== 'pasteSelection' && text && !text.isCollapsed) return;
      event.preventDefault(); tabDigits.flush(); void clipboard(shell);
      return;
    }
    // Any other key ends the fret window first, so "1 then →" is fret 1, not a lost digit.
    if (action || shell) tabDigits.flush();
    if (!action) return; // the command palette is the workbench's own
    event.preventDefault();
    followProjection();
    let intent: EditorIntent = action;
    // The document rung's ↑/↓ is the neighbouring DOCUMENT, which belongs to the host's collection.
    if ((intent.type === 'lineUp' || intent.type === 'lineDown') && session.selectionLevel === 'document' && !cursorHidden) {
      options.onEscalate?.(intent.type === 'lineDown' ? 1 : -1);
      return;
    }
    // Playing, ←/→ count whole bars toward one seek (core-single-cursor.md rule 7).
    const bars = playing && playback ? HORIZONTAL_STEPS[intent.type] : undefined;
    if (bars !== undefined) { barStep(bars); return; }
    const step = systemStep(intent);
    if (step === null) return;
    if (step) intent = step;
    dispatch(intent);
  };
  /**
   * Focus may have moved — re-ask the ownership predicate. Deferred a task, not a microtask: `focusout` and
   * `pointerdown` both fire BEFORE the new element is active, so an immediate read would see the outgoing state.
   * The inspector goes with the keyboard: a surface for acting on the selection with keys it no longer receives
   * is the same lie the dimmed cursor exists to avoid.
   */
  function onFocusChange() {
    setTimeout(() => {
      if (disposed) return;
      if (!hasKeyboard()) { tabDigits.flush(); closeInspector(false); }
      draw();
    }, 0);
  }
  /** A pointer went down somewhere: close the inspector unless it landed inside it. Capture phase and
   *  `composedPath`, so it sees through shadow roots — and nothing is prevented, so the click still lands. */
  const onPointerDown = (event: Event) => {
    if (inspector && !event.composedPath().includes(inspector)) closeInspector(false);
    onFocusChange();
  };
  /** Unclaimed focus: the key never passed through `scope`, so the window hands it over. */
  const onUnclaimedKey = (event: KeyboardEvent) => { if (focusUnclaimed()) onKeyDown(event); };
  /** A click in the combined score chooses which rendering owns subsequent spatial input. Membership is model
   *  state and does not fork: switching projection remaps the selection in place. Not a reason to show a cursor. */
  /** Pointer placements so far — a press that switched projection waits to see if one follows. */
  let placements = 0;
  /**
   * A press on the OTHER projection's ink switches the dialect. It does not
   * draw: the same press's placement (`onPositionSelected`, the viewer's next
   * handler for that pointerdown) moves the cursor and draws it there. Drawing
   * here showed — and REVEALED — the cursor where it had been, so a press near
   * the end of a just-reloaded score (cursor still on bar 1, projection not
   * yet the view's) started a smooth scroll back to bar 1 that the placement's
   * own reveal, finding its note still on screen, never cancelled (the owner,
   * 2026-11-08; reproduced by studio-reload-click-smoke). With no placement —
   * a host without pointer placement — it draws on the next frame instead.
   */
  const onNoteSelected = (event: Event) => {
    const projection = (event as CustomEvent<{ projection?: 'notation' | 'tab' }>).detail.projection;
    if (disposed || suspended() || !projection || projection === session.projection) return;
    tabDigits.flush();
    if (!session.handleIntent({ type: 'setProjection', projection })) return;
    const seen = placements;
    const later = win?.requestAnimationFrame?.bind(win) ?? ((fn: () => void) => setTimeout(fn, 0));
    later(() => { if (!disposed && placements === seen) settle(); });
  };
  /**
   * A press SELECTED an element (core-editor-click-targets.md): the cursor
   * goes to where the document keeps it, at its rung, and the element is
   * outlined until the cursor moves on.
   *
   * - A lyric is its note's: the cursor lands on that note at the note rung,
   *   in the visit that SINGS the pressed verse (verse N is pass N, the
   *   lamp's rule) — unrolled, the ink names its visit outright. With the
   *   lyric panel open, its caret follows.
   * - A bar-level kind (a repeat, a volta) is its bar's: the cursor goes to
   *   that bar at the bar rung, where the inspector carries its pill.
   *
   * Navigation, like any placement, so a read-only score takes it too.
   */
  const selectElement = (press: ElementPress): boolean => {
    if (disposed) return false;
    tabDigits.flush();
    cursorHidden = false;
    let moved: boolean;
    if (press.kind === 'lyric') {
      if (press.noteKey === undefined || press.lyricLine === undefined) return false;
      // The page says which note, and (unrolled) which visit, the syllable was drawn for.
      const { key: noteKey, visit } = viewer.locate(press.noteKey);
      const address = findNoteAddress(session.doc, noteKey);
      if (!address) return false;
      const ordinal = visit ?? lyricVisit(session.doc, session.passModel, address.measureIndex, press.lyricLine);
      moved = dispatch({
        type: 'goToPointer', measureIndex: address.measureIndex, partIndex: address.partIndex,
        staffIndex: address.staffIndex, line: 0, projection: session.projection, fraction: 0, noteKey,
        ...(ordinal === undefined ? {} : { ordinal })
      });
      toLevel('note');
    } else {
      if (press.measureIndex === undefined) return false;
      const here = press.measureIndex === session.cursor.measureIndex;
      if (here) pressedBar();
      moved = here || dispatch({ type: 'goToMeasure', measureIndex: press.measureIndex }, true);
      toLevel('measure');
    }
    if (!moved) { draw(); return false; }
    focused = { press, place: cursorPlace() };
    if (press.kind === 'lyric' && lyrics) {
      // The panel shows one voice of one part: a word of another reopens it there.
      const partIndex = session.cursor.partIndex ?? 0, voiceIndex = session.cursor.voiceIndex ?? 0;
      if (lyrics.partIndex === partIndex && lyrics.voiceIndex === voiceIndex) showLyricWord();
      else { closeLyrics(false); openLyrics(true, { partIndex, voiceIndex }); }
    }
    draw();
    return true;
  };
  /** Step to a rung without the refusal flash a keyboard request earns — the press asked for a thing, not a rung. */
  const toLevel = (level: 'note' | 'measure') => {
    if (session.selectionLevel !== level && session.handleIntent({ type: 'goToLevel', level })) settle();
  };
  /** A double press — or Enter on a selected element — opens it: a lyric in the lyric panel, a bar-level kind on its inspector pill. */
  const activateElement = (press: ElementPress) => {
    if (focused?.press.key !== press.key && !selectElement(press)) return;
    if (press.kind === 'lyric') {
      if (lyrics) { showLyricWord(); lyrics.focus(); }
      // On the word's own voice, which the press moved the cursor to.
      else if (openLyrics(true, { partIndex: session.cursor.partIndex ?? 0, voiceIndex: session.cursor.voiceIndex ?? 0 })) options.onLyricsChoice?.(true);
    } else {
      closeInspector(false);
      openInspector(PILL_OF[press.kind]);
    }
  };
  const onElementSelected = (event: Event) => {
    const press = (event as CustomEvent<ElementPress>).detail;
    if (press) selectElement(press);
  };
  /** Opened a task later: the press that asked is still being delivered, and its mouse-down
   *  focuses the score when it finishes — which would take the keys from the pill or the panel. */
  const onElementActivated = (event: Event) => {
    const press = (event as CustomEvent<ElementPress>).detail;
    if (press) setTimeout(() => { if (!disposed && !suspended()) activateElement(press); }, 0);
  };
  /**
   * A POINTER placed the cursor (core-editor-pointer-placement.md). The viewer
   * measured where it landed; the session decides what that means, because only
   * the grid knows where a cursor may stand.
   *
   * Placement does not gate on the keyboard the way a keystroke does: pointing
   * at a bar is how a reader TAKES the keyboard, so it also reveals a cursor
   * Escape had put away.
   *
   * It goes through `dispatch` like every other intent, which is what makes it
   * work on a READ-ONLY score: placing the cursor is navigation, and a reader
   * who can walk an old version with the arrows can point at it too. Gating
   * this on `readOnly()` instead — as it first did — left a score where the
   * arrows moved and a tap did nothing.
   */
  const onPositionSelected = (event: Event) => {
    if (disposed) return;
    const detail = (event as CustomEvent<PointerPlacement>).detail;
    if (!detail) return;
    placements++;
    tabDigits.flush();
    // Even a refused placement un-hides the cursor: the reader pointed at the
    // score, so showing them where they already are beats showing nothing.
    cursorHidden = false;
    // A slot is not the element: whatever was selected lets go.
    focused = null;
    if (!dispatch({
      type: 'goToPointer',
      measureIndex: detail.measureIndex,
      partIndex: detail.partIndex,
      staffIndex: detail.staffIndex,
      line: detail.line,
      projection: detail.projection,
      fraction: detail.fraction,
      ...(detail.noteKey === undefined ? {} : { noteKey: detail.noteKey }),
      ...(detail.columnKey === undefined ? {} : { columnKey: detail.columnKey }),
      ...(detail.ordinal === undefined ? {} : { ordinal: detail.ordinal })
    })) draw();
  };
  const win = document_.defaultView;

  scope.addEventListener('keydown', onKeyDown);
  scope.addEventListener('focusin', onFocusChange);
  scope.addEventListener('focusout', onFocusChange);
  surfaces?.addEventListener('focusin', onFocusChange);
  surfaces?.addEventListener('focusout', onFocusChange);
  viewer.addEventListener('selection-anchored', onAnchored);
  viewer.addEventListener('note-selected', onNoteSelected);
  viewer.addEventListener('position-selected', onPositionSelected);
  viewer.addEventListener('element-selected', onElementSelected);
  viewer.addEventListener('element-activated', onElementActivated);
  // Placement is the host's to grant: a viewer with no editor bound emits nothing and draws no hover ghost.
  viewer.pointerPlacement = true;
  win?.addEventListener('pointerdown', onPointerDown, true);
  if (options.claimUnfocused) {
    // Focus events are the obvious trigger but are not dependable everywhere (headless Chrome delivers none to
    // `window`, even for real clicks, while activeElement updates correctly) — pointerdown above covers clicks.
    win?.addEventListener('keydown', onUnclaimedKey);
    win?.addEventListener('focusin', onFocusChange);
    win?.addEventListener('focusout', onFocusChange);
  }
  const unsubscribe = playback?.subscribe(onPlayback);
  const uncouple = playback?.couple();
  // Bound onto a player that is already somewhere else (an address that named a
  // visit): the cursor starts where the playhead is, not the other way round.
  {
    const head = playback?.playhead;
    if (head && !playing && head.ordinal !== session.performedOrdinal) park(head);
  }
  followProjection();
  draw();

  return {
    session,
    get document() { return session.doc; },
    get canUndo() { return session.canUndo; },
    get canRedo() { return session.canRedo; },
    get cursorHidden() { return cursorHidden; },
    get hasKeyboard() { return hasKeyboard(); },
    sessionMoved: () => { tabDigits.flush(); cursorHidden = false; settle(); },
    openInspector: () => { if (hasKeyboard()) openInspector(); },
    openLyrics: ({ focus = true } = {}) => { openLyrics(focus); },
    get lyricsOpen() { return lyrics !== null; },
    closeInspector: () => closeInspector(false),
    closeSurfaces: () => { closeInspector(false); closeLyrics(false); },
    handleIntent: intent => { tabDigits.flush(); return dispatch(intent); },
    undo: () => undoAction(),
    redo: () => redoAction(),
    refresh: () => { tabDigits.flush(); if (options.suspended?.()) { closeInspector(false); closeLyrics(false); } else { if (playingAlong()) closeInspector(false); if (lyrics) lyrics.readOnly = readOnly(); } followProjection(); draw(); },
    keys: () => {
      const mounted = (shell: ReturnType<typeof resolveShellAction>) => shell === 'abandonPending'
        || (surfaces !== null && (shell === 'commitPending' || shell === 'lyricTextEditor'))
        || (!!options.clipboard && (shell === 'copySelection' || shell === 'cutSelection' || shell === 'pasteSelection'));
      const active = layers(), level = session.selectionLevel, projection = session.projection;
      const tabPane = active.includes(TAB_DIGIT_LAYER);
      const bound = (doc: (typeof KEY_DOCS)[number]) => doc.strokes.some(stroke =>
        resolveKeyAction(stroke, active) !== null || mounted(resolveShellAction(stroke)));
      return KEY_GROUP_LABELS.map(([group, label]) => ({ label, rows: KEY_DOCS
        .filter(doc => doc.group === group && bound(doc) && !(doc.requires === 'tabPane' && !tabPane) && !(doc.requires === 'notationProjection' && projection !== 'notation'))
        .map(doc => ({ keys: doc.keys, meaning: doc.meaning[level] ?? doc.meaning.all ?? '' })).filter(row => row.meaning) }))
        .filter(group => group.rows.length > 0);
    },
    dispose: () => {
      lyrics?.commit();
      disposed = true;
      playback?.place?.(null);
      tabDigits.cancel();
      clearTimeout(seekTimer); clearTimeout(barTimer); clearTimeout(labelTimer);
      unsubscribe?.(); uncouple?.();
      label = null;
      scope.removeEventListener('keydown', onKeyDown);
      scope.removeEventListener('focusin', onFocusChange);
      scope.removeEventListener('focusout', onFocusChange);
      viewer.removeEventListener('selection-anchored', onAnchored);
      viewer.removeEventListener('note-selected', onNoteSelected);
      viewer.removeEventListener('position-selected', onPositionSelected);
      viewer.removeEventListener('element-selected', onElementSelected);
      viewer.removeEventListener('element-activated', onElementActivated);
      viewer.pointerPlacement = false;
      win?.removeEventListener('pointerdown', onPointerDown, true);
      win?.removeEventListener('keydown', onUnclaimedKey);
      win?.removeEventListener('focusin', onFocusChange);
      win?.removeEventListener('focusout', onFocusChange);
      lyrics?.remove();
      inspector = null; lyrics = null;
      surfaces?.remove();
      options.onPreview?.(null);
      viewer.selection = NO_SELECTION;
    }
  };
}
