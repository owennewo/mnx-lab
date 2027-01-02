/** Plain-DOM sibling wiring. The common ancestor owns this provider. */
import { ContextProvider } from '@lit/context';
import { playbackStateContext, initialPlaybackState, type PlaybackUpdate } from './mnxContext.ts';
import { linearizePasses } from '../model/passes.ts';
import {
  activeIteration,
  chooseScoreOrdinal,
  resolveIteration,
  withPlaybackOrdinal,
  inspectIteration,
  followPlayback,
  verseForPass,
} from '../model/playback.ts';
import { verseRows } from '../model/lyricRows.ts';
import { compilePerformance } from '../audio/performance.ts';
import { beatOfKey } from './scoreSeek.ts';
import type { MnxDocument } from '../model/mnx.ts';
import type { LoopMark, PlaybackOccurrence } from './mnxContext.ts';
import type { Player } from './Player.ts';
import type { DocumentViewer } from './DocumentViewer.ts';
import type { PageBeat } from './targetOnPage.ts';
import type { CursorPlayback } from './cursorPlayback.ts';

/** Somebody other than the player is being followed: where they are, and how to send them somewhere. */
export interface PageLead {
  ordinal: number;
  highlight: PlaybackOccurrence[];
  /** Other places they may be, lit less. */
  maybe: PlaybackOccurrence[];
  /** It is not sure they are there. */
  unsure: boolean;
  goTo(ordinal: number): void;
}

export function bindPlayback(host: HTMLElement, viewer: DocumentViewer, player: Player) {
  let state = initialPlaybackState();
  let model: ReturnType<typeof linearizePasses> | undefined;
  let document: MnxDocument | undefined;
  /** An editor cursor owns press-to-seek while this is above zero (core-single-cursor.md). */
  let coupled = 0;
  let lead: PageLead | null = null;
  /** The player's last word, which holds again when nobody else is followed. */
  let heard: PlaybackUpdate | null = null;
  const provider = new ContextProvider(host, {
    context: playbackStateContext,
    initialValue: state,
  });
  provider.addCallback(
    (value) => {
      viewer.playbackState = value;
    },
    viewer,
    true,
  );
  provider.hostConnected();
  const publish = () => {
    provider.setValue(state);
    if (document)
      viewer.selectedVerse = verseForPass(verseRows(document.mnxJson), state);
  };
  const update = (event: Event) => {
    heard = (event as CustomEvent<PlaybackUpdate>).detail;
    if (!lead) take(heard);
  };
  const take = (detail: PlaybackUpdate) => {
    if (!model || detail.documentId !== player.documentId) return;
    state = { ...withPlaybackOrdinal(state, model, detail.ordinal), playing: detail.playing ?? false, highlight: detail.highlight,
      recordingBookends: detail.recordingBookends ?? null, mediaPhase: detail.mediaPhase ?? null, maybe: [], unsure: false };
    publish();
  };
  const select = (event: Event) => {
    const detail = (event as CustomEvent<{ noteId?: string; ordinal?: number }>).detail,
      key = detail.noteId;
    if (!key || !player.performance || (coupled > 0 && !lead)) return;
    const candidates = player.performance.written
      .filter((w) => w.noteKey === key)
      .map((w) => w.ordinal);
    const ordinal = detail.ordinal ?? (model ? chooseScoreOrdinal(model, candidates, state) : null);
    // THE NOTE'S OWN BEAT, not its bar's first. A press names a moment, and
    // seeking to the barline instead reads as the scrubber ignoring a press
    // that was already inside the bar it is playing.
    if (ordinal !== null && lead) lead.goTo(ordinal);
    else if (ordinal !== null) {
      player.moveLoopTo(ordinal);
      player.seek(ordinal, beatOfKey(player.performance, document?.mnxJson, key, ordinal) ?? undefined);
    }
  };
  /**
   * A click that landed on EMPTY space still seeks — to the bar it fell in
   * (core-editor-pointer-placement.md), so the playhead and the edit cursor
   * stay together until the reader presses play. A click on ink is already a
   * seek through `note-selected` above and is ignored here, or the two would
   * race for the same click.
   *
   * Which pass of a repeated bar: the one being inspected or played, exactly
   * as the chip reads it — never bar 9's first visit when the reader is
   * looking at its second.
   */
  const place = (event: Event) => {
    const detail = (event as CustomEvent<
      { measureIndex?: number; noteKey?: string; columnKey?: string }
    >).detail;
    if (!model || !detail || detail.noteKey !== undefined || detail.measureIndex === undefined || (coupled > 0 && !lead)) return;
    const { ordinals } = resolveIteration(model, detail.measureIndex, activeIteration(state));
    const candidates = ordinals.length > 0
      ? ordinals
      : model.entries.filter(entry => entry.measureIndex === detail.measureIndex).map(entry => entry.ordinal);
    const ordinal = chooseScoreOrdinal(model, candidates, state);
    if (ordinal === null) return;
    if (lead) { lead.goTo(ordinal); return; }
    // The drawn moment the press was nearest to — a rest, or a neighbour's
    // notehead on the same beat. It is the same column the edit cursor lands
    // on, so the playhead and the cursor arrive at one place rather than at
    // the beat and the barline respectively.
    const beat = detail.columnKey === undefined
      ? null
      : beatOfKey(player.performance, document?.mnxJson, detail.columnKey, ordinal);
    player.moveLoopTo(ordinal);
    player.seek(ordinal, beat ?? undefined);
  };
  // The viewer must not know about the player: it reports a two-finger tap and
  // the host decides what that means, exactly as `note-selected` becomes a seek
  // above. With no player bound the gesture is a no-op, never an error.
  const toggle = () => player.toggle();
  /** The player's loop, for the score's marker. */
  const loop = (event: Event) => {
    const detail = (event as CustomEvent<{ documentId: string; loop: LoopMark | null }>).detail;
    if (detail.documentId !== player.documentId) return;
    state = { ...state, loop: detail.loop };
    publish();
  };
  player.addEventListener('playback-state-changed', update);
  player.addEventListener('loop-changed', loop);
  const cursor: CursorPlayback = {
    get playing() { return player.playback?.wantsPlayback ?? false; },
    get playhead() {
      // Mid-switch the new source reports its own start; read as the playhead moving, a paused
      // cursor would be parked on bar 1. There is no playhead until the switch has landed.
      if (player.playback?.switching) return null;
      const at = player.scorePosition;
      return at ? { ordinal: at.ordinal, offset: at.metricOffset } : null;
    },
    seek: ({ ordinal, offset }) => { player.seek(ordinal, offset); },
    subscribe(listener) {
      player.addEventListener('playback-state-changed', listener);
      return () => player.removeEventListener('playback-state-changed', listener);
    },
    audition: ({ noteKey, ordinal, edited }) => { player.audition(noteKey, ordinal, { edited }); },
    place: position => { player.cursorPlace = position && { ordinal: position.ordinal, metricOffset: position.offset }; },
    range: bars => { player.loopCandidate = bars; },
    pressed: ordinal => { player.moveLoopTo(ordinal); },
    couple() {
      coupled++;
      let released = false;
      return () => { if (!released) { released = true; coupled--; } };
    },
  };
  viewer.addEventListener('note-selected', select);
  viewer.addEventListener('position-selected', place);
  viewer.addEventListener('transport-toggle', toggle);
  return {
    get state() {
      return state;
    },
    /** The player, as the editor's cursor sees it (`bindEditor`'s `playback`). */
    cursor,
    setDocument(next: MnxDocument) {
      // An edit — the same document, a new revision — keeps the player's session, its
      // source and its place (core-player-live-edit); only another document stops the
      // player and starts the playback state over.
      const edit = document !== undefined && next.id === document.id;
      if (!edit) {
        player.stop();
        player.performance = null;
        state = {
          ...initialPlaybackState(),
          inspectionIteration: state.inspectionIteration,
          followPlayback: state.followPlayback,
        };
        publish();
      }
      document = next;
      model = linearizePasses(next.mnxJson);
      viewer.mnxDoc = next;
      player.documentId = next.id;
      player.document = next.mnxJson;
      const result = compilePerformance(next.mnxJson, model);
      player.writtenBarDurations = result.ok ? result.writtenBarDurations : undefined;
      player.performance = result.ok ? result.performance : null;
      // The traversal may have changed under the ordinal it holds; the player's next frame corrects it.
      if (edit) state = withPlaybackOrdinal(state, model, state.ordinal);
      publish();
      return result;
    },
    /**
     * Draw `next` without playing it — the lyric panel's live preview. Only the
     * viewer takes it: the player keeps the document it has, so a preview costs a
     * redraw and never a new performance. Null draws that document again.
     */
    preview(next: MnxDocument | null) {
      viewer.mnxDoc = next ?? document ?? null;
    },
    /** Follow somebody other than the player, who may be playing too; null, the player again. The lights are the only cursor
     *  there is then, so the page keeps with them whether or not they move. */
    lead(next: PageLead | null) {
      if (!next && !lead) return;
      lead = next;
      if (next && model) state = { ...withPlaybackOrdinal(state, model, next.ordinal), playing: true, highlight: next.highlight, maybe: next.maybe, unsure: next.unsure };
      else state = { ...state, playing: false, highlight: [], maybe: [], unsure: false };
      if (!next && heard) take(heard);
      else publish();
    },
    /** The beat of a take, and where they are by it, drawn on the page a frame at a time; null takes it off. */
    beat(beat: PageBeat | null) { viewer.showBeat(beat); },
    inspect(iteration: number) {
      state = inspectIteration(state, iteration);
      publish();
    },
    follow() {
      state = followPlayback(state);
      publish();
    },
    dispose() {
      player.stop();
      player.performance = null;
      state = initialPlaybackState();
      publish();
      player.removeEventListener('playback-state-changed', update);
      player.removeEventListener('loop-changed', loop);
      viewer.removeEventListener('note-selected', select);
      viewer.removeEventListener('position-selected', place);
      viewer.removeEventListener('transport-toggle', toggle);
      provider.clearCallbacks();
      host.removeEventListener('context-request', provider.onContextRequest);
      host.removeEventListener('context-provider', provider.onProviderRequest);
    },
  };
}
