# Player element and host wiring

Implementation loop, player campaign item 7. `<mnx-player>` is registered by both
embed formats and `mnx-lab/elements`. It consumes item 5's exact `Performance` and
uses item 6's transport, and plays on the synth ([player synth](player-synth.md)). There is
no backend service. It does not own the viewer's context or the editor selection.

The element supplies Play/Pause, Stop, a rail over the written bars, rate
(0.25×–2× in 0.05 steps), and master volume. API ordinals and `at=` links are
zero-based. The position readout prints the bar and its visit as the lyric text names
them — `9.2` is the second visit to bar 9, counted by `occurrence` — then the beat with
its written fraction: `9.2 · beat 1½`. The dot only ever separates bar from visit, so a
lyric line `9.2|` and the tray agree at a glance (until 2026-10-18 the tray printed
`9.1.4` for bar 9 beat 1.4, which read as a visit). A fraction finer than a 32nd of a
beat prints as its whole beat, so a running playhead reads `beat 3` rather than ticking.
**Not playing, the readout names the editor cursor, not the playhead** (`cursorPlace`, fed
by `CursorPlayback.place`): the cursor is an exact place in the score, while a playhead
read back from a recording's clock only lands near the note it was parked on — so the
note at beat 3½ read `beat 3` under a YouTube recording until 2026-10-18.
An explicit hold/grace label follows when the playhead is inside one. The readout uses a
pure helper, including inherited meter and authored bar numbers; it is not an incessant
live-region announcement; its accessible name carries the full label, `pass 2 of 6`
included.

**The rail** (locked on the *Playback Tray* canvas, 2026-09-13) replaces the range slider:
one column per written bar, one lane per visit to it, so the rail reads left to right like
the page and a repeated bar stacks its passes. The lit lane is the playhead, played lanes
carry the accent dimmed into the ground, and a click on any lane seeks to that visit —
which is what the pass menu and, before it, the performed-order table were for. Hovering
or focusing a lane shows its card: `Verse · # 10 · pass 1 of 2`. Lanes are keyed on the
visit's `occurrence`, which counts from 1 and never repeats; the strain `iteration` resets
when a jump fires, so a D.S. return would otherwise read `pass 2 of 2` twice. Under a jump
a column simply gains lanes, and a lane reached by the jump carries a thin inner outline;
a bar the walk never reaches keeps its column, empty; a visit that covers part of a bar
(a jump or Fine mid-bar) draws a shorter lane when the host supplies `writtenBarDurations`.
Section labels come from the global measures' `section` labels, with a hairline at each
section's first bar.
The lane column's height follows the piece's deepest stack of visits — 6px per lane plus
2px gaps, from 14px for a piece without repeats up to a 38px cap (five passes) — so the
tray thickens only when the piece demands it; past the cap the lanes share the height and
the hover card carries the count. Below 600px of player (780px when the tray also
carries a Source or Sound select or the bar toggle) the tray stacks to two lines: the rail on
top, full width and without labels, then the transport, readout and settings on one line;
at 340px the rate drops its glyph and the play button its extra size so that line holds at 320.

Rate and volume are value buttons — a glyph and the current value — and each
control opens in an overlay above the tray: rate has preset chips (`0.25×` … `2×`, or the
backend's own discrete rates) and the fine slider; volume has a mute toggle and the slider.
The overlays close on click-away or Escape. **Space plays or pauses** whenever focus is inside the
player — after a click on the rail (it takes focus), in the sync bar, or on any tray button — except
in a text field. It overrides a focused button's own Space activation on purpose (Enter still presses
the button). Focus in the SCORE plays too, by the same rule and for the same reason: the viewer
reports the keystroke as `transport-toggle` — the two-finger tap's event — and the host calls
`toggle()`. The two scopes are disjoint, so nothing fires twice, and the editor keeps `N` for
note entry rather than Space (`src/edit/keymap.ts`). The Source select (and the host's
`source-tools` slot beside it) shows unless `sourceControl = false`; studio chooses what
plays in its Play or record panel and calls `selectSource()`, which behaves the same either way. A host
with such a panel sets `loaded = { name, detail, record, open, busy? }`: the tray then has one button, which plays
what is loaded or, with `record`, fires `record` for the host to start a take, and the volume field gives way to
the name beside it, whose click fires `loaded-toggle`. `loaded-start` says it was pressed, or Space, to start, before it does, and its `waitUntil(promise)` has it wait. The
host's Master drives `setMasterVolume()` / `toggleMasterMute()` and follows `volume-changed`.

## The part mix

`partMix` (src/audio/partMix.ts) is a per-part level, mute and instrument keyed by part
index, beneath the master volume: the tray's volume stays the whole mix, a part's level sits
under it. The part router turns it into the synth's channel strips and instruments
(player-synth.md); a change reconfigures the host in place and never pauses. A part with no
entry plays at full level on its default instrument (the guitar for a part with strings,
the kit for percussion, Basic keys otherwise). Synth only — a recording has no parts
(`capabilities.parts`), so a host disables its mix controls while one plays. Hiding a part
from the score is the viewer's `hiddenParts`, and never silences it.

## Public contract

- `performance: Performance | null`, `documentId: string`, and optional
  `document: MnxStructure` (meter/bar-number formatting). A new performance for the **same**
  `documentId` is an edit and keeps the session (below); a new `documentId`, a performance
  appearing or vanishing dispose the old session before installing a new one.
- `play(): Promise<void>`, `pause()`, `stop()`, `seek(ordinal, metricOffset?): boolean`,
  `setLoop(region?)`, plus read-only `position` and `snapshot`. Seek selects a BEAT of
  that performed measure — `metricOffset` is where in the written bar to land, clamped
  to the visit's own `from…until` so a mid-bar segno cannot be seeked outside of.
  Omitted, it selects the measure's start, which is what every seek did before presses
  began naming the moment they landed on. An absent ordinal returns false. Natural completion can
  be restarted with Play.
- **The loop** ([studio-player-practice](../roadmap/inprogress/studio-player-practice.md)):
  `setLoopBars(bars | null)` and `toggleLoop()` loop whole performed bars `{first, last}`;
  `loop` reads them back. `loopCandidate` is what the Loop field takes while not playing — a
  host's editor sets it from `CursorPlayback.range`. `setPracticeOptions(options)` /
  `practiceOptions` (`audio/practice.ts`): count-in, repeats, then, gap, trainer, click. The
  player announces the loop as `loop-changed` `{documentId, loop: LoopMark | null}`, which
  `bindPlayback` (and the workbench) put on the playback state for the score's marker.
  With a loop set, `play()` starts at its first bar (the repeat count carries on), except in
  the run-out after it. `setLoop(region?)` remains the raw transport seam.
- `playback-state-changed` carries `{documentId, ordinal, highlight, playing}`;
  highlights are `{noteKey, ordinal}`. Most are written occurrences — one per visit to
  a note. RESTS are in the list too and are not: a rest sounds nothing, so it is absent
  from the compiled performance, and the player intersects the written position it
  already reports with the document's rests (`model/restSpans.ts`) so the playhead can
  stand in a silence. A rest's key is the one the layouts stamp on its glyph, so the
  same paint lights it, in its own voice's colour. The TAB staff draws no rest by
  convention, so it would have nothing to light: the layout puts an invisible pill on
  its centre band spanning the rest's duration, drawn hollow and dashed by the viewer's
  stylesheet only while the playhead is inside it. The pill carries `data-playback-id`
  rather than `data-source-id` — it exists for the playhead alone — and is emitted
  under `durationSpans`, the flag the viewer passes and the goldens never do, so the
  committed engraving is untouched. Selection and clicks use a second mark beside it:
  an invisible target where the rest's digit would stand, carrying the rest's
  `data-source-id` ([core-tab-rest-targets](../roadmap/complete/core-tab-rest-targets.md)).
  Rests inside a tuplet are lit too, each under its own container-indexed key.
  Identical context updates
  are suppressed. `seek`, `onset` and `bar` are bubbling, composed events;
  onsets include the transport's scheduled audio time and written occurrence id.
- `follow: FollowTray | null` — somebody is playing along ([play-along.md](play-along.md), The footer): plays are counted in or must not be, and another player may have the transport's place. Null
  everywhere else.
- `partMix` — the per-part mix above.
- The synth gets ready as the performance arrives (player-synth.md, Ready before play): its
  context starts suspended, and Play resumes it. Errors appear in an alert. Rate and volume
  are the only localStorage preferences. Volume is a smoothed master gain after the synth,
  independent of note velocities. Importing or constructing the player creates no audio.
- Disconnect invalidates callbacks, clears live state and disposes the synth and its
  context. Reconnection installs a fresh transport; it never resumes itself.

## An edit keeps the session

[core-player-live-edit](../roadmap/complete/core-player-live-edit.md). Every edit hands the
player a new performance. Until 2026-09-19 that took the same path as opening another file:
the session was disposed and a fresh one started on the synth — the AudioContext closed, the
audio element or YouTube iframe removed, the source silently
reset. Now the player tells an edit (same `documentId`) from a new document and, for an edit,
keeps the session and hands the live backend the performance in place.

**A host must not stop it on the host's side either.** Only `playbackHost.ts` was converted
in 2026-09-19; the workbench's scenario page kept its own pre-item-22 path and went on
calling `stop()` and nulling the ordinal on every keystroke, so a workbench edit silently
ended playback. It was also self-defeating: the stop published its own frame after the clear
and put the ordinal straight back, so the state that path asked for never survived its own
call. Fixed 2026-09-20 — both shells now re-resolve the ordinal and leave the transport
alone.

The backends:

- `RecordingBackend.replacePerformance` rebuilds the written index and swaps the sync map.
  The media port is untouched and position is media time, so nothing moves. The player
  derives the sync again against the bars as they are now — the sync bar's live segments,
  the stored segments, or an imported sync's tuples — as the factory does on first
  selection, and emits `sync-refresh` when the stored tuples no longer match.
- `HostBackend.replacePerformance` rebuilds the transport (pure derivation) and derives the
  stream and setup again, keeping the synth and its context. The place carries over by score position,
  bar and offset, and the state with it: playing plays on, paused stays. A place the new
  performance no longer has, or a stopped transport, starts at the beginning, stopped. The
  backend does not carry a loop; the player sets its loop again on the new transport.
- The session's factory reads the player's performance when it is called, so a later
  source change sees the score as it is now. Source, rate, volume, sync mode and live
  segments are untouched.

The playback host (`bindPlayback`'s `setDocument`) makes the same distinction: an edit no
longer stops the player or nulls its performance, and re-derives the playback ordinal's
iteration against the new traversal.

## A plain-DOM host

```js
// ESM artifact; the IIFE exposes the same exports on window.MnxLab.
import { bindPlayback } from './mnx-lab.esm.js';
const playback = bindPlayback(commonAncestor, viewer, player);
playback.setDocument({ id: 'score', name: 'Study', lastUpdated: 0, mnxJson });
// Explicit inspection keeps its own identity while sound continues:
playback.inspect(2);
playback.follow();
// On document replacement, call setDocument again. On host teardown:
playback.dispose();
```

`bindPlayback` creates a `ContextProvider` on the supplied common ancestor and wires
sibling events. Its public provider subscription also handles an already-connected
viewer, which emitted its initial context request before the host installed the
provider. Disposal removes its event listeners and subscriptions. Both `embed.html`
and `apps/viewer-embedded/` demonstrate this wiring without workbench/edit imports.

The helper stops playback and clears context before compiling a replacement document.
It preserves inspection preference, not old ordinals or highlights. The workbench
performs the same lifecycle when an edit creates a new score revision. Stale asynchronous
player callbacks cannot stamp a replacement document.

Noteheads and fret numbers have forgiving invisible pointer targets: 22 screen
pixels from the note centre for touch, 6 for a mouse or pen, with the nearest note
winning where targets overlap. The drawn ink remains clickable at larger zoom.
Distant whitespace does not select a note; the editor's empty-cell placement
continues to handle it. The engraving and exported SVG are unchanged.

A viewer `note-selected` event maps its key to performed candidates using item 2's
`chooseScoreOrdinal`. Clicks keep the displayed iteration and choose its nearest
visit; repeated clicks keep that visit. An ending absent on the displayed iteration
falls back to its first visit. An explicit unrolled occurrence selects that visit. This seeks
playback to the pressed note's own BEAT within that visit, not to the bar's first —
landing on the barline reads as the scrubber ignoring a press that was already inside
the bar it is playing. A press that is not on a note seeks the same way through
`position-selected`, whose `columnKey` names the nearest drawn moment: that is how a
press on a REST seeks, since a rest is not in the layout's activation index and never
becomes a `note-selected` at all. Both paths resolve the beat through one helper,
`elements/scoreSeek.ts`. Neither ever programmatically changes editor selection; the
editor's own response to a user's click remains independent.

## Written view and review

The viewer consumes the ancestor's context. Playback ink uses `--mnx-playback`, with
a default blue from `light-dark()`, alongside the selection's enclosure/accent.
Playback changes toggle ink classes rather than recomputing layout. A repaint for
view, width, document or verse reapplies those classes. This works in notation, tab
and combined views.

Two things ride on that paint (`src/engine/render/playbackInk.ts`):

- **One colour per voice.** Every lit node carries `data-playback-voice`, the note's
  sequence index within its staff (1-based, cycling past four). Voice 1 is
  `--mnx-playback`; voices 2–4 default to green, amber and magenta at the same
  lightness and chroma, overridable with `--mnx-playback-2` … `-4`. A single-voice
  part therefore looks as it always did.
- **A fret mask as long as its note.** On a tab staff the digit's paper mask is the
  lamp: the paint stretches it to the note's release, tinted with the voice colour,
  and the digit sits on it in full colour. The layout records where each mask's note
  ends only when asked (`durationSpans`, which the viewer sets and the goldens never
  do — `RectPrim.spanEndX`, emitted as `data-span-end` in px); the paint stashes the
  emitter's geometry on the element and restores it when the note stops. A held bass
  under a moving melody shows each string's own length. The stretched mask is padded
  (0.3× its height on the left, 0.1× above and below — enough that a chord's masks on
  adjacent strings meet, an accepted trade), and its tint is stronger on dark paper
  (40%) than on white (22%), where a lighter mix already reads.
- **The word being sung.** A lyric syllable is named for the playhead by its event's
  first note key (`TextPrim.playbackId`, `data-playback-id`, again only under
  `durationSpans`; in the unrolled view the key is occurrence-qualified where the
  syllable is collected, since syllables are emitted after `qualifyMeasure` has run).
  While that note sounds the paint puts a lamp behind the word — a rounded rect
  measured from the drawn text, in the fret mask's tint — and removes it after; the
  word keeps its ink. Of stacked verses, the one the pass sings lights — a visit sings
  its `verse` (`verseForPass`, the viewer's `selectedVerse`; syllables carry
  `data-lyric-line` beside their key). The verse is one past the bar's previous visit's,
  so it keeps counting through a D.S. return; a visit with no row of that number sings
  nothing (`selectedVerse = ''`) — since 2026-10-18 it no longer borrows the first.
  That is the whole rule: lyric ink lights only on the pass's row, and nothing guesses
  what another row "really" means. A sounding note with no word on that row lights its
  EMPTY place there instead (`rect.lyric-gap`, laid out on each verse row a note has no
  word on, only where its staff carries words in that system), so the eye can ride the
  row up to where the words come in.
  `revealOccurrence({noteKey, ordinal})` is public; it shares the
selection reveal's scroll calculation but never changes selection. Follow controls
viewer reveal and verse choice; inspection retains its separate value.

The scenario page mounts controls/table at the top of its existing side panel,
beside the engraving. It does not add an editor tray command or overlay the score.
`#/scenario/<id>?at=<ordinal>` seeks without autoplay; query
parameter order does not matter. An explicit later `at` navigation seeks again;
edits do not reuse an already-consumed old route ordinal.

The static `/verify` performance review generator embeds a self-contained player
bundle, the exact presented performance JSON and document formatting data. Listen
highlights the committed SVG projections and supports click-to-seek and optional
Follow. Starting another review player pauses the previous one. Receipt hashes and
MIDI downloads retain the original evidence contract; sound is not an approval.

## Proof

- Pure formatting tests and the element census pin registration on both build faces.
- `npm run smoke:embed` now exercises **both ESM and IIFE**: live playback, sibling
  context, inspection/Follow, repeated-click candidates, all three views, distinct
  selected/playback ink, stable SVG on clock ticks, public reveal, pause/rate,
  replacement and disposal.
- `npm run smoke:player` builds the workbench/review artifact and checks ordinal
  routing (including reordered parameters and later same-score navigation), unchanged
  editor selection, an actual edit stopping playback, a timed D.S. return, and Listen
  highlighting on the static review page.
- `smoke:synth-host` plays through the synth's worklet (player-synth.md). `smoke:lib`
  remains Node-safe.
- Existing engraving and performance goldens remain unchanged. The 32-scenario
  performance/MIDI batch still awaits human review in the standing verification ledger.


## Unrolled presentation

The viewer now accepts `unrolled` independently of its notation/tab/both view.
Occurrence click events add `ordinal` while retaining the written `noteId`;
the host seeks that exact visit. `revealOccurrence` and playback paint address
only that occurrence when unrolled, and reject excluded partial-bar ink.
See [the unrolled contract](player-unrolled.md).

Recorded audio sources, musical-position handoffs, media delivery and the common
`playback` snapshot are documented in [player-recordings.md](player-recordings.md).
The rail seeks performed visits in either backend.
