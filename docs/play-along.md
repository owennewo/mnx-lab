# Playing along

`<mnx-play-along>` ([src/elements/PlayAlong.ts](../src/elements/PlayAlong.ts)) is the second
renderer: a few bars of tab at a time and a moving cursor, for someone with the instrument in
their hands. Studio shows it on a page of its own, `#/play/<piece id>` for a piece and `#/play`
for four built-in passages or a file from the device
([apps/studio/src/PlayPage.ts](../apps/studio/src/PlayPage.ts)). The engraved score, and
everything that edits, stays with `<mnx-document-viewer>`; the two share the document and the
compiled performance and nothing else.

It is not engraving: it draws on a 2D canvas, in its own look, at the screen's frame rate. No
golden covers it.

## The parts

| Where | What |
|---|---|
| `src/follow/contract.ts` | What a follower is told (`Start`) and says back (`Estimate`) |
| `src/playalong/timeline.ts` | A document's notes on their strings along a line of quarter-note beats |
| `src/playalong/fingering.ts` | A guess at the finger for each note the score does not finger |
| `src/playalong/layout.ts` | Where each beat sits: `RowsLayout` (still bars) and `StripLayout` (scrolling) |
| `src/playalong/motion.ts` | Estimates that jump about → one smooth cursor |
| `src/playalong/painter.ts`, `view.ts` | One frame; the canvas, its marks and its camera |
| `src/playalong/keepUp.ts` | Keep up: the synth leads and says where it is |
| `src/playalong/simulation.ts` | A simulated player and a stand-in follower |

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
own tempo changes scaled to match. Pausing and playing again starts the bar again, and the bar
buttons count in from the bar they land on. It sends the same `Estimate`s as a follower, with one
certain place, so the cursor is a sharp line exactly where the sound is and no note is ever marked.

## The simulated player

For judging the feel of doubt, stops and jumps before a microphone is involved. The simulated
player speeds up, hesitates, plays wrong notes, stops and goes back; `StandInTracker` hears only
its pitches and times. It is small and plausible, **not** the follower to ship.

## Fingers

The right hand is the note's colour and shape (the thumb square, the fingers round); the left is the
small number beside the fret, bold where the score writes it and light where it is a guess. Each hand
can be hidden, and the line under the music says whether what it shows is the score's or guessed.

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

## Not drawn yet

Bends, slides, vibrato, harmonics and palm mutes are named beside the note. Notes with no
right-hand finger, slurred ones included, are drawn in the ink colour, round. Only the first part with
declared strings is shown.
