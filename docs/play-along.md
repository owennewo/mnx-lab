# Playing along

`<mnx-play-along>` ([src/elements/PlayAlong.ts](../src/elements/PlayAlong.ts)) is the second
renderer: a few bars of tab at a time and a moving cursor, for someone with the instrument in
their hands. Studio shows it as **Follow** on the piece page (below), and on a page of its own:
`#/play` for the built-in passages or a file from the device, and `#/play/<piece id>` for a piece
as it was last saved ([apps/studio/src/PlayPage.ts](../apps/studio/src/PlayPage.ts)). The engraved score, and
everything that edits, stays with `<mnx-document-viewer>`; the two share the document and the
compiled performance and nothing else.

It is not engraving: it draws on a 2D canvas, in its own look, at the screen's frame rate. No
golden covers it.

## Edit and Follow

The piece page has a switch between the two renderers (**Score** and **Follow** on a device that
only plays). The last one used opens the next piece, whichever piece it is, on that browser
(`mnx-studio.mode`).

- **Follow lies over the score** (`mnx-score-frame`'s `cover` slot). The score and the editor stay as they
  were underneath, out of reach of keys and pointers. The player's footer, a recording's video and the Mix and
  recordings panels stay in reach. The lyrics are put away.
- **One player is under both** (`<mnx-player>`, given to Follow as `player`), so music goes on playing across the
  switch in Keep up. Entering one of the other ways pauses it.
- It is given **the page's own document**, so edits not saved yet are in it.
- **The bar goes both ways**, as a place in the performance: on the second playing of a repeat,
  Follow opens on the second playing. Coming back from the bar it opened at leaves the cursor on its
  note; from another, the cursor goes to that bar's first note.
- Changing how you follow keeps the bar too.
- Edit piece, Keys and Save belong to the score, so opening one from Follow goes to Edit.

### The footer in Follow

| Control | Keep up | Microphone |
|---|---|---|
| Play | Counts in from the start of the bar, then plays | Listen, and stop listening |
| Bar, beat and rail | Where the music is; a press goes there, counted in again if playing | Where you are heard to be; a press is a new start there |
| Speed | The speed played, with the bpm it comes to | The tempo you mean to play at; another is a new start |
| Loop | Goes round, with its count-in, repeats and speed trainer | Only its bars are listened for, so playing them again goes back to the first. The options do nothing |
| Synth, recordings, click | Sound as in Edit | Off, because the microphone would hear them |

- **A recording is not counted in**: it starts at the bar, and plays its own opening before the first one. The bpm is
  what the recording takes the piece at, from its length between the first bar and the last.
- **With a loop on**, the loop's own count-in setting is what counts.
- Loopback and Simulated use the footer as Microphone does, without the loop, which they cannot play.
- Previous and next bar are beside the status, because a bar on the rail is small on a phone. The arrow keys do the same.
- In the ways other than Keep up, `<mnx-play-along>` is the player's `performer` (`PlayerPerformer` in
  [Player.ts](../src/elements/Player.ts)): the player makes no sound, its controls work the performer, and its
  readout shows the performer's place.
- `#/play` has no `<mnx-player>` under it, so it keeps a small row of controls of its own and its own synth (`KeepUp`).

## The parts

| Where | What |
|---|---|
| `src/follow/contract.ts` | What a follower is told (`Start`) and says back (`Estimate`) |
| `src/follow/follower.ts` | The model: a probability for every place in the score |
| `src/follow/noteJudge.ts` | Which written notes were heard or missed |
| `src/follow/scoreFollower.ts` | The two together, behind the contract |
| `src/follow/followerLink.ts`, `follower.worker.ts` | The same in a worker, which is how the page runs it |
| `src/elements/microphoneFollower.ts`, `src/follow/listener.worker.ts` | The follower with a microphone for ears |
| `src/elements/calibration.ts`, `src/follow/lag.ts`, `src/audio/tapOnsets.ts` | How late the synth is heard, or a tap, measured |
| `src/audio/noteOnsets.ts`, `clockMatch.ts` | Pitch strengths → notes that began; one clock read by another |
| `src/audio/native/microphone.ts`, `capture.worklet.js` | The microphone, as blocks of samples |
| `src/playalong/timeline.ts` | A document's notes on their strings along a line of quarter-note beats |
| `src/playalong/fingering.ts` | A guess at the finger for each note the score does not finger |
| `src/playalong/layout.ts` | Where each beat sits as the music scrolls under a still cursor |
| `src/playalong/hand.ts` | How long each finger stays down, where it goes next, and each chord's shape |
| `src/playalong/motion.ts` | Estimates that jump about → one smooth cursor |
| `src/playalong/painter.ts`, `view.ts` | One frame; the canvas, its marks and its camera |
| `src/playalong/keepUp.ts` | Keep up: the synth leads and says where it is |
| `src/playalong/simulation.ts` | A simulated player, and the listener between them and the follower |

A place is a **beat**: quarter notes from the start of the *performance*, with repeats written
out, so a bar played twice is two places and its notes have two ids. Bars, counts, notes and rests
all come from the compiled performance the synth plays, which is why any time signature, a pickup
bar or a fermata needs no special case here.

## The contract

A follower is told the score, the bar play starts from and the target tempo, **once**. After that
it has only what it hears. It is never told of a pause, a jump or a tempo change: with a real
performer nobody could tell it, so a design that needed it would only work in the demo. That is
also why the page has previous-bar and next-bar buttons and no scrubbing.

- `audioTime` is the moment an estimate describes. The view alone predicts from there to now; a
  follower that also adds its own delay moves the cursor early by that much.
- `waiting` (nothing played yet) is not `stopped`.
- Only the follower says a note was missed. The view never works it out from the cursor.
- Estimates carry several `places` when there is doubt. The cursor stays with its own place until
  another is clearly likelier for a moment, then fades across.

## Keep up

Nobody listens; the player keeps up with the synth. It counts in — a bar, or before a pickup the
part of the bar the pickup leaves out — and plays to the end at the chosen tempo, with the score's
own tempo changes scaled to match. Pausing and playing again starts the bar again. The bar
buttons leave it playing or paused as it was; playing, it counts in from the bar they land on. It sends the same `Estimate`s as a follower, with one
certain place, so the cursor is a sharp line exactly where the sound is and no note is ever marked.

## The follower

`Follower` keeps a probability for every place in the performance, for a player who is playing at one of
several tempos or has stopped. Every 50 ms the playing part moves on, a little of it stops, starts again,
goes back or goes on a bar, and what was heard reweights it: a due note heard sharpens it, a due note that
stays silent moves belief towards having stopped, and a rest costs nothing. How well it does on recordings
is in [experiments/performance-follower](../experiments/performance-follower/README.md).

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

## Microphone

You play, and the follower finds you. **Listen** opens the microphone and tells the follower the score, the bar
and the tempo; the cursor waits there for the first note. There is no count-in and no click, which the
microphone would hear. How it listens is under Loopback, below.

- A bar button, another tempo or another loop is a **new start**: a new follower at that bar, waiting for its first note,
  with the microphone still open. It is not news given to the one that is following.
- **Stop** closes the microphone, as does leaving the page or the mode. The next start is from the bar it had reached.
- Any stringed instrument the score names will do, from A1 to F♯6. **Ukulele picking** is a passage for a
  ukulele with a high G. The detector's settings were chosen on the synth, not on an instrument in a room.

## Loopback

The synth plays aloud, the microphone hears it, and the follower chases it by ear. It is a test of the
listening: the page knows where the synth is, so it can say how far off the follower is, and mark the true
place. That goes to the screen only. The follower gets the score, the bar and the tempo when listening
starts, and nothing after, so the bar buttons, a pause or another tempo are things it has to notice.

The sound is the synth of Keep up (`KeepUp`, not counted in, because a click would be heard as a note).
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
speakers in the way, so Microphone mode has its own **Calibrate**: tap any key ten times. The browser says when
each key went down and `TapDetector` when it was heard, which leaves the microphone's delay, and the
few milliseconds a keyboard takes. The two numbers are kept apart.

## The simulated player

For judging the follower and the feel of doubt, stops and jumps before a microphone is involved. The
simulated player speeds up, hesitates, plays wrong notes, stops and goes back. `Rehearsal` tells the
follower what a listener would: pitches and times, 0.4 s late, with a tenth of the notes never heard. So
some notes are marked missed that the player did play. The synth sounds the notes, but nothing listens to it.

## What it shows

A note's **shape** is its voice, by the document's own order: circle, square, pentagon, hexagon (a
fifth voice would share the hexagon). A fret struck again on the same string in a bar is a small mark
with no number. These are fixed; the rest the player can switch off, and the choices are remembered.

- **Colour**: notes, ringing and tracks by left-hand finger, with open strings grey and a small hand as
  the key; otherwise everything is ink.
- **Right fingers**: a small number above left of the note for the finger that plucks it, 1 for the index
  finger and T for the thumb; bold where the score writes it, light where guessed. The left hand has no
  numbers there, because the colours and chord boxes already show it.
- **Finger tracks**: a pale line where a finger is down and its string silent, a diagonal where it
  changes string, a pale block for a barre.
- **Chord boxes**: the shape under each chord name, above its bar. A dashed finger joins later. It is
  worked out from the notes played, so it can be less than the full chord. A view too low to hold the
  boxes leaves them out.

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
- **Palm mute**: P.M. above the strings, with a dashed line as far as it lasts, for each voice.
- **Grace note**: smaller, moved left where it would touch the note it leans on, so it can be read. It is the
  one mark not exactly at its time.

Rendered by the synth, the listener hears nearly all of these at the written pitch, harmonics at the pitch they sound.
Two it cannot: a string bent before it is plucked starts at the bent pitch, so that is the pitch to listen for
(`midi`); and grace notes are too short and dead notes have no pitch, so they are `faint`: hearing one
helps, but not hearing one says nothing and is never a miss.

## Not drawn yet

Fretted notes with no finger
are drawn in the ink colour. Only the first part with
declared strings is shown.
