# Playing along

Someone with the instrument in their hands plays, or plays along, and a cursor shows the place.
**Who plays, who listens and where they are** is one `FollowSession`
([src/elements/followSession.ts](../src/elements/followSession.ts)). It draws nothing. Two renderers draw it:

- **Page**, the engraved score (`<mnx-document-viewer>`), which is also where the score is read and edited;
- **Scroll**, `<mnx-play-along>` ([src/elements/PlayAlong.ts](../src/elements/PlayAlong.ts)): a few bars of tab at a
  time, moving under a cursor.

Studio has both on the piece page (below). Scroll has a page of its own too: `#/play` for the built-in passages or a file
from the device, and `#/play/<piece id>` for a piece as it was last saved
([apps/studio/src/PlayPage.ts](../apps/studio/src/PlayPage.ts)).

Scroll is not engraving: it draws on a 2D canvas, in its own look, at the screen's frame rate. No
golden covers it.

## Page and Scroll

The switch is in the piece's header. The last one used opens the next piece, whichever piece it is, on that browser
(`mnx-studio.mode`, still `edit` or `follow`).

- **They only draw.** The session is the piece page's and outlives a switch, so a performance goes on through one, as one
  recording. Leaving the piece, or another score, ends it.
- **Scroll lies over the score** (`mnx-score-frame`'s `cover` slot). The score and the editor stay as they
  were underneath, out of reach of keys and pointers.
- **The footer is the score's own `<mnx-player>`**, still in place, and it is what plays. So there is one
  place, one rate, one loop and one mix, whichever view is showing, and flipping while the music plays does not stop it.
- It is given **the page's own document**, so edits not saved yet are in it.
- The place is a place in the performance: on the second playing of a repeat, both views are on the second
  playing. Coming back from the bar it opened at leaves the cursor on its note; from another, the cursor goes there.
- Changing how you follow keeps the bar too. Each way but Keep up stops the music first, as somebody else is to play.
- Play or record opens beside Scroll too, in the left column. The other panels (Edit piece, Keys, Save) belong to the score, so opening one goes to Page.
- **The header is one header.** Nothing in it moves between the two. **View** opens the same settings card: the tick for a take, and the theme in both, the score's own settings on Page, and what is drawn over the strings in Scroll
  ([src/elements/playAlongRows.ts](../src/elements/playAlongRows.ts)). Zoom is the score's, so Scroll does not offer it.
- **What is said about whoever plays** (`<mnx-follow-panel>`: the tempos, and for the two tests below
  the words and buttons) is over the footer in both. While a take is recorded it is only
  the tempos, led by theirs against the target in words ("12% slow"), and whether they are on the beat: the score shows where they are. If five seconds pass without a sound, that is said in the place of their tempo.
- **Calibrate** is a row of the View card: in Scroll always, and on Page in Loopback.
- **Loopback and the simulated player are tests of the follower**, and a reader is not offered them (2027-01-01). With `mnx-studio.follow-tests` set to `on` in
  the browser's localStorage, as the smokes set it, View has a row for who plays. Without it one left on is not gone back to either.

### On the page

Keeping up is what the page does by itself, so there the session is not active. With anybody else playing (`followOnPage`):

- The notes, rests and words where they are light, and the page scrolls with them, as for the synth. `bindPlayback`'s `lead` takes the
  player's place in the viewer's `playbackState`.
- **Doubt is grey.** Unsure of the place, the lights are grey instead of coloured; another place they may be is lit grey too.
- **A take's beat** and the band where the player is are drawn over the score, as in Scroll ([targetOnPage.ts](../src/elements/targetOnPage.ts)). It moves every frame without the score being rendered again.
- A press on the page sends whoever plays to that bar, as the footer's bars do.

### One button

On a library piece the footer has one button, and beside it the name of what it will do that to. One thing is **loaded** at a time:

| Loaded | The button |
|---|---|
| **New take** | **Record**, in red, and **Stop** while it does |
| a take, an original recording or the synth | **Play**, then **Pause** |

Red is for recording and nothing else. Pressing the name opens **Play or record** ([PlayPanel.ts](../apps/studio/src/PlayPanel.ts)) in the left column, over the name itself, which
took the place of the Mix and Recordings panels: New take, then what there is to listen to, then what sounds along with it (the synth and the click, or a take's tick),
the parts and their instruments, and the master volume. Choosing what to load closes the panel and
starts nothing; levels and what sounds along leave it open.
The panel has the place of a YouTube video and the lyrics, never beside them, so **opening it stops what is playing or being recorded**: a take ends as by Stop, and is kept.
Play pressed with it open closes it, and waits for the video to be seen. On a phone the panel lies over the score.

- **A take that ends is loaded**, if it is long enough to keep, so the next press plays it, from where it began. Record again and New take go back to recording.
- **A take plays with the score** ([takeSync.ts](../src/follow/takeSync.ts)): its log says which beat was played when, so the cursor goes with it, at its own speed. It can begin
  at any bar. Where the follower went back, the longest stretch that only goes forward is used; where the piece's bars have changed since, the take sounds and the cursor stays.
- **The bar number goes back to the start**: of the loop if there is one, or of the take.
- A take is never remembered as the piece's source. Opening the piece loads what was last chosen of the rest.
- The player is told by its host (`Player.loaded`). A host that says nothing (`#/play`, the workbench) has Play, Stop and Record as buttons of their own.

### Record: one press, one take

**Record** starts a take from the bar the reader is at, or a loop's first, and while that goes on there are only
**Stop**, **Restart** where the name was, and the tick where Loop was. Nothing stays on afterwards. (It was a switch in the header, still lit after a take had ended, so the next press only
turned it off and it took two to record again.) In the session a take is the `microphone` mode: the host chooses it to start one, and
when the take ends, for whatever reason, the session asks the host for the mode there was before (`goHome`). It is never remembered.

- **Counted in** for a bar at the chosen tempo, with a tick, or before a pickup for the part of the bar it leaves out. The microphone is opened first and what it
  hears is dropped until just before the count is over, so neither the log nor the file has the count in it.
- **Restart** throws the take away and begins it again from where it began. For ten seconds **Undo** has it back.
- **After Stop** a strip over the footer says how long it was and how fast, with **Delete** (and Undo) and **Record again**, which begins where that take did. Playing it back is the footer's button.
  It stays until it is closed or there is another take (`FollowSession.over`).
- It stops by itself at the end of the piece, when the page is out of sight, and if the microphone is lost, and the strip says why.
- **The score is not edited while anybody but the tray plays** (`bindEditor`'s `playingAlong`), so a stray key cannot end or
  spoil a take. Between takes it can be. The editor's cursor is put away, and a key that would write says why it does not.
- **The loop and the rate are fixed during a take** (`FollowTray.lead.fixed`), so a performance is of the same bars at
  the same tempo throughout. Stopping frees them.
- A piece opened on Page opens to be read or edited, so nobody is playing along yet, whatever was chosen last. Opened in Scroll, the last choice holds.

### The footer

The session tells the player who is playing by setting `Player.follow` (`FollowTray`), and reads the place back from it.

| | Keep up | A take | Loopback | Simulated |
|---|---|---|---|---|
| Play | counts a bar in, from the start of the bar it is in | **Stop** and **Restart** instead | opens the microphone, then plays | the simulated player |
| Bar, beat, the bars | where the music is; a press goes there and counts in again | where the follower thinks you are; a press is a new start | where the sound is; the follower is not told of a press | where the follower thinks they are; a press sends the player |
| Rate | the speed; the label is the tempo it makes | the tempo you are going to play at; fixed while it listens | the speed | their tempo |
| Loop | as in the score, always counted in | only its bars are listened for, from the first; playing them again takes the cursor back; fixed while it listens | as in the score, not counted in | they start at its first bar |
| Recording | leads, if it is synced; no count-in | off | leads, heard by the microphone | off |
| Synth | on or off | off: it would be heard as you | on or off | the simulated player's notes |
| Click | on or off | a tick instead, if it is wanted | off: it would be heard as notes | off |

Which bar it is stands under the strings, so it is not said again. A simulated player or a microphone is described in the
bar with its buttons; anything else worth saying is laid over Scroll's music while it is so.

What is off keeps its place, says why, and is as it was on going back to Keep up. The sync bar is not offered.
`#/play` has the same header, and a footer of its own with no recordings and no mix panel.

### Moving

The bars in the footer, ← and → (a bar back or on), Home, and dragging the music all go to the
start of a bar. While it is dragged the footer is quiet and the bar it would start from is named; letting go
starts there, playing or not as before. The follower is never told, except with the microphone, where the
player is you and it is a new start.

## The parts

| Where | What |
|---|---|
| `src/follow/contract.ts` | What a follower is told (`Start`) and says back (`Estimate`) |
| `src/follow/trackingFollower.ts`, `tempoTracker.ts` | The follower the page uses: the model below, for any tempo, steered by a tempo measured by itself |
| `src/follow/playingTempo.ts` | How fast they have been playing, from the notes heard |
| `src/follow/follower.ts` | The model: a probability for every place in the score |
| `src/follow/noteJudge.ts` | Which written notes were heard or missed |
| `src/follow/scoreFollower.ts` | The two together, behind the contract |
| `src/follow/ending.ts` | Whether the piece is over |
| `src/follow/followerLink.ts`, `follower.worker.ts` | The same in a worker, which is how the page runs it |
| `src/elements/microphoneFollower.ts`, `src/follow/listener.worker.ts` | The follower with a microphone for ears |
| `src/elements/calibration.ts`, `src/follow/lag.ts`, `src/audio/tapOnsets.ts` | How late the synth is heard, or a tap, measured |
| `src/audio/noteOnsets.ts`, `clockMatch.ts` | Pitch strengths → notes that began; one clock read by another |
| `src/audio/flac.ts`, `src/follow/performanceLog.ts`, `src/storage/performanceOutbox.ts` | A performance: its file, the log in it, and its way to the library |
| `src/audio/native/microphone.ts`, `capture.worklet.js` | The microphone, as blocks of samples |
| `src/playalong/timeline.ts` | A document's notes on their strings along a line of quarter-note beats |
| `src/playalong/setup.ts` | The tuning and the capo |
| `src/playalong/words.ts` | What is sung, each time through its own verse |
| `src/playalong/fingering.ts` | A guess at the finger for each note the score does not finger |
| `src/playalong/layout.ts` | Where each beat sits as the music scrolls under a still cursor |
| `src/playalong/hand.ts` | How long each finger stays down, where it goes next, and each chord's shape |
| `src/playalong/motion.ts` | Estimates that jump about → one smooth cursor |
| `src/playalong/following.ts` | The cursor, and the notes heard and missed: what every view draws |
| `src/playalong/targetBeat.ts` | The beat of a take: when it leads, waits and comes back, and its ticks |
| `src/elements/targetOnPage.ts` | The same beat drawn on the page |
| `src/playalong/painter.ts`, `view.ts` | One frame; the canvas and its camera |
| `src/playalong/lit.ts` | What is written at a beat, for the page to light |
| `src/elements/followSession.ts` | Who plays, who listens, and what each control does |
| `src/elements/followOnPage.ts` | The page as a view of it |
| `src/playalong/keepUp.ts` | Where the footer is, as an estimate; and a synth of its own for calibration |
| `src/playalong/simulation.ts` | A simulated player, and the listener between them and the follower |

A place is a **beat**: quarter notes from the start of the *performance*, with repeats written
out, so a bar played twice is two places and its notes have two ids. Bars, counts, notes and rests
all come from the compiled performance the synth plays, which is why any time signature, a pickup
bar or a fermata needs no special case here.

## The contract

A follower is told the score, the bar play starts from and the target tempo, **once**. After that
it has only what it hears. It is never told of a pause, a jump or a tempo change: with a real
performer nobody could tell it, so a design that needed it would only work in the demo. That is
also why moving to another bar (above) moves whoever plays, and never the follower.

- `audioTime` is the moment an estimate describes. The view alone predicts from there to now; a
  follower that also adds its own delay moves the cursor early by that much.
- `waiting` (nothing played yet) is not `stopped`.
- Only the follower says a note was missed. The view never works it out from the cursor.
- Estimates carry several `places` when there is doubt. The cursor stays with its own place until
  another is clearly likelier for a moment, then fades across.

## Keep up

Nobody listens; the player keeps up with the footer, whether that is the synth or a synced recording. The synth counts in — a bar, or before a pickup the
part of the bar the pickup leaves out — and plays to the end at the chosen tempo, with the score's
own tempo changes scaled to match (`leadInRegion`). Pausing and playing again starts the bar again.
`playerEstimate` puts the footer's place as a follower would, an `Estimate` with one certain place, so the cursor is a sharp line exactly where the sound is and no note is ever marked.

## The follower

`Follower` keeps a probability for every place in the performance, for a player who is playing at one of
several tempos or has stopped. Every 50 ms the playing part moves on, a little of it stops, starts again,
goes back or goes on a bar, and what was heard reweights it: a due note heard sharpens it, a due note that
stays silent moves belief towards having stopped, and a rest costs nothing. How well it does on recordings
is in [experiments/performance-follower](../experiments/performance-follower/README.md).

- **Any tempo**: it believes in anything from a twentieth of the tempo it was told to three times it (`TrackingFollower`), so a rate left at the
  wrong setting does not lose the player. When they first set off it still thinks the tempo set the likeliest by far. `TempoTracker` steers it: it works out how fast they are playing from how far apart in the score each
  pair of pitches heard is, without knowing where they are. How this compares with three others, on recordings and on made-up players of every ability, is in
  [the same place](../experiments/performance-follower/README.md#four-followers-compared-2026-12-31).
- **Speed** is the average over the tempos it still believes in at each place, with the score's own tempo
  changes applied.
- **Setting off**: the first note is expected, so it is weighed more than later ones and is nearly always
  enough. By the time it is known, the player is ahead by the listening delay: the cursor hurries to them for
  half a second instead of easing, as it does after a stop. While it waits, the band already reaches as far ahead as they could
  have got unheard. The price is that a stray wrong note before playing sets it off early about one time in nine.
- **The end** is where the piece is over, not where a player who can't be placed is put. Nobody plays on past it,
  so belief that runs off it is belief that they have stopped, and from there the top is the likeliest next place.
  Without that, playing it again, trying other notes or playing at half speed could send the cursor to the last bar,
  where no written note is left to count against it, and leave it there. Going back to the top from the middle is
  followed too, but it can take a few bars.
- **The band** is where the player may be, not a margin round the cursor, and it widens a little with the
  age of what was last heard.
- **Heard and missed** come from `NoteJudge`. A heard note is matched to the written one of its pitch near
  where the player was when it sounded. A written note is missed only once a **later** one has been heard,
  because until then the player may simply have stopped before it. Going back makes the notes ahead
  undecided again; notes skipped by going on a bar are neither. It cannot tell a note the player left out
  from one the listener failed to hear.
- **Repeated music**: when neighbouring bars are the same, a move between them cannot be heard, and it is
  found only when the music next differs.

It runs in a worker (`FollowerLink`), so a long score never costs the picture a frame.

### Tempo

Under the music, whenever something listens, one scale shows the **song**'s tempo, the **target** (the song's at the rate chosen) and
how fast they are **playing**: over the last few beats (the dot), on average (the line), and the band between the slowest and the fastest tenth of the music (`PlayingTempo`).
All are quarter notes a minute at the opening tempo. It counts from when listening began, only notes that were heard, measured over a beat at a time or note to note
where that is longer. A wait of over eight seconds, four times longer than usual, is a stop and is left out; a shorter one counts as slow playing.

## Microphone

You play, and the follower finds you. A take (above) opens the microphone and tells the follower the score, the bar
and the tempo; after the count the target beat leads (below). How it listens is under Loopback, below.

- **The tick** ([src/audio/tick.ts](../src/audio/tick.ts)) is a few milliseconds of noise with no pitch. The mix's click is a beep: with 25 of them over
  a synthesised ukulele, as loud as it or at a third of that, the listener heard 16 or 12 notes that were not played; of the tick, none (`tick.test.ts`). That was not
  a real room. It always counts a take in, and goes on after that only if it is asked for (the metronome in the footer during a take, or under *While you record* in Play or record, or **Tick while recording** in View), with the target beat: silent
  while that waits, and back on the beat it comes back at. Without headphones it is in the recording too.

- Another bar is a **new start**: a new follower at that bar, waiting for its first note,
  with the microphone still open, and a target beat that waits until they are playing at the tempo, as there is no count. It is not news given to the one that is following.
- **A loop** is what there is to play: the follower is given only those bars (`barsOnly`), so the only place to go
  after the last is back to the first. It is chosen before the take, which starts from its first bar. Nobody counts the repeats.
- **The end** stops it too: five seconds after the last bar with nothing heard (`Ending`), and the next start is from the top. Until then it can be played again
  from anywhere. A long wait just before the last note can look the same, because a last note nobody heard does. A loop has no end, so it is listened to until it is stopped.
- **Stop** closes the microphone, as does leaving the piece. The cursor is left at the bar it had reached.
- Any stringed instrument the score names will do, from A1 to F♯6. **Ukulele picking** is a passage for a
  ukulele with a high G. The detector's settings were chosen on the synth, not on an instrument in a room.

### The target beat

A take is for playing at the tempo chosen, so a beat at that tempo leads it, from the end of the count ([targetBeat.ts](../src/playalong/targetBeat.ts)). It was asked for on
2027-01-02: following alone never encouraged anybody to keep a tempo, and playing along with the synth left behind whoever lost it. It is one mode, and the music being played is always the music shown.

| | The line | The band | The tick |
|---|---|---|---|
| **On the beat**: within half a beat | keeps the tempo | green, round the line | on |
| **Notes not heard** | keeps the tempo | goes back, paler, to the last note heard | on |
| **Off the beat** | keeps the tempo | amber, where they are, with a bar over the strings for the gap, and "ahead" or "behind" | on |
| **Lost**: stopped, or half a bar out (one beat at least, two at most) | fades | grey, where the follower has them, with "too fast" or "too slow" over it where that is why | quiet |
| **Playing again** | comes back at a bar line, marked beforehand | grey, with them | from that bar line |

- **The line is the beat, and the band is where they are.** The cursor, and so the camera, is the band's: by the beat's measure while it leads, the follower's while it waits.
- **The beat comes back to them, never they to it**: after about a bar at the tempo (within 10%), at the next bar line, where they are. Somebody who stays steadily behind it (within 5%)
  is met the same way without it going quiet.
- **A stop is no plucks at all.** A muffled note or a wrong one is struck all the same, so the listener says when anything was
  ([pluckDetector.ts](../src/audio/pluckDetector.ts)): with nothing struck for a beat after one note was due, and another due since, they have stopped. While something is
  struck, notes that are not made out are given four beats. In the owner's first take (2027-01-02, five minutes) no pluck was found in its three longest stops (5, 10 and 6 seconds),
  and 124 of its 499 plucks had no note made out. With made-up players a stop is seen 1.4 beats in rather than 2.4, and three beats of unheard notes silence the beat 7 times in 24 and not 22.
  A tick in the room is struck too, so what is struck at one is not counted.
- **Ahead of the beat, they may be letting it catch up**, so when they stop the band stands where they did until the line has come to it, and half a beat more.
- **Rushing is said.** In that take the beat waited for 200 of 303 seconds, for much of them because they played up to 60% too fast, and only the small figures said so. Their own tempo over a bar,
  12% from the one aimed for or more, is put into words at the band.
- **Silence is not lateness.** Only notes heard elsewhere move the band, and two
  have to agree. After a silence the follower can have drifted back, and said so of 38% of made-up players who were on the beat all along, so what was heard is first compared with what the beat had due.
- **The follower is not told of it**, and what it says is unchanged, as are the log's estimates; the cursor in the log is the one that was shown.
- Grey and not red, as red is the first finger's colour.
- The figures in `TARGET` were chosen on made-up players, and those for stops and rushing on one real take.

### Performances

What is played with the microphone on a library piece is saved to the library, if there are more than ten seconds from its first note
to its last. **Play or record** lists them under *Listen to*, after the original recordings ([OriginalRecordings.ts](../apps/studio/src/OriginalRecordings.ts)), to load, pin and delete. Each goes 30 days after it was
played unless it is pinned; unpinned, it has 30 days again. Passages, files from the device, Loopback and calibration are never saved.

- **One FLAC file**, mono, 16-bit, at the microphone's own rate, about 2 MB a minute. Browsers cannot write FLAC, so
  `FlacWriter` does, in the listener's worker. The samples are rounded to 16 bits *before* they are listened to, so the file is exactly what was heard.
- **The log is inside it** (`PerformanceLog`, in a block other players pass over): each start with its score, bar and tempo, every note heard and when the follower
  was told, how the two clocks moved, and where the cursor was. The notes the follower was given are there in full, because the page can hold edits
  that no saved version has. `hearAgain` gives a follower the same steps: the one that was there then (`where.build`) says exactly the same again.
  The notes are there twice, by the page's clock as the follower was given them (`steps`) and by the sound's own (`sounded`). The stars, and whether a take is long
  enough to keep, go by the second: the page's clock slips by seconds when the computer cannot listen as fast as they play, and even playing then looked uneven.
- **On its way**: put in this browser first (`PerformanceOutbox`) and taken out once the library has it; what could not be sent goes when studio
  next opens. It is kept when listening stops, so closing the page while still listening loses it. The sound stops being kept at 60 MB, about half an hour.
- **In the library**: the `performances` table and `performances/<owner>/<id>` in R2. Unlike a recording, the file belongs to one row and is really deleted with
  it. Nothing runs on a clock: an expired one is out of reach at once, and is cleared away when the owner next lists or saves one. `sync:library` leaves them where they were played.
- **To look into one**: `npm run performances -- --latest --piece <title> --out <dir outside the repo>` writes the sound and its log
  ([tools/performances.mjs](../tools/performances.mjs) says how to reach the library on this computer).

### Stars

From the press of Stop, the strip over the footer says that the take is being assessed, how far that has got (the follower has to go through it all again, which for five minutes
of playing takes about 15 seconds), and then how it went ([TakeResult.ts](../apps/studio/src/TakeResult.ts)); the same is under the take in **Play or record**.

What it says comes flow first and notes second (the owner, 2027-01-02). First how many of the bars were in time without a stop, and the longest run of them. Then every bar
in a strip: green in time, amber too fast (high) or too slow (low), grey stopped. Then one thing to practise, with a button that loads the synth, loops those bars and sets
that tempo. Then two ratings out of five, and the measurements behind them under **Details**. They are worked out in the browser
([src/follow/assessment.ts](../src/follow/assessment.ts), in a worker) from the notes in the take's log, by today's follower, and the library never holds
them: a better follower gives every old take its better stars. This browser remembers them until the build, the original or its sync changes.

The owner's directions (2026-12-31, 2027-01-01): "I'm ok with 5 stars being given to e.g 80% more detection to hide limitations of detection", and the
original recording taken to be played excellently, so that a tricky piece is known to be tricky.

- **Flow**: the share of bars, each time they were played, in time and without a stop. In time is within 12% of the tempo: their own usual one where that is as close to the one
  aimed for or where three bars in four keep to it, and else the one aimed for. So playing it all evenly at another tempo is said and costs nothing, and rushing half of it costs half.
  Where the original's sync stretches a bar, they may too. A bar is stopped in where they stopped on the way into it or inside it, or went back from it.
- **Notes**: the share of written notes heard, out of the share the same listener hears *of those same notes* in the piece's original recording, times one less the
  share of wrong notes. A note counts each time it is played. Overtones, and a note heard twice, are the listener's doing and not wrong notes.
- **How many stars** (`FLOW_STARS`, `NOTE_STARS`): five for flow from 0.9 and half a star less for every 0.1. Notes are stricter: the owner's first take had 70% heard where 80% is usual and 17% wrong, got 4.5 stars,
  and should have had "more like 3 or 3.5". The six recordings of `experiments/performance-follower/` still get five for both as played, and with a fifth of their notes left out 3 to 3.5 for notes and 4.5 to 5 for flow (`scoring.ts` there measures it again). Two of them are heard
  so much less well than 80% that, with no original to go by, they would get about 2.5 and 3.5 for notes.
- **Caps on notes**: no more than 3.5 with two stops or more, and one in every eight bars or oftener; no more than 3 with over a quarter of it wrong. Details says so when it happens.
- **Next** (`advise`): the worst passage of up to four bars together, never both rushed and dragged. What was rushed is to be played at the tempo aimed for, and the rest as slowly as
  it was played, between 75% and 90% of that. Where all went well, all of it a little faster.
- **About**: with no original heard, 80% of the notes is taken to be usual, and the rating says "about". So it does where under half of the score is heard in the
  original: that is another arrangement, or a sync that is out.
- **No stars** for fewer than 24 notes, or where over 60% of what was heard is wrong: that is another piece. Flow needs four bars that can be judged.
- Tempo and timing are said and not rated. There are no stars for the notes of a single bar: in good playing of one piece
  the listener missed most of the notes in three bars of ten.

What the listener hears in an original (`recording_notes`) is kept in the library, being slow to work out. For sound the library holds, studio listens the
first time the panel has something to judge. It cannot hear YouTube's, so those wait for the operator: `npm run originals -- --list`, then `--piece <title>` or `--all`
([tools/originals.ts](../tools/originals.ts)). Raise `EARS` ([src/follow/ears.ts](../src/follow/ears.ts)) when the listener changes, and all are listened to again.

## Loopback

The synth plays aloud, the microphone hears it, and the follower chases it by ear. It is a test of the
listening: the page knows where the synth is, so it can say how far off the follower is, and mark the true
place. That goes to the screen only. The follower gets the score, the bar and the tempo when listening
starts, and nothing after, so another bar, a pause or another tempo are things it has to notice.

The sound is the footer's, not counted in, because a click would be heard as a note.
Listening starts with Play and goes on through a pause. It ends with **Stop listening**, at the end of the
piece, with another mode or score, or when the page is out of sight.

1. `capture.worklet.js` passes blocks of samples straight to a worker. The browser is asked not to cancel
   echo, reduce noise or change the level: each is made for speech, and the first would remove the synth.
2. The worker runs JIT-MPE, as [`@effetune/dsp`](https://github.com/Frieve-A/effetune) packages it (a variant
   of the published model). Every 20 ms it says how likely each pitch is to be sounding, and how loud. It is
   about 8 MB, fetched when listening starts and not before. It is not in the audio worklet, where it would
   hold up the synth.
3. `OnsetDetector` turns that into notes. It decides about 0.1 s after a note begins.
4. `ClockMatch` puts the microphone's clock on the page's, from when blocks arrive. It takes the usual
   difference over a few seconds, not the least: an audio thread that was held up catches up in a burst, and its
   clock is then briefly ahead of the truth. What the browser says of the microphone's own delay is taken off.
   A delay it does not know of shows as a steady lag, which is what calibration is for.

On seven scores rendered by the synth, the detector finds 96% of notes in time and pitch, and 94% of what it
reports is right; put through a simulated small speaker and room, 96% and 93%. The follower then keeps the
cursor within 0.1 s for 95% of the time. The settings were chosen on those same scores, and a real room is
harder. If nothing is heard after three seconds of playing, the page says so.

### Calibration

Speakers and microphones are often slower than the browser says, and the true place then sits steadily ahead
of the cursor and its band. **Calibrate** plays a passage for ten seconds and compares when each note should
have sounded with when it was heard. The usual difference is remembered with the page's other settings in
that browser, and is wrong again after a change of speakers or microphone.

The lag is taken off the times of the notes as they are heard, so the estimate describes the right moment and
the view carries all of it forward: the cursor and both ends of the band. The band is not widened, because
a steady lag is not doubt. It is never adjusted while playing, which would hide the follower's own errors.
The follower gets one fixed number about the equipment, not where the synth is.

That number includes the speakers' delay as well as the microphone's. Someone playing an instrument has no
speakers in the way, so outside Loopback **Calibrate** measures the microphone alone: tap any key ten times. The browser says when
each key went down and `TapDetector` when it was heard, which leaves the microphone's delay, and the
few milliseconds a keyboard takes. The two numbers are kept apart.
It moves the cursor and what is lit by that much and nothing else: which notes are heard, and where in the score
they put the player, come from the times between them. A few hundredths of a second cannot be seen, so it is
worth doing for a microphone that is slow (Bluetooth, for one), and nothing asks for it.

## The simulated player

For judging the follower and the feel of doubt, stops and jumps before a microphone is involved. The
simulated player speeds up, hesitates, plays wrong notes, stops and goes back. `Rehearsal` tells the
follower what a listener would: pitches and times, 0.4 s late, with a tenth of the notes never heard. So
some notes are marked missed that the player did play. The synth sounds the notes, but nothing listens to it.

## What it shows

A note's **shape** is its voice, by the document's own order: circle, square, pentagon, hexagon (a
fifth voice would share the hexagon). Every note shows its fret, also where
it repeats the one before. These are fixed; the rest the player can switch off, and the choices are remembered.

A note's **trail** is as long as the note is written, so it can stop before the string is played again. The next finger's
track can start over the end of it, in its own colour: that finger is going down early. Trails that rang on until
the next note, with no track over them, were tried on 2026-12-30 and taken out again: the written lengths are the right ones to show.

- **Colour**: notes, ringing and tracks by left-hand finger, with open strings grey; otherwise everything is ink.
  The key is a small hand before the first bar, which scrolls away with it and says which fingers are guessed. Its
  thumb is purple, the colour of a note the score asks the thumb to hold over the neck; no guess ever does.
- **Right fingers**: a small number above left of the note for the finger that plucks it, 1 for the index
  finger and T for the thumb; bold where the score writes it, light where guessed. The left hand has no
  numbers there, because the colours and chord boxes already show it.
- **Finger tracks**: a pale line where a finger is down and its string silent, a diagonal where it
  changes string, a pale block for a barre.
- **Chord boxes**: the shape under each chord name, above its bar. The box lies on its side so that its
  strings are in the order of the tab below it. Each column has its fret number, and the nut is drawn when
  the shape fits in frets 1 to 4. A dashed finger joins later. It is
  worked out from the notes played, so it can be less than the full chord. A view too low to hold the
  boxes leaves them out.

- **Capo and tuning**: always shown, in the top left corner at whatever bar the piece is opened ("Capo 3 · DADGAD"), by the tuning's name where it has
  one. Nothing is said of standard tuning without a capo. Where the strings begin, each has the note it is tuned to, without the capo,
  bold where a guitar in standard tuning has another. Where there is no room for both in the corner, the capo is kept.
- **Lyrics**: the verse this time through sings, under the count, with the syllable being sung in bold. It is the verse the page
  lights (`PerformedEntry.verse`), so a time through with no verse of its own has no words. They come from the part that is drawn, or the first
  that has any. The line is there only when the piece has words, and in a view too low for it is left out after the chord boxes.

Tracks and boxes come from `leftHand`, which only knows the finger on each note. It puts a finger down
at the start of its chord unless its string or the hand is needed elsewhere first, and lifts it when
the chord ends or it is needed again. So they are as good as the fingering they are drawn from.

## Fingers

`guessFingers` finds the cheapest way through the piece for each hand separately, one onset at a time.
The left hand pays for shifting, stretching, laying a finger flat and taking a finger off a note that
should still ring. It pays most for using one finger in two places within a chord, so it holds one
shape while the notes come one by one; a chord lasts to the next chord symbol or bar line. The right hand pays for reaching away from its usual string and for the same
finger twice in quick succession. Five strings or more at once is a strum, and gets no fingers.

- A finger the score writes is a fact: it is kept, and the guess for the notes around it fits it.
- A guess is made when the page opens and lives only in the timeline. **Nothing writes one into the
  document**, so it cannot be saved or mistaken for the arranger's.
- An MNX note holds one hand's finger, so a score often writes one hand and leaves the other to guess.
- The thumb over the neck is never guessed. A shape no hand reaches gets no finger.

On the four built-in passages, whose fingers were set by hand, it agrees on 178 of 186 held notes and
258 of 288 plucked ones, counting both passes. The costs were tuned on those same passages, so this
says it is sensible, not how it does on other music. Most left-hand differences are
the third finger where the hand-set one is the fourth; the right-hand ones are mostly strict alternation
on a melody run.

**Timing is all below the strings.** The first beat of a bar reads bar.beat (`0.1` is a pickup's first beat, `12.1` the
twelfth bar's) and the others their beat alone. Under that, where they change, are the time signature and the
tempo play is set to, and which time through a repeated bar is. A tempo that has no room, as after a short pickup,
stands past the next time signature. A bar line is solid, thick and stands out past the strings; a beat is a
faint dotted line. Above the strings are only the section, the chords and their boxes.

## Techniques

Drawn from `_x.mnxLab`'s `technique`, and always shown.

- **Bend**: the ringing itself rises and falls when the string is pushed and let go, with an arrow and the
  distance in tones (½, full, 1½) at each peak. Straight up from the note means bent before it is plucked.
- **Vibrato**: the ringing shakes. **Slide**: a slanted line between the notes, or a short one where it comes from or
  goes nowhere. **Hammer-on, pull-off**: an arc with H or P; a slide with an arc is not plucked again.
- **Harmonic**: the fret to touch between angle brackets, with A.H., P.H., T.H. where it is not a natural one.
- **Roll**: a wave before the chord, with an arrow to the string it ends on: up is from the lowest string, a downward stroke of the hand. A **strum** (Guitar Pro's brush) is the same with a straight line for the wave, and quicker. The synth spreads
  the notes out, and a follower listens for them so (`rolled`), but they are drawn together, and neither divide the beat nor change the fingering.
- **Palm mute**: P.M. above the strings, with a dashed line as far as it lasts, for each voice.
- **Grace note**: smaller, moved left where it would touch the note it leans on, so it can be read. It is the
  one mark not exactly at its time. Its plucking finger is under it. One with nothing before it to take its time from
  (the first note of the piece, after a rest, or as a repeat comes round) is not sounded by the synth, and is drawn all the same (`early`).

Rendered by the synth, the listener hears nearly all of these at the written pitch, harmonics at the pitch they sound.
Two it cannot: a string bent before it is plucked starts at the bent pitch, so that is the pitch to listen for
(`midi`); and grace notes are too short and dead notes have no pitch, so they are `faint`: hearing one
helps, but not hearing one says nothing and is never a miss.

## Not drawn yet

Fretted notes with no finger
are drawn in the ink colour. Only the first part with
declared strings is shown. The page also has these, and Scroll does not: the bracket that says not to roll a chord, the held fret of an
artificial harmonic, fermatas, dynamics and hairpins, written directions, swing, and the staff's accents and staccato.

Left out on purpose: repeat signs, endings and jumps, because the music is written out; ties, because one stroke is one note; a rest in
one voice while another plays; and stems and beams, because the spacing and the count give the rhythm.
