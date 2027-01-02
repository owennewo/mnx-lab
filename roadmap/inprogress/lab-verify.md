# lab-verify — the standing verification ledger

> **Status: STANDING — opened 2026-08-22. This doc does not move to `complete/`.**
> It is a living contract plus a debt register, not a work item. It closes only if the
> corpus stops being verified by hand.

Every other roadmap doc describes something that gets built and then stops. This one
describes an obligation that never stops, because `verified` is a **human assertion** and
code lands faster than a human can look at it.

## Why it exists

Verification is the one gate an agent cannot pass on its own. `npm run update:primitives`
demotes `verified` → `rendered` the moment a golden moves, which is correct — but it means
any change to `model/`, `engine/` or `scenarios/` leaves a pile of scenarios waiting on
someone's eyes, and the work item that caused the pile cannot honestly call itself done
while the pile stands.

The result was a coupling nobody chose:
[core-ink-measured-gaps.md](../complete/core-ink-measured-gaps.md) had all four of its
stages built and still said stage D was "taken only once A–C are verified, on their
evidence" — the engineering finished, the doc pinned open by 33 scenarios nobody had
reviewed. [core-ragged-last.md](../complete/core-ragged-last.md) was blunter still:
*"BUILT, awaiting the `/verify` sweep"* was its entire remainder. Worse, two
spec-conformance fixes (`fab5a85`, `ff5ae78`) moved goldens without an owning roadmap
doc at all, so their debt was recorded nowhere but the queue.

Both items closed on 2026-08-22 the day this ledger opened, owing nothing but the
approvals below — which is the ledger working as intended, on its first day.

This doc decouples the two. **An item may reach `complete/` owing verification, provided
the debt is registered here with its cause.** The build work and the looking are separate
kinds of work with separate rhythms; the only thing they must share is a ledger.

## What this is not

**It is not the queue.** The queue is derived from committed provenance and is always
current:

```bash
npm run verify:scenarios -- --list          # blocked → stale → never-seen; current counted
npm run verify:scenarios -- --list --json   # the same, machine-readable
```

Never hand-copy per-scenario status into this file. A checked-in table of 107 scenarios is
wrong the next time anyone runs `update:primitives`, and a stale ledger is worse than no
ledger. What the queue **cannot** record — and what belongs here — is *why* a batch went
stale, *who* owes it, and *what a reviewer should be looking at* when they open the page.

Provenance answers "did this change?". This doc answers "should it have?".

## The handoff contract

1. **A work item may close with verification outstanding.** Landing the code and earning
   the approvals are separate obligations. Do not hold a doc in `inprogress/` for want of a
   human's eyes.
2. **Closing with debt requires registering a batch here** — in *Open debt* below, before
   the doc moves to `complete/`. The register entry states: the cause (roadmap doc and/or
   commit), the scenario set, which goldens moved, and **what a reviewer should look for**.
   That last field is the whole point: the person approving six months from now did not
   write the change, and "the primitives hash moved" tells them nothing.
3. **The closing doc names the batch; the batch names the closing doc.** Two-way link, so
   neither half can be found without the other.
4. **Debt with no owning roadmap doc is registered here directly.** A standalone
   conformance fix that moves goldens still owes the corpus a look — `fab5a85` is the
   worked example, and it is in the register below precisely because it had nowhere else
   to go.
5. **Registration is not pre-approval.** Writing an entry records that a change is
   *expected* to have moved the output. It does not assert the new output is right. Only
   `harness/verify/verify-scenarios.mjs`, driven by the **`/verify`** skill with a human in
   the loop, may write `status: verified` or a `verification` record. Never hand-edit
   either — that forges a human assertion, and the rule holds identically when resolving a
   rebase conflict.
6. **A batch is retired only when its scenarios leave the queue.** Move the entry to
   *Settled* with the sweep's date and anything the review taught. If the review **rejects**
   the output, the batch stays open and the finding goes to its own roadmap item — never
   approve to clear a row.
7. **Sweeps are batch-shaped, not scenario-shaped.** Review a whole cause at once: the
   scenarios in a batch moved for one reason, so a reviewer who has understood the reason
   once can spend the rest of the sweep checking whether each scenario obeys it.

## Open debt

### Non-standard tuning moved into the setup heading — 2026-09-17

Owner: direct user-reported engraving adjustment; no roadmap work-item doc. Non-standard
tunings were previously rendered as six separate pitch letters beside the first TAB
barline. A recording pre-roll bookend correctly occupies that outside-system region and
could therefore obscure the tuning. The renderer now writes one conventional low-to-high
tuning label above the first bar and places it before the capo on the same setup line—for
example, `DADGAD` followed by `Capo 3`. Tuning and capo remain separate primitive classes
and therefore retain their separate edit meanings. Technique clearance moves the pair
together. `harness/conformance/tab-capo-clearance.test.ts` pins the order, single-label
form and separation from the pre-roll at 0.6×, 1× and 4× Staff/Space ratios in TAB and
combined projections.

One scenario moved in its primitives and TAB/both SVG goldens. It was already `rendered`,
so no scenario was demoted.

Look for: the opening setup line says `DADGBE` once, in conventional lowest-to-highest
string order, instead of placing six isolated letters down the left edge of the strings.
It must sit above the first bar, remain clear of the TAB clef, time signature and first
notes, and stay visible when a pre-roll bookend is present. In a score carrying both a
non-standard tuning and a capo, the tuning must precede `Capo N` on one baseline and both
labels must rise together over an opening bend or hammer/pull mark. Fret digits and all
other spacing should remain unchanged.

Scenario set (path under `scenarios/`):

- `lab/22-tab-derivation/05-drop-d`

### TAB clef fitted to the six-line staff — 2026-09-16

Owner: direct user-reported engraving adjustment; no roadmap work-item doc. Bravura's
natural `6stringTabClef` is 6.048sp tall while MNX Lab's six-line TAB staff is 5.714sp
tall, so the letters visibly overhung and dominated the staff. The glyph now draws at
94%, fitting its ink inside the outer string lines. Its existing horizontal slot is
unchanged, so the opening barline, following time signature and first musical column do
not move. `harness/conformance/ink-measured-gaps.test.ts` pins the scale and the fit.

Thirty-one TAB scenarios moved in their primitives and TAB/both SVG goldens; the two
unrolled TAB goldens moved where present. In composed `both` views, the smaller measured
clef reach can tighten the notation-to-TAB vertical placement slightly; that is the
ink-measured gap responding to the actual smaller ink. None was `verified`, so no scenario
was demoted.

Look for: the T and B sit visually inside the top and bottom string lines, remain centred
on the six-line staff, and no longer overpower fret digits. The clef must stay clear of
the opening barline; time signatures, fret columns, capo/tuning labels and all other ink
retain their size. In `both` views, the slightly tighter inter-staff gap must remain clear
of notation stems, lyrics, TAB techniques and the resized clef.

Scenario set (paths under `scenarios/`):

- `lab/00-document/02-empty-tab-canvas`
- `lab/11-rhythm/05-swing-feel`
- `lab/20-tab-part/01-standard-tuning-both`
- `lab/21-tab-positions/01-open-strings-chord`
- `lab/22-tab-derivation/01-bare-melody`
- `lab/22-tab-derivation/02-bare-chord`
- `lab/22-tab-derivation/03-string-only`
- `lab/22-tab-derivation/04-partial-annotation`
- `lab/22-tab-derivation/05-drop-d`
- `lab/22-tab-derivation/06-capo`
- `lab/22-tab-derivation/07-transposition-display-only`
- `lab/22-tab-derivation/08-out-of-range`
- `lab/22-tab-derivation/09-fret-mismatch`
- `lab/22-tab-derivation/10-undeclared-strings`
- `lab/23-tab-fingering/01-left-hand-fingers`
- `lab/23-tab-fingering/02-right-hand-pima`
- `lab/25-tab-techniques/01-bend-and-release`
- `lab/25-tab-techniques/02-slides`
- `lab/25-tab-techniques/03-hammer-pull-chain`
- `lab/25-tab-techniques/04-vibrato-and-palm-mute`
- `lab/25-tab-techniques/05-natural-harmonics`
- `lab/25-tab-techniques/06-bend-shapes`
- `lab/25-tab-techniques/07-grace-into-the-beat`
- `lab/25-tab-techniques/08-hammer-pull-chord`
- `lab/26-tab-rhythm/01-triplets-on-tab`
- `lab/26-tab-rhythm/02-grace-on-tab`
- `lab/26-tab-rhythm/03-unplayable-inside-a-tuplet`
- `lab/26-tab-rhythm/04-tied-notes-on-tab`
- `lab/31-score-text/10-labels-on-a-tab-staff`
- `lab/40-navigation/02-repeats-and-marks-on-tab`
- `lab/50-lyrics/02-tab-verses`

### Tempo and swing form one aligned heading — 2026-09-16

Owner: direct user-reported engraving adjustment from a score whose opening bend lifted the
swing equation above the metronome mark; no roadmap work-item doc. The tempo and swing note
glyphs already used the same 0.55 scale, but the two marks were placed as independent vertical
runs. Ink under the swing footprint could therefore lift only the equation, making it look
larger and disconnected. They now share one baseline and move together whenever either
footprint needs more clearance. The swing starts 0.75sp after the tempo's right ink instead of
leaving a 2sp void. `harness/conformance/swing-heading.test.ts` pins equal glyph scale, equal
baseline, the measured horizontal gap (with the reported three-digit `150`), and the combined
lift over tall ink. A same-day follow-up found that the handoff had converted the tempo's
ink-scaled right edge into a horizontal position: the square golden stayed correct while a
larger Staff setting collapsed the visible gap. Tempo and swing now share one musical anchor
and carry the entire handoff in ink offsets; the BPM-150 regression pins that coordinate rule,
and the non-square sweep covers the user-visible scale range.

One scenario moved in all four visual goldens. It is `draft`, so nothing was demoted.

Look for: in bar 1, `♩ = 120` and the swing equation read as one line, with equal-sized note
glyphs, matching baselines and a compact but visible gap. The equation's tuplet bracket remains
above its played pair; it is not a second text line. In a score with a bend, stem or other tall
mark under the equation, both tempo and swing rise together rather than the swing floating
above the tempo. The gap must remain open when Staff and Space differ. Bars 2–4 otherwise
retain their previous mark sizes and placement.

Scenario set (path under `scenarios/`):

- `lab/11-rhythm/05-swing-feel`

### Title and inter-system ink gaps tightened to 1.5sp — 2026-09-16

Owner: direct user-requested engraving adjustment; no roadmap work-item doc. The title
previously used baseline arithmetic, which produced about 2.4sp of visible air in the TAB
view, while consecutive systems used 3sp of ink-to-ink separation. The notation and composed
TAB layouts now measure the title's bottom ink and place the first system exactly 1.5sp below
it. The default `systemInk` clearance is likewise 1.5sp; row ownership remains the settled
pre-move fact, so overhanging marks cannot be reassigned merely because the tighter midpoint
passes them. Pinned by `harness/conformance/clearance.test.ts` and the corpus-wide identity in
`harness/conformance/ink-measured-gaps.test.ts`.

Eighteen scenarios moved. The affected files are notation primitives/SVGs, TAB/both SVGs
where present, and unrolled SVGs where wrapping is rendered. None was `verified`, so no
scenario was demoted.

Look for: the bottom of every score title has 1.5 staff spaces of clear air before the
highest mark belonging to its first system; adjacent systems have the same 1.5sp minimum
between their closest ink. Section labels, tempo marks, endings, ties, bends, lyrics and
dynamics must remain attached to their own systems and must not touch neighbouring ink. In
multi-score documents (`multiple-layouts`, `multimeasure-rests`), each new title must remain
visibly grouped with the system below it rather than the preceding score. The tighter page
should remove empty vertical bands only: staff size, glyph size and horizontal positions do
not change.

Scenario set (paths under `scenarios/`):

- `lab/00-document/03-navigation-playground`
- `lab/00-document/04-twelve-bar-blues`
- `lab/10-durations/01-rest-gallery`
- `lab/11-rhythm/04-beamed-stem-lengths`
- `lab/11-rhythm/05-swing-feel`
- `lab/26-tab-rhythm/04-tied-notes-on-tab`
- `lab/30-dynamics/01-all-dynamic-marks`
- `lab/40-navigation/01-jumps-and-signs`
- `lab/40-navigation/04-repeat-starts-mid-system`
- `lab/50-lyrics/02-tab-verses`
- `lab/60-layout/01-group-barline-individual`
- `spec/jumps-dal-segno`
- `spec/multimeasure-rests`
- `spec/multiple-layouts`
- `spec/orchestral-layout`
- `spec/organ-layout`
- `spec/system-layouts`
- `spec/tie-targets`

### Heading row after the time signature, tempo and feel on one line, directions clear the ink — 2026-09-15

Owner: user-reported engraving fixes from a Soundslice comparison of Kind Hearted Woman
(*"the text line smashes into the beams"*, *"soundslice always put things above the bar
after the time signature"*, *"soundslice is happy to place the swing glyph to the right
of the tempo"*), landed directly on `main`; no roadmap doc. Three rules changed, all in
`src/engine/layout/`:

- `measureHeadingX` (`spacing.ts`) leads the bar's first onset by 1.5sp and never
  starts before the content anchor, so the tempo, the feel, the section label and the
  capo line start after the time signature, clef and key rather than over or before the
  numerals. The bare-bar arm from
  [core-heading-anchor.md](../complete/core-heading-anchor.md) is unchanged.
- `emitSwingMark` (`scoreText.ts`) starts the feel past the metronome mark's right ink
  when the bar prints one, so the two share a line instead of stacking.
- `emitDirections` (`notation.ts`) anchors text directions `start` at their beat instead
  of centring them, and places an `above` direction over the row's ink — beams, stems,
  ledger notes — one cohesion clearance up, the way the tempo is placed; the notation
  layout now draws them after the beams, before the tempo.

A second commit the same day, from the same comparison (*"the text/glyphs above are
not quite aligned"*, *"why is the 'I' below 'got'"*), moved the same set again:

- One lead for every text that starts at a column, `ONSET_TEXT_LEAD_SP` (0.6sp, the
  notehead's left edge — the chord symbol's existing lead). The heading row led by
  1.5sp, which put it over the first note's accidental while the direction under it
  started at the notehead's centre.
- `measureOnsetXs` is the union over every voice on the staff. A direction, chord
  symbol, dynamic, mid-bar tempo or navigation mark at a position only a second voice
  sounds used to snap forward to the next first-voice column and stack on whatever it
  carried.

Eighteen scenarios moved; none was `verified`, so nothing was demoted.

Look for: every tempo mark, swing equation, section name (with its rehearsal box, when
it has one), chord symbol and `Capo` line starts at the first note's left edge — one
shared edge with any direction text under it — and clear of the time signature — nothing over or left of the numerals; a rehearsal mark on its own
still hugs the barline (`spec/tempo-markings`, `02-sections`, `06-capo`, the
`40-navigation` set). In `05-swing-feel` bar 1 the `♩= 120` and the `♪♪ = ⌐3¬ ♩♪`
sit on one baseline, the feel to the right with a clear gap; bar 3's feel, with no
tempo, is at the heading edge as before. In `04-directions` and the other `31-score-text`
direction scenarios, every text direction starts at its note rather than straddling it;
`above` directions sit just over the tallest stem under them (`a tempo` over bar 2's
first stem in `04-directions`), and in `08-directions-stacked` the two above-texts still
stack without touching. Below and between directions have only shifted right by half
their width.

Scenario set (paths under `scenarios/`):

- `lab/00-document/03-navigation-playground`
- `lab/00-document/04-twelve-bar-blues`
- `lab/11-rhythm/05-swing-feel`
- `lab/22-tab-derivation/06-capo`
- `lab/31-score-text/02-sections`
- `lab/31-score-text/03-sections-with-rehearsal-marks`
- `lab/31-score-text/04-directions`
- `lab/31-score-text/06-directions-across-parts`
- `lab/31-score-text/07-directions-multi-staff`
- `lab/31-score-text/08-directions-stacked`
- `lab/31-score-text/09-labels-with-navigation`
- `lab/31-score-text/10-labels-on-a-tab-staff`
- `lab/31-score-text/11-one-bar-sections`
- `lab/31-score-text/12-chord-symbols`
- `lab/40-navigation/02-repeats-and-marks-on-tab`
- `lab/40-navigation/03-numbered-bars`
- `lab/40-navigation/04-tempo-change-mid-bar`
- `spec/tempo-markings`

### Smaller bend arrowheads, labels on the tip — 2026-09-14

Owner: user-requested engraving tweaks, landed directly on `main` in two commits; no
roadmap doc. A bend's arrowhead drew `arrowheadBlackUp`/`Down` at natural size, a
full staff space tall over a 0.12sp stroke. `technique.ts` now draws it at
`ARROWHEAD_SCALE` 0.6 (~0.72sp), and `ARROWHEAD_SP` follows the drawn size, so the
curve still ends at the head's base. Then the labels: every bend label had been
lifted a head-height above the arrow's TIP, but an up head hangs below its tip, so
"full" floated a whole head clear of it. An up arrival or pre-bend now puts the label
baseline `BEND_LABEL_GAP_SP` (0.35sp) above the tip; a release still clears its down
head, which stands above the tip.

Two scenarios moved, all four goldens each. Both were `rendered`, so nothing was
demoted. The tab staff also sits higher in both, since the bends need less headroom.

Look for: every bend, pre-bend and release head is visibly smaller and still sits
exactly on the end of its curve or pre-bend line — no gap, no stroke poking past the
tip. Labels over up heads ("full", "1/2") sit just clear of the tip — close, but not
touching, and the slash of "1/2" clear of it too. The release label in
`06-bend-shapes` bar 1 still overlaps its curve, as it did before these changes.

Scenario set (paths under `scenarios/`):

- `lab/25-tab-techniques/01-bend-and-release`
- `lab/25-tab-techniques/06-bend-shapes`

### Swing mark beams its eighth pairs — 2026-09-14

Owner: user-reported engraving fix (a Soundslice comparison: the written pair of the
swing equation drew as two flagged eighths), landed directly on `main`; no roadmap
doc. `emitSwingPair` (`src/engine/layout/scoreText.ts`) now beams any pair of the
equation whose two values both carry flags: stemmed black heads, a shared beam level
across both stem tops, and a level only one note has hooking in toward the other.
A pair with a quarter or longer in it stays unbeamed.

One scenario moved, all four goldens. It is `draft`, so nothing was demoted.

Look for: bars 1 and 2 — the written eighths are joined by one beam, not flagged. In
bar 1 (2:1) the triplet side stays quarter + flagged eighth under its `3` bracket. In
bar 2 (3:1) the played side is a dotted eighth beamed to a sixteenth, with a short
second beam on the sixteenth pointing left; the dot sits under the beam and clears the
next stem. The beams sit on the stem tops at the mark's glyph scale; nothing else moves.

Scenario set (paths under `scenarios/`):

- `lab/11-rhythm/05-swing-feel`

### Lyrics hang from their own system — 2026-09-10

Owner: user-reported rendering fix, landed directly on `main`; no roadmap doc. A verse
hung a fixed 4.5sp below its staff whatever was there: at the tight end of the
clearance control the words sat nearer the NEXT system than their own (3sp of air
above them on a bare tab staff, 1.5sp below), and in the notation view down-stems
reached 2sp past them. `emitLyricRuns` (`src/engine/layout/lyricRuns.ts`) now places
each staff's verses, per system, under the deepest ink that staff carries — stems,
ledger lines, dynamics, hairpins, slurs, an octave clef's figure — with the clearance
control's new `lyricInk` between (`src/engine/clearance.ts`: 0.2sp at the minimum,
1sp at the default, 3sp at the most spacious), one level baseline per system. Verses
are emitted last, and the row fit takes their system as fact (`owners`), so a deep
verse is never filed with the system below. Pinned by
`harness/conformance/lyric-placement.test.ts`. This supersedes the "verse rows'
vertical positions are unchanged" sentence of the *Lyrics drawn at the fret digit's
size* batch below — the same five scenarios, so review both batches in one pass.

The notation golden and primitives moved in all five, plus tab + both for
`tab-verses`. None was `verified`, so nothing was demoted.

Look for: the first verse sits 1sp (the default clearance the goldens use) below the
lowest ink its staff carries in that system, or 1sp below the bottom line where
nothing hangs lower — much closer to its staff than before, and never through a
stem. Every verse in a system shares one baseline; later verses keep their 2.2sp
pitch. In the workbench, set clearance to its minimum on `tab-verses`: the words
should all but touch their own system and stand clearly apart from the next.

Scenario set (paths under `scenarios/`):

- `spec/lyrics-basic`
- `spec/lyrics-multi-line`
- `spec/lyric-line-metadata`
- `lab/50-lyrics/01-verse-labels`
- `lab/50-lyrics/02-tab-verses`

### Lyrics drawn at the fret digit's size — 2026-09-10

Owner: user-requested rendering change, landed directly on `main`; no roadmap doc.
Lyric syllables and hyphens were 1.7sp against the fret digit's 1.25sp, so the words
under a tab staff read a third larger than the digits above them. `LYRIC_SIZE_SP`
(`src/engine/layout/lyricRuns.ts`) is now the fret size itself, read from the leaf
`src/engine/layout/textSizes.ts` that `tabStaff.ts` also reads, so the two cannot
drift. Both are staff-space text emitted at `size × pxPerSpY`, and the lyric column
width is ink-priced with the rest of the rigid column (`spacing.ts`), so a staff-zoom
change grows them together, as it always did. `LYRIC_CHAR_WIDTH_SP` became an em
ratio of the lyric size (0.56, the old 0.95 ÷ 1.7), so a syllable's column shrinks
with its text. The verse baseline drop and line spacing are unchanged. The
no-overlap check in `harness/conformance/lyric-spacing.test.ts` still passes.

Five scenarios moved: the notation golden in all five, primitives in all five, and
tab + both for `tab-verses`. None was `verified`, so nothing was demoted.

Look for: lyric text the same height as the fret digits in the tab and both views
(both emit at 20px in the goldens). Words sit closer together where a syllable
sets its column's width, and never touch a neighbour, a hyphen included. Where
lyric columns set a bar's width, bars narrow and systems can re-wrap: at 14px/sp
`tab-verses` now fits three bars on its first system where it fitted two. Glyph
sizes and the verse rows' vertical positions are unchanged. In the workbench, step the staff zoom up and down on
`tab-verses`: the words and the digits should grow and shrink together.

Scenario set (paths under `scenarios/`):

- `spec/lyrics-basic`
- `spec/lyrics-multi-line`
- `spec/lyric-line-metadata`
- `lab/50-lyrics/01-verse-labels`
- `lab/50-lyrics/02-tab-verses`

### Accidentals carry to the barline — 2026-09-10

Owner: user-reported rendering fix (a Soundslice comparison: one G♭ restated on every
beat of a bar), landed directly on `main`; no roadmap doc. The renderer judged every
note against the key signature alone, so a repeated altered note restated its
accidental each time — and, worse, an unaltered note after an altered one in the same
bar printed no natural, which reads as the wrong pitch. `measureAccidentals`
(`src/engine/layout/spacing.ts`) now applies the common-practice rule: an accidental
holds to the barline at its staff position (step + octave, per staff of each part,
across voices, in onset order, grace notes included); a tie continuation never
restates and puts nothing in force. Explicit `accidentalDisplay` and
`support.useAccidentalDisplay` still win. Spacing, notation and the tab walk each
build the resolver from the same inputs. Pinned by
`harness/conformance/accidental-carryover.test.ts`.

One scenario moved, all four goldens (`expected.primitives.json`, `expected.svg`,
`expected.tab.svg`, `expected.both.svg`). It was `rendered`, not `verified`, so nothing
was demoted.

Look for: the last chord's G now carries a natural. The bar opens with a G♯ grace note,
which puts G♯ in force at G3 for the rest of the bar — an accidental on a grace note
holds to the barline like any other — so the chord's plain G has to cancel it. The
natural should sit left of the G notehead, clear of the other chord members, and the
chord's column widens by one accidental slot on both staves: the tab digits must stay
in column with the notation above. Nothing else in the bar gains or loses an accidental.

Scenario set (paths under `scenarios/`):

- `lab/26-tab-rhythm/02-grace-on-tab`

### Only stacked ink spaces a tab staff from its notation — 2026-09-10

Owner: user-reported spacing fix, landed directly on `main`; no roadmap doc. At the
tightest clearance the first system of a capo'd score stood visibly wider between
its notation and tab staves than every later system. The gap summed the whole
system's deepest ink under the notation staff (the octave `8` under the clef) and
its tallest ink over the tab staff (the `Capo N` line) although the two are far
apart along the staff. `measureDisplayGaps` (`src/engine/layout/notation.ts`) now
adds reaches for the gap above a tab staff only between items within the paired
clearance of each other horizontally — the same clearance they keep vertically.
Every other display gap keeps the whole-system sum. This supersedes the
"whole-system ink measurement" sentence of the *Tighter paired notation/tab
spacing* batch below. Pinned by `harness/conformance/ink-measured-gaps.test.ts`
(stage B re-derives the pairing; a capo regression case).

Only `expected.both.svg` moved, in 13 scenarios; notation, tab, primitives and every
status are byte-identical. None was `verified`, so nothing was demoted.
`lab/11-rhythm/05-swing-feel` is still `draft`.

Look for: in the both view the notation→tab gap closes up wherever the deepest
ink under the notation staff and the tallest ink over the tab staff sit in
different columns — a low note at one end of a system no longer holds the gap open
for a capo line, label or bend at the other. What must still hold: nothing under
the notation staff comes within 2sp of anything over the tab staff in the same
columns (stems, ledger lines, lyrics, bend arrows, technique marks). Worth flipping
the clearance control to 0 on a scenario with a capo: the first system should match
the later ones.

Scenario set (paths under `scenarios/`):

- `lab/11-rhythm/05-swing-feel`
- `lab/20-tab-part/01-standard-tuning-both`
- `lab/22-tab-derivation/02-bare-chord`
- `lab/22-tab-derivation/04-partial-annotation`
- `lab/22-tab-derivation/05-drop-d`
- `lab/22-tab-derivation/08-out-of-range`
- `lab/23-tab-fingering/02-right-hand-pima`
- `lab/25-tab-techniques/01-bend-and-release`
- `lab/25-tab-techniques/02-slides`
- `lab/25-tab-techniques/06-bend-shapes`
- `lab/31-score-text/10-labels-on-a-tab-staff`
- `lab/40-navigation/02-repeats-and-marks-on-tab`
- `lab/50-lyrics/02-tab-verses`


### Bends leave from the note — 2026-09-09

Cause: the notation copy of every bend used to rise from the LANE rather than
from the note (`emitNotationTechnique`), so it drew a shallow arc several
spaces above the staff, attached to nothing. Two scenarios moved:
`lab/tab-techniques/bend-and-release` and `lab/tab-techniques/bend-shapes`.
Both were already `rendered`, so nothing was demoted — but their engraving
changed and still owes a look.

Look for: on the NOTATION staff, each bend now leaves its notehead and climbs,
the way the tab copy has always left its fret. `expected.tab.svg` is untouched
in both scenarios, which is the shape of the change — only the notation
projection moved, so a tab-side difference would mean something went wrong.
Check that the arc clears the noteheads it passes and that its label still
reads clearly above the peak.

Worth knowing while reviewing: the previous behaviour was deliberate and
commented — a notation staff has no string to watch the pitch climb. It was
changed because the cost was a gesture a reader could not attribute to any
note, and because above every system after the first, that lane is the gap
BETWEEN systems, so the mark read as floating in empty space. Reported from a
real transcription where every bend in the score was affected.

Scenario set (paths under `scenarios/`):

- `lab/25-tab-techniques/01-bend-and-release`
- `lab/25-tab-techniques/06-bend-shapes`


### Score metadata — 2026-09-09

Cause: [core-score-metadata](../complete/core-score-metadata.md). **One new scenario,
`lab/00-document/05-score-metadata`, at `draft` — no existing golden moved.** That is
the claim to check first: document metadata is data, and nothing in the layout engine
reads it, so this batch should be the cheapest kind of review.

Look for: the engraving is deliberately **indistinguishable from an untitled one-note
document**. The printed title comes from `scores[].name`, which labels a layout, and a
[conformance test](../../harness/conformance/score-metadata.test.ts) pins the primitives
as byte-identical with the `_x.mnxLab.work` block and without it. So a reviewer is
approving that the page shows a single whole-note E with a 4/4 signature and **no
heading at all**, while the JSON beside it states a title, subtitle, artist, album, four
credits, copyright, source and notes. If any of that text has reached the page, the
approval is wrong and the engine has started reading `work`.

Worth knowing while reviewing: whether a document's own title *should* print when a
score declares no name is a live question, deliberately left open. Approving this
scenario is not a vote on it.

Scenario set (paths under `scenarios/`):

- `lab/00-document/05-score-metadata`


### Player expression — 2026-09-09

Cause: [core-player-expression](../complete/core-player-expression.md), campaign item 8.
Sixteen newly enrolled scenarios plus four changed existing performances (20 total)
need review of `expected.performance.json` and `expected.midi.json`. Existing SVGs,
primitives, statuses and approval provenance are unchanged. Registration is not approval.

Look for: velocity follows scoped dynamics, sfz does not persist, staccato/palm mute
shorten sound without shortening cursor spans, arpeggios follow their arrows, bend
curves agree with the drawing, hammer chains have logical `noReattack` targets,
vibrato follows tempo, and harmonics preserve sounded pitch. Listen through the
review page; MIDI's legato/timbre omissions and unsupported-mark diagnostics are
explicit. Missing-end hairpins and unsupported harmonic validation need attention.

Scenario set (paths under `scenarios/`):

- `lab/25-tab-techniques/01-bend-and-release`
- `lab/25-tab-techniques/02-slides`
- `lab/25-tab-techniques/03-hammer-pull-chain`
- `lab/25-tab-techniques/04-vibrato-and-palm-mute`
- `lab/25-tab-techniques/05-natural-harmonics`
- `lab/25-tab-techniques/06-bend-shapes`
- `lab/30-dynamics/01-all-dynamic-marks`
- `lab/30-dynamics/02-accent-prefix-suffix`
- `lab/30-dynamics/03-hairpin-and-relative`
- `lab/30-dynamics/04-diminuendo-across-bars`
- `lab/32-articulations/01-rare-articulations`
- `lab/32-articulations/02-unrendered-marks`
- `lab/32-articulations/04-arpeggiated-chords`
- `lab/32-articulations/05-fermatas-on-bars-and-rests`
- `lab/40-navigation/02-repeats-and-marks-on-tab`
- `spec/articulations`
- `spec/dynamic-accents`
- `spec/dynamics`
- `spec/single-note-tremolos`
- `spec/tremolos-multi-note`


### Tighter paired notation/tab spacing (2026-09-08)

Owner: user-requested spacing trial, branch `core-tighter-tab-gap`; no roadmap doc.
The [rendering contract](../../docs/rendering.md) now gives paired notation/tab
staves a 3sp minimum line gap and 2sp ink clearance, both reduced by 1sp
from the original values. The initial half-space trial (`e2cd07e`) was followed
by a user-requested second half-space reduction (`core-tab-gap-second-step`);
this same batch covers the resulting engravings.
The existing whole-system ink measurement still expands for notes, downward
stems, lyrics, capo advice and other markings. Independent-staff and inter-system
clearances retain their existing values.

Only `expected.both.svg` changes for these 26 scenarios; standalone notation/tab
SVGs and primitive snapshots are byte-identical. Review the slightly closer pair,
especially low-note/down-stem clearance, lyrics, capo advice and technique marks.
No human approval is asserted or verification provenance edited.

- `lab/00-document/02-empty-tab-canvas`
- `lab/20-tab-part/01-standard-tuning-both`
- `lab/21-tab-positions/01-open-strings-chord`
- `lab/22-tab-derivation/01-bare-melody`
- `lab/22-tab-derivation/02-bare-chord`
- `lab/22-tab-derivation/03-string-only`
- `lab/22-tab-derivation/04-partial-annotation`
- `lab/22-tab-derivation/05-drop-d`
- `lab/22-tab-derivation/06-capo`
- `lab/22-tab-derivation/07-transposition-display-only`
- `lab/22-tab-derivation/08-out-of-range`
- `lab/22-tab-derivation/09-fret-mismatch`
- `lab/23-tab-fingering/01-left-hand-fingers`
- `lab/23-tab-fingering/02-right-hand-pima`
- `lab/25-tab-techniques/01-bend-and-release`
- `lab/25-tab-techniques/02-slides`
- `lab/25-tab-techniques/03-hammer-pull-chain`
- `lab/25-tab-techniques/04-vibrato-and-palm-mute`
- `lab/25-tab-techniques/05-natural-harmonics`
- `lab/25-tab-techniques/06-bend-shapes`
- `lab/26-tab-rhythm/01-triplets-on-tab`
- `lab/26-tab-rhythm/02-grace-on-tab`
- `lab/26-tab-rhythm/03-unplayable-inside-a-tuplet`
- `lab/31-score-text/10-labels-on-a-tab-staff`
- `lab/40-navigation/02-repeats-and-marks-on-tab`
- `lab/50-lyrics/02-tab-verses`


### Beaming events without IDs (2026-09-08)

Owner: user-reported GPX engraving bug, branch `core-idless-beaming`; no roadmap doc.
The engine now infers beams and collects their stems by render position, allowing
schema-valid events without IDs to beam. Explicit beam references keep using
source IDs. See the [rendering contract](../../docs/rendering.md) and
[`beaming.test.ts`](../../harness/conformance/beaming.test.ts) for the regression
coverage, including Guitar Pro and MusicXML imports.

Affected scenarios: `lab/00-document/03-navigation-playground` and
`lab/00-document/04-twelve-bar-blues`. Only `expected.primitives.json` and
`expected.svg` changed; other scenario goldens are byte-identical. Review the new
inferred beam groups replacing individual flags, especially that stems connect
to the correct notes, groups respect metric boundaries and rests, and separate
voices remain separate. Existing verification provenance is untouched; this entry
records expected output changes, not human approval.


### Section and capo heading alignment (2026-09-08)

Owner: user-requested visual adjustment, branch `core-header-alignment`; no roadmap doc.
Section labels (and an accompanying rehearsal box) and capo advice now share the
measure-start tempo anchor instead of the system barline. Standalone rehearsal
marks retain their existing anchor. This applies in Notation, Tab and Both.

Affected scenarios under `scenarios/lab/`: `00-document/{03-navigation-playground,
04-twelve-bar-blues}`, `22-tab-derivation/06-capo`, and `31-score-text/{02-sections,
03-sections-with-rehearsal-marks,06-directions-across-parts,09-labels-with-navigation,
10-labels-on-a-tab-staff,11-one-bar-sections}`. Regenerated primitives and the
corresponding SVG views capture this intentional horizontal move and any resulting
ink-measured vertical clearance changes.

Review: section/capo headings should align with the start of the tempo mark, clear
of the initial clef; section/rehearsal pairs stay together. Check navigation and
adjacent-section clearance, including Tab and Both. Tempo and tuning-letter anchors
are unchanged. Human approval is still outstanding.

*Counts below are the queue as of 2026-08-24 (0 blocked, **46** stale, 12 never-seen, **53**
current — batch 6 demoted 9).
Batches are grouped by cause; the commit named for each sub-set is the one that **last
moved** those goldens, which is not always the one that demoted them.*

### 14. Metronome mark sized as text — **6 moved, all already `rendered`**

Owner: no roadmap doc — a user-reported proportion (2026-09-08): the tempo's
note glyph was drawn at the full 4-sp music em (a staff-sized head with a
full-height stem) and its "= N" at 1.6 sp regular, so the mark outweighed
the section label above it and the capo line below. `scoreText.ts` now
draws the `met*` glyph at 0.55 of the em (SMuFL sizes these to the text they
sit in; Gould wants the value a little smaller than the score's notes), the
number at 1.3 sp / weight 600 (the capo's weight, between the capo and the
section label), and closes the glyph-to-"=" gap from 0.4 to 0.2 sp. The dot
advance and the glyph's below-baseline ink scale with the glyph. Scenarios:
`spec/tempo-markings`, `lab/score-text/labels-with-navigation`,
`lab/score-text/labels-on-a-tab-staff`, `lab/score-text/chord-symbols`,
`lab/navigation/numbered-bars`, `lab/navigation/tempo-change-mid-bar` — all
six were already `rendered`, so the earlier what-to-look-for notes for their
batches still apply, plus this one.

**What a reviewer should look for.** The metronome note reads as part of the
text run, not as a stray staff note: its head is about half a notehead wide,
its stem shorter than the number is tall. The number sits tight against the
note with clear air, never touching the stem; a dotted value keeps its dot
between the note and the "=". The mark sits visibly lighter than the section
label above it and a step heavier than the capo line below. Because the mark
is shorter, the row above the staff may close up by about a space — labels
and navigation markers should have moved down with it, never overlapping.

### 13. Onset-aligned columns across voices — **2 stale, 10 re-moved**

Owner: no roadmap doc — the user-chosen fix (2026-08-31, option A of the
report) for cross-voice mis-ordering: each voice used to be spaced by its
own independent walk, so a wide syllable (or an accidental) in one voice
could draw an earlier note AFTER a later note of another voice. Every
distinct onset in a bar is now ONE shared column across all voices and
staves: same-onset events share an anchor, x is monotone in onset, and one
voice's rigid demands make room in all of them. Single-voice bars keep the
legacy arithmetic byte-for-byte; multi-voice bars whose voices already
agreed also keep it (the merge is adopted per bar only when it moves
something). Pinned by `harness/conformance/onset-columns.test.ts`.
Demoted: `spec/multiple-voices`, `lab/edge-cases/bar-duration-mismatch`.
Ten more scenarios moved that were ALREADY in the queue (grand-staff,
organ-layout, parts, rest-positions, tie-targets, multiple-layouts,
twelve-bar-blues, navigation-playground, coloured-marks-and-clef-forms,
lyrics/tab-verses) — their earlier what-to-look-for notes still apply, plus
this batch's.

**What a reviewer should look for.** In every multi-voice or multi-staff
bar: notes that sound together sit exactly on one vertical line (grand
staff and organ pedal parts included — this is the fix's bonus); notes that
sound later sit strictly right of everything earlier, whatever voice they
are in; an accidental or a wide syllable in one voice opens the same gap in
all voices. Bars may read slightly wider where the merge binds. Density
side-effect, deliberate: below ~0.1 this corpus's packing no longer
changes — extreme squeeze pins merged bars at their rigid floor.

### 12. Lyric width split around the note — **4 stale**

Owner: no roadmap doc — a user-reported occlusion (2026-08-31): a wide
syllable's width was priced entirely to the RIGHT of its note's anchor while
the text draws centred, so "extraordinarily" reached back over the word
before it. `spacing.ts` now splits the lyric requirement around the anchor —
half into the column's leading, half into its core. The total rigid width is
unchanged by construction, so bar widths and wrapping cannot move; only
lyric-bearing anchors shift right by half the syllable's overhang.
Scenarios: `spec/lyrics-basic`, `spec/lyrics-multi-line`,
`spec/lyric-line-metadata`, `lab/lyrics/verse-labels` (all four demoted
verified → rendered; `lab/lyrics/tab-verses` moved too but was never seen —
it stays in batch 10). Pinned by `harness/conformance/lyric-spacing.test.ts`,
which reproduces the occlusion against the old pricing.

**What a reviewer should look for.** Syllables still CENTRED under their
notes (the fix moved the note, not the text's anchor); adjacent words with
clear air between them, wide ones included; hyphens still midway between
their syllables; and bar widths visually identical to the previous
approvals — only the horizontal position of lyric-bearing notes inside
their columns moved, by half a syllable's overhang at most.

### 11. Barline weights unified across staff kinds — **27 tab goldens moved, all already `rendered`**

Owner: no roadmap doc — the audit-cleanup sweep (2026-08-31). The standalone tab
layout carried its own lighter barline strokes (thin 0.1sp / thick 0.4sp) while the
notation layout — which also draws the native tab staff in the `both` view — used
0.16/0.5, so the same tab staff rendered with different line weights depending on
view. Both layouts now consume ONE `STANDARD_BARLINE_METRICS` (0.16/0.5/0.3) from
`src/engine/layout/barlines.ts`. 27 scenarios moved, `expected.primitives.json` +
`expected.tab.svg` only — **no notation or both golden moved**, which is itself the
check that the fix touched exactly the forked half (the 27th,
`lab/50-lyrics/02-tab-verses`, landed upstream mid-audit and joined on rebase). Every affected scenario was
already `rendered` (owed to earlier batches), so no `verified` approval was
invalidated; this note records the additional cause a reviewer will see.

**What a reviewer should look for.** In the standalone TAB view only: barlines,
final barlines and repeat strokes are slightly HEAVIER than before and now match
the `both` view's tab staff exactly — flip STAFF between Tab and Both on
any tab scenario and the stroke weights should agree. Everything else (columns,
digits, spacing) is unchanged; any horizontal movement beyond the final barline's
thick stroke growing inward is a failure.

### 10. Lyrics reach the standalone tab view — **1 never-seen**

Owner: no roadmap doc — a user-directed renderer follow-up to
[workbench-one-surface-lyrics.md](../complete/workbench-one-surface-lyrics.md)
(2026-08-31): the standalone tab layout now draws verse rows below the
strings (the shared emitter extracted to `engine/layout/lyricRuns.ts`; the
plan already priced syllable widths, so no digit column moved and **no
existing golden moved** — the lyrics×tab corpus intersection was empty).
Scenario: `lab/lyrics/tab-verses` (new; never approved — its goldens moved
freely while the geometry settled).

**What a reviewer should look for.** Three views, one document (four bars of
quarters, two verses with split words, wrapping into TWO systems at the
harness viewport — resized 2026-08-31 after a one-bar first cut let an
inter-system overlap ship: each tab row now reserves the verse block
explicitly, notation's own `lyricExtraSp` rule, and `tightenRows` is told
the reservation so it attributes a deep verse row to the system it hangs
from, not the one below). (1) TAB view: verse rows below EACH system's
strings, syllables centred under their fret digits, hyphens between split
pairs, and the second system starting clear of the first system's verses.
(2) NOTATION view: the same rows as the existing lyric scenarios draw them.
(3) BOTH view: the verses appear ONCE per system, between the notation
staff and the tab staff, never duplicated below the strings.
Known deliberate roughness: verse 1's baseline (+4.5sp) sits close to where
dynamics would draw (+3.5sp) — this document has none; the collision is
pre-existing and unarbitrated in every view.

### 9. Hammer-on/pull-off merged into one letterless adornment — **1 stale**

Owner: no roadmap doc — a user-directed schema change (extension v5 → v6,
2026-08-30, the Soundslice convention): `technique.hammerOn`/`pullOff` merged
into ONE `hammerPull`, drawn as a slur with NO `H`/`P` letter — the direction
is implicit in the two pitches. Scenario: `lab/tab-techniques/03-hammer-pull-chain`
(all four goldens moved).

**What a reviewer should look for.** Two changes, one cause. (1) The `H` and
`P` letters above the arcs are GONE, on every staff (tab, notation, both) —
absent letters are the point. (2) On the TAB staff the arcs moved DOWN: each
now springs from just above its two digits and hugs the string the finger is
on (~0.85sp above the line), instead of being parked in the technique lane at
the top of the staff. On the notation staff the arcs still hug the noteheads.
An arc missing entirely, or one running along a string line, is a failure.

### 8. `core-bend-stops` — stop-grammar bends, vertical arrivals, arrival labels — **2 never-seen**

Owner: [core-bend-stops.md](../complete/core-bend-stops.md) (2026-08-30; **closed the
same day owing these approvals**). Scenarios: `lab/tab-techniques/bend-and-release`
(golden moved — it leaves batch 4 for this one, the same way the technique five left
batch 3) and `lab/tab-techniques/06-bend-shapes` (new). Both never-seen.

**What a reviewer should look for.** One cause, two visible effects. (1) **Geometry**:
every bend curve now arrives VERTICALLY — the rise ends straight up under its label,
the release lands straight down on the string line — so each arrowhead sits on the
curve's own tangent instead of being glued vertically onto a flat arrival (the old
`bendSegment` put its last control point at the arrival height). (2) **Labels**: every
arrival OFF the written pitch is labelled, rising or falling, so `0>full>1/2` reads
`full` then `1/2` — before, a partial release was indistinguishable from a full one; a
landing at 0 still carries no label. In `06-bend-shapes` also check: the double bend's
two peaks both labelled; the hold's flat segment carries NO arrowhead; the weighted
release (`0>full>>>0`) rises over the first quarter of the note and falls over the
rest. Agreement 5's two-batch split (geometry, then labels) was not kept — both landed
in one pass — so this one batch carries both questions. *Follow-up, same day: each
arriving curve now ENDS at its arrowhead's base-centre instead of running to the tip
underneath the glyph (the way an SVG marker shortens a path, and the way the
pre-bend's vertical line always did) — the joint is the glyph's own anchor, so it
cannot drift when the vertical zoom makes the scale non-square. Departures still
leave from the stop itself. Check: no gap and no overlap where a curve meets a head,
at any staff scale.*

### 7. `core-measure-attributes-gaps` — the amber badge for undrawn measure attributes — **4 stale, 8 never-seen**

Owner: [core-measure-attributes-gaps.md](core-measure-attributes-gaps.md) (in progress,
items 1–9, and core-chord-symbols.md's rendering half). Demoted 2026-08-28; grown 2026-08-29 (items 7–9, chords).

**Cause.** No measure-level attribute ever produced the amber renderer-gap badge: the
badge machinery was fed only by unsupported sequence-content kinds, so a bar whose
`measureRepeat`, `arpeggios`, `nonArpeggios`, `fermata`, hairpin/relative `dynamics`,
second `tempos` entry or `harmonies` were not drawn rendered as a bare staff — and a
verified bare staff read as a regression the moment the rung inspector named the
attribute on it. `measureLevelGaps` (`src/engine/layout/spacing.ts`) now pushes one
render issue per undrawn attribute per bar. **Nothing else about these renders moved**:
the diff on each golden is the badge primitives (rect, title, glyph) and nothing more.

**Scenarios (3 stale).** `spec/measure-repeats`, `spec/measure-repeats-with-counters`,
`lab/dynamics/hairpin-and-relative`, `lab/articulations/arpeggiated-chords` (the first
was `rendered` already, so three demote).

**Moved again the same day (items 3 and 4).** The two `spec/measure-repeats*` goldens
moved a second time: the ％ sign is now drawn (`src/engine/layout/measureRepeat.ts`) and
its badge retired. `lab/dynamics/hairpin-and-relative` likewise: the crescendo wedge and
the word `cresc.` are drawn (`emitHairpins`, `dynamicLabel`) and its badges retired.
What to look for on those three changed — see below.

**Never-seen (3).** `lab/navigation/repeats-and-marks-on-tab` — new (item 5): a
tab-opting part whose STANDALONE tab staff must now show what the notation staff shows —
`|:` with dots straddling the middle of the six lines and the cut-time symbol on bar 1,
a first-ending bracket over bar 2 closed by `:|` with `3x` over the barline, an open
second-ending bracket over bar 3, a final barline on bar 4, `mf` under bar 1 and `f`
under bar 4, and *Swing* over bar 1. The notation and both views are the cross-check:
the same marks at the same columns. `lab/dynamics/diminuendo-across-bars` — new: a decreasing wedge
whose `end` names the next bar, closing on that bar's `p`; the wedge should be open
(1.5 sp) at bar 1's third beat and come to a point just before bar 2's third beat,
crossing the barline as one pair of lines. `lab/pitches/alto-and-tenor-clefs` — new, authored to pin the C clef
(bug 4 of the same doc: a C clef drew as a treble clef and placed every pitch a sixth
wrong; no scenario had a C clef). Alto in bar 1, tenor in bar 2, the same four pitches.

**Fermatas (item 7, 2026-08-29).** `lab/articulations/fermata` is **stale**: the whole
note now carries the plain sign 1.5 sp above the staff, centred on the note, and its
badge-less staff is otherwise unchanged. `lab/articulations/fermatas-on-bars-and-rests`
is **never-seen**: bar 1 — a stem-down C5 with an accent AND a fermata (the accent
nearest the head, the fermata outside it), an angled fermata over the quarter rest, a
square fermata over the stem-up half note CLEAR OF THE STEM TIP, and the plain sign over
the barline between the bars; bar 2 — a fermata UNDER the half note (`orient: below`,
the inverted sign), the curlew under the half rest (`pointing: down` reads as
the below form), and a square sign under the final barline. Nothing on any tab view but
the two bar-form signs.

**Arpeggios and numbers (item 8, 2026-08-29).** `lab/articulations/arpeggiated-chords`
moved again: the badges are gone and the marks are drawn — a wavy line up the left of
the first chord from just below its bottom note to just above its top, an arrowhead at
the top (the roll is `up` with `arrow`), and a square bracket `[` to the left of the
second chord, its hooks pointing at the notes. Neither may touch a notehead. The
paragraph below about two amber badges on this scenario is superseded.
`lab/navigation/numbered-bars` is **never-seen**: `17`, `18`, `19` in small upright
figures just above the top line at the start of bars 1–3, nothing on bar 4; the segno
over bar 2 and the metronome mark over bar 3 sit higher, clear of their numbers.

**Colours, clef forms, every tempo (item 9, 2026-08-29).** Two **never-seen**.
`lab/navigation/tempo-change-mid-bar`: ♩ = 120 over bar 1's start, ♩ = 60 over its
third beat, 𝅗𝅥 = 90 over bar 2's second beat — three marks, none overlapping, each
just clear of the ink under it. `lab/layout/coloured-marks-and-clef-forms`: a grand
staff; green sharps in both key signatures, a blue first-ending bracket and `1.`, a
red segno and a red *fine*, a purple treble clef with NO `8` under it (the D4/E4 are
written a step above the middle line, an octave up — the clef sounds 8vb), a bass
clef WITH an `8`; bar 2 a treble clef with `15` over it and a plain bass clef (the
`fClefChange` glyph, drawn as declared) — verify no clef in bar 2 carries an `8`.

**Chord symbols (core-chord-symbols.md, 2026-08-29).** `lab/score-text/chord-symbols`
is **never-seen**: bold `D`, `A7/C♯`, `Bm7b5`, `N.C.`, `E♭Δ7` just above the staff, each
starting a touch left of its note's column, the sharp and flat as real signs on the root
and bass only; ♩ = 100 on bar 1 sits ABOVE the `D`. Nothing on the tab views but the same
symbols in the same columns.

**What a reviewer should look for.** On `arpeggiated-chords`: the music is unchanged and
the bar carries two amber badges at its bottom-left (arpeggio, non-arpeggio). If any
*ink* moved, reject. On `hairpin-and-relative` (engraving taste — no spec reference): a
crescendo wedge under the staff opening from the first note's column to just before the
third beat, where the word *cresc.* starts in small italics on the dynamic row; no
badge. On the two `measure-repeats*`: both are spec-mirrored, so the CG's reference
engraving in the compare pane is the verdict. `measure-repeats`: a one-bar ％ on the
middle line, centred, in bars 2 and 4; the two-bar sign ON the barline between bars 7 and
8 with `2` above it; no badge anywhere. `measure-repeats-with-counters`: three one-bar
signs with `2`, `3`, `4` above them. The sign is Bravura's `repeat1Bar`/`repeat2Bars`,
so its size and slash angle are the font's, not ours. On the clef
scenario: the alto clef sits on the middle line with middle C on it; the tenor clef on
the fourth line with middle C there; the E–G–A pattern shifts one line between bars.

### 6. `core-rung-insert` — rests carry their event's id — **9 stale**

Owner: [core-rung-insert.md](core-rung-insert.md) (in progress). Demoted 2026-08-24.

**Cause.** A rest emitted no `sourceId`, so nothing in the rendered SVG said WHICH rest a
selection meant. The enclosure fell back to interpolating the metric fraction across the
bar and drew its box on the wrong beat — visible the moment insert-then-delete left a rest
mid-bar. Rests now carry their event's id (real `event.id`, else the new
`syntheticEventKey`), and light with a `selected` class like any other ink.

**Scenarios (9).** `lab/rhythm/appoggiatura`, `lab/rhythm/tuplet-number-hidden`,
`lab/articulations/unrendered-marks`, `spec/beams`, `spec/beams-across-barlines`,
`spec/beams-inner-grace-notes`, `spec/beams-secondary-beam-breaks`,
`spec/beams-secondary-beam-breaks-implied`, `spec/rest-positions`.

**What a reviewer should look for: nothing should have moved.** This is a pure metadata
addition — a `sourceId` key on rest glyph primitives and a `data-source-id` attribute in
the SVG. **No geometry, no glyph, no colour changes**, so the render must be
pixel-identical to the approved one; the diff is entirely `"className": "rest"` gaining a
sibling key. If anything about a rest's POSITION or SHAPE differs, that is a real
regression and not this batch.

`spec/rest-positions` is the one to read first — it is the scenario that exists to pin
where rests sit, so it is where a positional regression would show most plainly. The three
`beams-*` scenarios are next: their rests break beam groups, and a rest that moved would
drag beam geometry with it.

### 1. `core-ink-measured-gaps` — vertical distance measured ink to ink — **33 stale**

Owner: [core-ink-measured-gaps.md](../complete/core-ink-measured-gaps.md) (stages A–D all
built 2026-08-21; **closed 2026-08-22 owing these approvals**). This is the doc the
ledger exists to unpin, and it is unpinned.

**Second owner, same batch:** [core-ragged-last.md](../complete/core-ragged-last.md)
(`7ebcdab`, also closed 2026-08-22) demoted `lab/document/navigation-playground`,
`lab/durations/rest-gallery` and `spec/tie-targets`. Stage D (`018073d`) then moved
those same three goldens again, so the table below files them under stage D by the
last-moved rule. **A reviewer approving those three settles both items at once** — and
must read both rationales: the last system should sit at its page's texture *and* the
gap above it should be ink-measured.

| Sub-set | Last moved by | Scenarios |
|---|---|---|
| Stage A — score text placed one clearance above the ink under it | `da6534c` | 5 — `spec/tempo-markings`, `lab/score-text/{rehearsal-marks, sections, sections-with-rehearsal-marks, labels-with-navigation}` |
| Stage C — every display gap ink-measured via the probe pass | `ddbf5d7` | 6 — `spec/{grand-staff, organ-layout, parts}`, `lab/score-text/{directions-across-parts, directions-multi-staff}`, `lab/layout/group-barline-individual` |
| Stage D — inter-system gaps ink-measured too | `018073d` | 9 — `spec/{multimeasure-rests, multiple-layouts, orchestral-layout, system-layouts, tie-targets}`, `lab/document/{navigation-playground, twelve-bar-blues}`, `lab/durations/rest-gallery`, `lab/dynamics/all-dynamic-marks` |
| Tab row pads 4/4 → 2/2 → 3/3 | `3393bd3` → `f42230d` | 13 — `lab/document/empty-tab-canvas`, `lab/tab-part/standard-tuning-both`, `lab/tab-positions/open-strings-chord`, all 10 of `lab/tab-derivation/*` |

**What a reviewer should look for.** The claim under test is that *nothing collides and
nothing floats* — the same two clearance constants everywhere: cohesion (a label to its own
staff, ≈1sp) and separation (staff to staff, system to system, ≈3sp). Concretely:

- **Stage A**: a section or rehearsal label sits one clearance above the tallest ink
  actually beneath its footprint — not above a geometric staff line. It must not crowd a
  treble stem, and must not float over a stemless tab staff.
- **Stage C/D**: gaps between staves and between systems track the ink, so a sparse system
  closes up and a busy one opens out. Uneven row pitch down a page is the *expected*
  outcome here, not a bug — check that each gap is justified by what is in it.
- **Tab pads**: 6sp between bare tab systems. The tuning was settled by eye (4/4 read as
  abandoned, 2/2 as crowded), so this sub-set is the one most worth disagreeing with.
  `tightenRows` still widens any row whose ink overruns the pad — a collision here is a
  bug, not a taste question.

Both goldens (`expected.both.svg`) moved for the tab sub-set. Approving stamps a hash per
golden, so **every projection a scenario pins must actually be looked at** — notation, tab
and both.

### 2. Barline defaults — **4 stale**, no owning roadmap doc

Cause: `fab5a85` (2026-08-15), "The barline stops being a fact about position and becomes
one the document states". The old code drew thin-unless-last and never read
`measure-global.barline`, inverting the spec's "if not provided" clause — the default was
applied even when the document had spoken.

Scenarios: `spec/{hello-world, three-note-chord-and-half-rest, two-bar-c-major-scale,
measure-repeats}`.

**What a reviewer should look for.** All four are spec-mirrored, so the CG's reference
engraving in the compare pane is the verdict, not a matter of taste. The first three
declare `regular` and should draw a plain barline where we previously drew thin+thick;
`measure-repeats` declares `double` at bar 4 and should draw a double barline where we
previously drew a plain thin line. If our render and the reference disagree, the render is
wrong.

### 3. Never reviewed since authoring — **9 never-seen**

| Cause | Scenarios |
|---|---|
| `75e566b` (2026-08-10) — corpus closure, nine new lab categories | 2 — `lab/tab-fingering/{left-hand-fingers, right-hand-pima}` |
| `ff5ae78` (2026-08-15) — score-wide marks stop belonging to the notation staff | 1 — `lab/score-text/labels-on-a-tab-staff` |
| [workbench-rung-legibility.md](../complete/workbench-rung-legibility.md) (2026-08-22) — a scenario authored to exercise the bar-vs-section degeneracy | 1 — `lab/score-text/one-bar-sections` |

`one-bar-sections` is the odd one out and the easiest: it moved no existing golden (the
rung-legibility item is chrome, and `update:primitives` came back clean on every other
scenario), so it is here only because a new scenario has never been read. Four bars, each
its own section, four labels in a row — the question is whether the label row is engraved
correctly when every bar carries one, which is also the ink-measured-gaps stage A claim
under its densest case. The *selection* behaviour it was authored for is overlay chrome
and is not in any golden; it is pinned by `section-label-chip.test.ts` instead.

*The five `lab/tab-techniques` scenarios left this batch on 2026-08-24: their goldens moved
when technique started being drawn, so they belong to batch 4 and its cause rather than to
corpus closure.*

**What a reviewer should look for.** These have no approved hash at all, so there is no
diff to reason from — this is a first reading, and the question is the ordinary one: does
the engraving say what the scenario's `description` claims it says? The fingering pair is
still a renderer gap — nothing draws `_x.mnxLab.fingering` — so what is under review there
is that the annotated notes engrave correctly without it, and an amber renderer-gap badge
is a legitimate thing to approve.

### 4. `core-guitar-technique` — technique becomes ink — **5 never-seen**

Owner: [core-guitar-technique.md](../complete/core-guitar-technique.md) (`09f5d55`,
2026-08-24; **closed the same day owing these approvals**). Scenarios:
`lab/tab-techniques/{bend-and-release, slides, hammer-pull-chain, vibrato-and-palm-mute,
natural-harmonics}` — all five, all four goldens each (`expected.primitives.json`,
`expected.svg`, `expected.tab.svg`, `expected.both.svg`). *`bend-and-release` left this
batch on 2026-08-30: its goldens moved again for the bend geometry, so it belongs to
batch 8 and its cause; the other four stay here.*

These were never-seen before this item and are never-seen after it, so nothing was
demoted — but the reason they are worth reading changed completely. Until 2026-08-24 each
one's `description` ended "the renderer does not draw X yet; the goldens pin the annotated
notes rendering cleanly". Now every one of the seven techniques is drawn, on **both**
staves, and the descriptions say what each mark is.

**What a reviewer should look for.** This is the first sweep in the corpus where the
question is *engraving taste*, not conformance — there is no spec reference engraving for
any of it, because none of these marks is standard MNX yet. Read `both` first; it is the
view a guitarist actually uses, and it is where the two staves' marks have to coexist.

- **Bends.** A bend is a CURVE (`points: [{position, alter}]`), so check the second bar of
  `bend-and-release`: a pre-bend must print as a vertical arrow with no rise before it,
  then a flat hold, then a release with a DOWNWARD arrowhead. If the two bars look like
  the same gesture twice, the curve is being flattened. Labels are in STEPS — "full" is
  one whole step, i.e. `alter: 2`. The span is deliberately clamped rather than drawn
  across the note's whole duration: uncapped, bar 1's arrow butted straight into bar 2's.
- **Slides.** Every slide in `slides` runs along ONE string, so the tab line is slanted on
  purpose — flat, it would sit on the string line and vanish. The legato pair carries an
  extra slur (picked once) and the shift pair does not; that difference is the whole
  scenario.
- **Hammer/pull.** On the notation staff the slur takes the side away from the stem, like
  any slur, while "H"/"P" stays above the staff. Check that no stem crosses a slur.
- **Vibrato and palm mute.** The wiggle should last the note and stop. "P.M." prints once
  per run of consecutive muted events with a dashed line to the run's end — the reading
  side of the open question in [docs/mnx-extensions.md](../../docs/mnx-extensions.md) about
  whether palm mute is a per-note flag or a span.
- **Harmonics.** The tab digit becomes `<12>`, which is WIDER than the 1.5sp rigid column
  the plan reserves for a fret. Nothing collides in this scenario; whether that holds in
  denser music is the open question the item recorded rather than solved.
- **Everywhere:** nothing reserves vertical room for these marks — the ink-measured gaps of
  batch 1 do it — so a system that opened up to fit a bend arrow is the mechanism working,
  not a layout bug.

### 5. `core-tuplets-grace-notes` — rhythm reaches the fingerboard — **3 never-seen**

Owner: [core-tuplets-grace-notes.md](../complete/core-tuplets-grace-notes.md) (built
2026-08-24; **closed the same day owing these approvals**). Scenarios:
`lab/tab-rhythm/{triplets-on-tab, grace-on-tab, unplayable-inside-a-tuplet}` — three new
scenarios in a new category, all four goldens each. Nothing existing moved: the tab staff
used to reserve a container's columns and draw nothing in them, and no scenario in the
corpus put a tuplet or a grace on a tab-opting part, so the change was invisible to every
committed golden until these three arrived.

**What a reviewer should look for.** Like batch 4 this is engraving taste with no spec
reference to check against — MNX has reference engravings for tuplets and graces on a
notation staff, and none at all for either on tab. Read `both` first and `tab` second; the
two views deliberately differ, and that difference is the main thing to agree with.

- **The bracket appears once per system.** In `tab` the tuplet bracket and its number are
  drawn over the tab staff, because a tab staff has no beams and nothing else can say
  where a group begins and ends. In `both` they are NOT — the notation staff directly
  above draws them over the same columns, and printing both would read as two gestures.
  Check that the one bracket in `both` sits over the notes it covers on both staves.
- **The quarter triplet is the one to look at.** In `triplets-on-tab` bar 2, its three
  digits span a half note, so its columns are wider than the eighth triplets' in bar 1 —
  but narrower than the two plain quarters beside them, because a tuplet's inner columns
  are RIGID (pre-scaled by the ratio) while a plain event's duration space is a spring
  that stretches into the justified line. That is inherited from the notation layout
  rather than decided here, and it is the most likely thing to be judged wrong: the
  question for a reviewer is whether a rigid triplet reads as cramped next to stretched
  neighbours, not whether the tab staff differs from the notation staff (it does not).
- **Grace digits are small — 0.6, the notation staff's own `GRACE_SCALE`.** They sit in
  the rigid small columns the plan already reserved for them, ahead of the note they
  decorate. In `grace-on-tab` check the two-note run before the closing chord: two small
  digits, evenly spaced, then a full-size chord — and check the tab digits still line up
  with the notation heads across the grace, which is the thing the shared plan buys.
- **No slash on a tab grace.** The notation staff draws one; the tab staff draws a small
  digit and nothing else, because there is no stem to slash. Whether a tab reader wants
  some other mark instead is an open question this item did not answer.
- **`unplayable-inside-a-tuplet` is the honesty exhibit.** Its triplet's middle note (E1)
  and its grace's note (fret 30) draw NO digit, and both carry a red badge. Two absences
  and two badges is the correct reading; a clamped digit at fret 0 or 24 would be the
  failure. Check the badges are red (error, not warning) and that the surrounding digits
  did not shift to close the gap.

## Settled

*Entries move here from* Open debt *when their scenarios leave the queue. Format: date of
the sweep, the batch, the counts, and anything the review taught that the next sweep should
know.*

- **2026-07-17 — the initial 57/57 sweep.** Predates this ledger; recorded in
  [lab-spec-approval.md](../complete/lab-spec-approval.md), which remains the recipe for
  verifying a renderer feature.

## Running a sweep

Drive it through the **`/verify`** skill — the conversational approval loop
(`.claude/skills/verify/`). It builds the queue, publishes one stable side-by-side review
page (our render, the spec's reference engraving where one exists, and a what-changed note
for stale items), takes verdicts as ordinary sentences, and records them through the
harness script. There is no human-facing CLI and no checkbox page, by design.

Point the sweep at a batch from the register rather than at the raw queue, and read that
batch's *what a reviewer should look for* first. When the sweep ends, update this file:
retire what settled, and adjust the counts in *Open debt* with the date you took them.


## Player traversal — 2026-09-08

Cause: [core-player-traversal.md](../complete/core-player-traversal.md), player campaign item 1.
New scenario: **`lab/navigation/ds-final-ending`**
(`scenarios/lab/40-navigation/05-ds-final-ending/`). Existing scenario goldens did not
move. This is new engraving evidence, not an approval of playback (no player exists yet).

Look for: repeat start and mid-bar segno in bar 1; first ending/repeat end in bar 2;
second ending with Fine at 3/4 in bar 3; D.S. al Fine at 1/2 in bar 4. The hand-stated
performed order is 1, 2, 1, 3, 4, 1, 3; the return enters bar 1 at 1/4 and exits bar 3
at 3/4. Approve through `/verify`; no verification record has been written.

## Player performance — 2026-09-09

Cause: [core-player-performance.md](../complete/core-player-performance.md),
[player campaign](core-campaign-player.md) item 5. **New performance/MIDI evidence**
for 32 scenarios; existing engraving output and its approval records are unchanged.
No performance approval is implied. Use `/verify` and the generated presentation
receipt; never infer this approval from `status: verified` on the engraving.

Look for: written/sounding reciprocal links; one attack across performed ties;
repeat/ending/D.S. visits and partial-bar bounds; exact tuplet/grace/tremolo timing;
shared fermata/make-time shifts; sounded pitch and explicit voice/string ownership;
MIDI channel fallback and quantization diagnostics. The review page includes all
engravings and tables plus MIDI downloads. Written identities do not survive MIDI.

Scenario set:

- `lab/articulations/fermata`
- `lab/articulations/fermatas-on-bars-and-rests`
- `lab/navigation/ds-final-ending`
- `lab/navigation/jumps-and-signs`
- `lab/navigation/numbered-bars`
- `lab/navigation/repeats-and-marks-on-tab`
- `lab/navigation/tempo-change-mid-bar`
- `lab/rhythm/appoggiatura`
- `lab/rhythm/tuplet-number-hidden`
- `lab/score-text/chord-symbols`
- `lab/score-text/labels-on-a-tab-staff`
- `lab/score-text/labels-with-navigation`
- `lab/tab-rhythm/grace-on-tab`
- `lab/tab-rhythm/triplets-on-tab`
- `lab/tab-rhythm/unplayable-inside-a-tuplet`
- `spec/beams-inner-grace-notes`
- `spec/grace-note`
- `spec/grace-notes-beamed`
- `spec/jumps-dal-segno`
- `spec/jumps-ds-al-fine`
- `spec/organ-layout`
- `spec/repeats`
- `spec/repeats-alternate-endings-advanced`
- `spec/repeats-alternate-endings-simple`
- `spec/repeats-implied-start-repeat`
- `spec/repeats-more-once-repeated`
- `spec/single-note-tremolos`
- `spec/tempo-markings`
- `spec/tie-targets`
- `spec/ties`
- `spec/tremolos-multi-note`
- `spec/tuplets`

## Beam geometry — 2026-09-09

Cause: [core-beam-geometry.md](../complete/core-beam-geometry.md), **as amended the same
day** (this entry was updated in place; nothing in it had been reviewed). Beamed groups
now land their shortest stem on 2.5sp whatever the beam count, instead of pushing it out
to the octave; the beam is flat when the outer heads match, when the heads repeat a
pattern, or when the head nearest the beam is an inner one, and otherwise rises a quarter
space per staff step of the outer interval, capped at 0.75; and the primary beam nudges
outward to sit on, straddle or hang from a staff line. Every scenario with a beamed
group moved; beam membership, level counts and hooks are unchanged
(`harness/conformance/beaming.test.ts` still passes untouched). Three of the moved
scenarios were `verified` and are demoted; the rest were already awaiting review. One
new scenario, written for this rule.

Look for: the shortest stem in each group at 2.5sp, the others growing from it; under
three beams the innermost beam close to but clear of the anchor head; beams that touch a
staff line rather than leaving a white sliver beside one; flat beams over repeated
patterns and inner extremes, gentle slants elsewhere; no beam or stem crossing a
notehead; grace mini-beams and the tuplet's single beam following the same rule.
The reference is the Soundslice engraving of the Guitar Pro score that raised this.

Scenario set:

- `lab/rhythm/beamed-stem-lengths` — **new**, the rule's own exhibit
- `lab/document/navigation-playground`
- `lab/document/twelve-bar-blues`
- `lab/rhythm/tuplet-number-hidden`
- `lab/tab-rhythm/triplets-on-tab`
- `lab/tab-rhythm/grace-on-tab`
- `lab/tab-rhythm/unplayable-inside-a-tuplet`
- `spec/beam-hooks` — was verified
- `spec/beams`
- `spec/beams-across-barlines`
- `spec/beams-inner-grace-notes`
- `spec/grace-notes-beamed` — was verified
- `spec/grand-staff`
- `spec/organ-layout`
- `spec/parts`
- `spec/rest-positions`
- `spec/tie-targets`
- `spec/tuplets` — was verified


## Unrolled engraving — 2026-09-09

Cause: [player campaign item 10](../complete/core-player-unrolled-view.md),
[implementation contract](../../docs/player-unrolled.md). New performed-order
SVG evidence; all written primitives/SVGs and prior approval records are unchanged.
The original fourteen hand-stated cases plus the two later navigation regressions
produce **16 notation and 2 tab engravings**. No `unrolledHash` is stamped.

Look for: bar order equals `traversal.test.ts`'s hand-stated entries; clef/key at
the segno; occurrence labels only on occurrence ≥2 (not iteration); written bar
numbers; no repeat/ending/navigation signs. Partial entries show the whole bar
with a badge; crossing notes remain performed, excluded notes fade and cannot
seek or highlight. Layout constraints that cannot carry into performed order
are diagnosed. The page places written and unrolled engravings side by side.

Scenario set (new evidence only):

- `spec/repeats`
- `spec/repeats-implied-start-repeat`
- `spec/repeats-more-once-repeated`
- `spec/repeats-alternate-endings-advanced`
- `spec/repeats-alternate-endings-simple`
- `spec/jumps-dal-segno`
- `spec/jumps-ds-al-fine`
- `spec/tie-targets`
- `lab/navigation/jumps-and-signs`
- `lab/navigation/repeats-and-marks-on-tab` — includes tab
- `lab/navigation/numbered-bars`
- `lab/navigation/tempo-change-mid-bar`
- `lab/score-text/labels-with-navigation`
- `lab/score-text/labels-on-a-tab-staff` — includes tab
- `lab/layout/coloured-marks-and-clef-forms`
- `lab/navigation/ds-final-ending`

Follow-up boundary-warning fix (2026-09-09): regenerated unrolled SVGs for
`spec/jumps-dal-segno`, `spec/jumps-ds-al-fine`, and
`lab/navigation/jumps-and-signs`. Check that explicit start/end boundaries covering
a whole bar no longer show a partial-entry badge; genuine mid-bar cuts still do.
The [item 10 follow-up](../complete/core-player-unrolled-view.md) shares the exact
written duration calculation with note membership, including pickups and empty-bar
meter fallback. Written goldens and approval records remain unchanged.

## Piano pack and rebuilt synth listening — 2026-09-09

Cause: [player campaign item 14](../complete/core-player-piano-synth.md);
[packs and the synth voice](../../docs/player-sample-packs.md).
No scenario golden, status or approval record changed. A listening obligation for
two new timbres, not a request to re-approve unchanged performance JSON.

**The synth.** Compare against the sine it replaced on the same phrase. It should
now place pitch in the bass rather than disappearing on a laptop speaker, and
chords should separate instead of beating. Its onset should read as struck: bright
for a moment, then dull. A held note is deliberately LEVEL — the decay was built,
measured against the hammer-on velocity contract, and removed; if a held note
sounds like a drone, that trade is the thing to reopen, not a bug. The knobs are
the partial rolloff `1/n^1.6`, the register exponent `0.32`, and the filter's
`14 × f0` → `5 × f0` over 250 ms.

**The piano.** `Sound → Piano · Upright` on a keyboard or vocal scenario, and on
the same phrase used for the guitars. Judge its level against all four guitars:
its gain (0.205504) was set by matching energy over the shared register MIDI
55–67, which is arithmetic, not loudness. Roots run MIDI 24–107 with one velocity
layer, so soft and loud notes differ only in gain; the upstream bass sustain loops
are not implemented, so long low notes decay rather than hold. Source and derived
hashes are pinned in `public/samples/upright-piano-v1/manifest.json`.

Automated checks passed: 117 samples decode across five banks, the piano's roots
exceed every guitar's at both ends, and the velocity ratio, bend and release
timings are unchanged. No human listening verdict has been recorded.

## Sampled guitar listening — 2026-09-09

Cause: [player campaign item 12](../complete/core-player-sampled-guitar.md);
[pack and behavior](../../docs/player-sample-packs.md).
No scenario golden, status or approval record changed. This is a listening
obligation for the new timbre, not a request to re-approve unchanged performance
JSON. The user explicitly authorized implementation ahead of reviewer approvals.

Listen with Sound → Guitar on the embed twelve-bar blues, the open-strings chord,
and the guitar-technique scenarios: attacks should read as guitar, adjacent
repeated notes should vary, chords should retain independent bends, and legato
should not insert a fresh pluck. Judge volume balance against Synth. Check long
holds knowing that the five-second recordings decay rather than loop, and that
there are no dedicated muted/harmonic/legato recording layers. Source and derived
hashes are pinned in public/samples/shinyguitar-v1/manifest.json.
Automated waveform checks passed; no human listening verdict has been recorded.

### Additional guitar sources — 2026-09-09

Follow-up to [item 12](../complete/core-player-sampled-guitar.md). The user's
listening feedback was that Guitar 1 sounded banjo-like but was much better
than Synth. This is timbre feedback, not approval of the performance evidence.

Guitar 2 (Spanish nylon), 3 (Martin steel), and 4 (Fender clean electric) now
provide distinct CC0 recording sources for comparison, using the same notes and
timing. Listen to the same phrase on all four; compare body, attack, decay and
level. New packs have one layer/take per root and up to eight-second tails.
Source/output hashes and declarations are preserved alongside each pack.
No scenario golden or verification record changed; new presets still need the
listener's judgement.

## Swing feel — 2026-09-09

Owner: [core-swing-feel.md](../complete/core-swing-feel.md). One **never-seen**
scenario, `lab/11-rhythm/05-swing-feel`, and no moved golden — swing is opt-in
per document, so every existing engraving and every existing
`expected.performance.json` is byte-identical (the whole corpus regenerates
clean, which is itself the check that the metric-axis warp is inert without a
declaration).

**What a reviewer should look for.** The same eight eighth notes in all four
bars — nothing in the written notation may differ between them. Over bar 1, in
all three views, the equation `♪♪ = ⌐3¬ ♩♪` sitting **above** the `♩ = 120`
metronome mark and clear of it. Over bar 2, **nothing**: it inherits bar 1's
feel and a restatement is not a marking. Over bar 3, `♪♪ = ♪. ♪` — a dotted
eighth and a sixteenth, no bracket. Over bar 4, the word `Straight`.

In the performance evidence: every bar exactly one whole note long, every
downbeat on its quarter, and the offbeats at `1/6`/`5/12`/`2/3`/`11/12` in bar
1, at `3/16` past each beat in bar 3, and evenly in bar 4. `written[]`
`metricOffset`/`metricDuration` must be identical in all four bars — a feel
changes how notes are played, never what they are. Bar 1's numbers are
independently checkable against Guitar Pro: alphaTab plays `Triplet8th` as a
quarter-triplet plus an eighth-triplet.

## Heading marks lead the bar's opening ink — 2026-09-09

Owner: [core-heading-anchor.md](../complete/core-heading-anchor.md). **8 goldens
moved, all already `rendered`** — no `verified` approval was invalidated, so this
note records an additional cause a reviewer will see on scenarios already owed to
earlier batches.

`measureHeadingX` led `contentStartX`, the start of a bar's stretched leading
spring, rather than its first ink. With a clef and a time signature that reads
correctly, because the prefix glyphs sit between the mark and the music; with the
prefix hidden or absent the mark floated in the empty left of the bar, and where
the spring was short it crossed the barline into the previous bar. Raised from the
tab view of `lab/tab-derivation/capo` with clef and time signature hidden, where
`Capo 2` hung over blank staff. A bare bar now leads its **first onset**, and
`m.x` is a hard floor.

Moved: `lab/document/navigation-playground`, `lab/score-text/sections`,
`lab/score-text/sections-with-rehearsal-marks`, `lab/score-text/labels-with-navigation`,
`lab/score-text/labels-on-a-tab-staff`, `lab/score-text/one-bar-sections`,
`lab/navigation/numbered-bars`, and `lab/rhythm/swing-feel` (which was never-seen
already — see [Swing feel](#swing-feel--2026-09-09), and review it against this
placement rather than the one it was generated with).

**What a reviewer should look for.** Every moved mark went RIGHT, by under a staff
space in most bars — a section name, rehearsal mark or tempo mark that opens a bar
with no clef, key or time signature now begins 1.5sp before its first note instead
of 1.5sp before the invisible content anchor. Nothing whose bar shows a clef or a
signature may have moved at all; if one did, the prefix arm of the rule was
touched and should not have been. The check that matters most is the barline: no
mark may begin left of the barline of the bar it names, in any view, at any
display setting.

## A forward repeat is a barline — 2026-09-09

Owner: [core-repeat-start-barline.md](../complete/core-repeat-start-barline.md).
One **never-seen** scenario, `lab/navigation/repeat-starts-mid-system`, and **no
moved golden** — every forward repeat in the corpus opened a system with a clef
and a time signature, which is the arm that was already right. That absence is
what let the bug live: nothing rendered a mid-system repeat start at all.

**What a reviewer should look for.** Six whole notes, six bars, one system.
Bar 3 opens a repeat at an ordinary boundary: exactly ONE cluster there —
thick stroke, thin stroke, two dots — with **no plain barline behind the thick
stroke**, and the thick stroke standing where bar 2's barline would have been,
not a gap to its right. Bars 4|5 are the other arm, `:||:`: bar 4's backward
repeat (dots, thin, thick) and bar 5's forward repeat (thick, thin, dots) as two
separate clusters with clear air between them — they must NOT be merged or
overlapping. Bar 1 is the unchanged case: its `|:` follows the clef and the time
signature, as it always did. Bar 6 closes with a final barline.

Worth flipping the clearance control while reviewing: the bar-3 cluster must stay
welded to its barline at every level, which is the whole point — at wide
clearance it used to drift up to 1.8sp clear of it.

## The guitar octave lives in the part's transposition — 2026-09-11

Owner: no roadmap doc — a direct fix: a Guitar Pro import whose track was not
*named* guitar rendered an octave low. MNX pitch is sounding; the written octave now
comes from `part.transposition` (+12/+7 with `prefersWrittenPitches`), which both
importers write and the engine honours (`src/model/transposition.ts`), instead of a
treble-8vb clef guessed from the part name. Parts that state no transposition keep
the name fallback, so exactly one golden moved: `lab/22-tab-derivation/07-transposition-display-only`,
already `rendered` and already listed above.

**What a reviewer should look for.** A plain treble clef — **no "8" beneath it** —
where the golden used to show the treble-8vb glyph. The two half notes (sounding C3
and E3) sit exactly where they did, written C4 on a ledger line and E4 on the
bottom line, and the tab still reads (5,3) then (4,2): the transposition is display
metadata, so a moved fret would mean it leaked into derivation.

## Tied notes leave the tab — 2026-09-11

Owner: no roadmap doc — a direct fix: an imported Guitar Pro bar redrew every tied
note's fret, so the tab read as re-strikes that are never played (Soundslice, and tab
convention, leave them out). One **never-seen** scenario,
`lab/26-tab-rhythm/04-tied-notes-on-tab`, and **no moved golden** — nothing in the
corpus had put a tie on a fingerboard, which is how the bug lived.

**What a reviewer should look for.** In the tab and `both` views: bar 1 shows the
bass 3 once — beat 2 draws only its new strikes (D and B, both 0) with nothing on
string 6, and beat 3 draws only the G, nothing on the D string. Bars 2–6 open with a G
tied from the bar before: no digit there within a system. The second system opens
with **(0)** in parentheses on string 3 — a tie carried over the line break is shown,
so the line never begins on a silent string. The notation staff is unchanged: every
tie keeps its arc.

## Grace notes slide and hammer into the beat — 2026-09-13

Owner: no roadmap doc — a direct fix: the last bar of the *No Surprises (tutorial)*
Guitar Pro import carries a shift slide from a grace note into the chord it decorates,
and neither staff drew it. The converter was right; the engine gave graces no technique
site at all (a rule from
[core-tuplets-grace-notes](../complete/core-tuplets-grace-notes.md), written for
palm-mute ordinals and over-applied). Graces still take no ordinal, but now record a
site on both staves. One **never-seen** scenario,
`lab/25-tab-techniques/07-grace-into-the-beat`, and **no moved golden** — nothing in
the corpus had put a technique on a grace.

**What a reviewer should look for.** Bar 1 has three acciaccaturas. On tab: a slanted
slide line from the small **2** to the full **4** on string 1; a hammer-on slur from the
small **0** to the **2** on string 4; a slide line plus the legato slur from the small
**1** to the **3** on string 2. Each line starts clear of the small digit, not the
full-size gap. The full-size **2** to **5** shift slide across the barline is unchanged,
for comparison. On the notation staff the same three marks spring from the small
noteheads, the hammer-on slur on the side away from the grace's (always-up) stem, and
the technique lane clears the grace's shorter stem. Bar 2 carries no technique.

## Score labels at a lyric-relative size; voltas hold together under verses — 2026-09-13

Owner: no roadmap doc — a direct fix from *Needle of Death*, a Guitar Pro import with
verses under the tab and a volta in the next system. Two engine changes:

- **Section and rehearsal labels drop from 1.8sp to 1.5sp** (`SCORE_LABEL_SIZE_SP`),
  a step above the lyric/fret digits (1.25) and tempo text (1.3) instead of towering
  over them. Nine goldens moved, every one of them `rendered` (none was verified):
  `lab/00-document/03-navigation-playground`, `04-twelve-bar-blues`, and
  `lab/31-score-text/01`, `02`, `03`, `06`, `09`, `10`, `11`.
- **A volta bracket belongs to the row that drew it.** The row fit filed ink by its
  midpoint, and a volta's horizontal line rode into the lyric band of the system above
  while its short hooks stayed with their own — so the two moved apart (4.7sp in
  *Needle of Death*). `emitEndings` now reports ownership beside the verses'. No golden
  moved: no corpus scenario puts a volta under a verse row, so the regression lives in
  `harness/conformance/lyric-placement.test.ts`.

**What a reviewer should look for.** Every section name and rehearsal letter is visibly
smaller than before but still reads above the tempo text, and a rehearsal box still hugs
its letter (the box is sized from the same constant). In `10-labels-on-a-tab-staff` the
labels sit clear of the tab staff's capo and technique ink on all three projections.
Nothing else on these pages should have moved.

## Free text is text: plain words become directions, at the lyric size — 2026-09-13

Owner: no roadmap doc — a direct fix from *Needle of Death*, whose "Verse 1-4" over a
volta is Soundslice "outer text": plain MusicXML `<words>`, Guitar Pro beat free text.
The MusicXML importer read every head-of-bar `<words>` as a **section** (bold, big) and
the Guitar Pro importer read free text as an `other` **chord symbol**. Now:

- MusicXML: only **bold** `<words>` at the head of a bar is a section (what our exporter
  writes — `converters/fixtures/Sun-did-glide.xml` re-derived to match); every other
  `<words>` is a part `directions[]` entry with its placement, onset and staff. The
  exporter writes directions back as plain `<words>`.
- Guitar Pro: free text is a chord only when it spells one (a root and a named quality,
  or N.C.); anything else is a direction drawn above. The exporter writes text
  directions back as beat `FreeText`.
- Engine: direction text drops from 1.5sp to the lyric size, 1.25sp (`DIRECTION_SIZE_SP`).

Five goldens moved, size only: `lab/31-score-text/04-directions` and
`08-directions-stacked` (**both were verified — demoted by this change**), and
`06-directions-across-parts`, `07-directions-multi-staff`,
`lab/40-navigation/02-repeats-and-marks-on-tab` (rendered).

**What a reviewer should look for.** Every italic direction ("Play 8x", "rit.", "R.H.",
"cantabile", the stacked four) reads at the size of lyric syllables and fret digits —
smaller than the tempo text, clearly smaller than a bold section name. Stacked directions
in `08` still clear one another and the staff; `between` text in `07` still sits midway
between the staves; on the tab staff in `40-navigation/02` the text clears the digits.

## Tab columns reserve no accidentals; rolled chords reserve their wave — 2026-09-14

Owner: no roadmap doc — a direct fix. A Soundslice import of "Baby Please Don't Go"
put bar 15's first chord a quarter of the bar in on the tab view, where Soundslice sits
it against the barline: the standalone tab plan priced accidental columns the tab staff
never draws (the chord is spelled with six flats), the way it once priced a key
signature. The same change reserves leading room for an arpeggio, which previously
drew into the column before it — on both staves, since the tab staff began drawing
arpeggios the same day. Five **rendered** scenarios moved, none of them previously
verified: `lab/22-tab-derivation/05-drop-d`, `lab/22-tab-derivation/06-capo`,
`lab/25-tab-techniques/07-grace-into-the-beat`, `lab/26-tab-rhythm/02-grace-on-tab`
(`expected.tab.svg` + primitives) and `lab/32-articulations/04-arpeggiated-chords`
(`expected.svg` + primitives).

**What a reviewer should look for.** In the four tab scenarios: a digit whose note
carries an accidental in notation no longer has a blank gap to its left — the first
digit of a bar sits close to the barline, and every column's spacing is duration alone.
Nothing overlaps as a result. In `04-arpeggiated-chords`: each rolled chord's wave (and
arrowhead) has clear air between it and the previous notehead or barline, and the
chord's own accidentals still sit between the wave and the notehead. The `both` view
keeps its accidental columns — the notation staff draws them — so tab and notation stay
column-aligned there.

## The SVG carries its kind defaults once; numbers at four decimals — 2026-09-15

Owner: [core-touch-gestures.md](core-touch-gestures.md), *Performance, measured*. The
emitter (`src/engine/render/svg.ts`) now builds markup rather than DOM nodes, and the
markup declares what every primitive of a kind shares once, in a `<style>` at the top of
the SVG, instead of on every element: a glyph's font and fill, a text's fill, a line's and
a curve's stroke. The handful that differ say so inline. SVG's own initial values
(`text-anchor="start"`, `dominant-baseline="alphabetic"`) are no longer written at all,
and every number is printed at four decimals, the precision the primitives already carry.
**Every `expected*.svg` moved and no `expected.primitives.json` did** — the layout is
untouched; only the text of the drawing changed, by about a fifth of its bytes. Ten
goldens rasterised before and after in headless Chrome differ in zero pixels
(`hello-world`, `slurs`, `lyrics-multi-line`, `dynamics`, `06-capo` both, `06-bend-shapes`
tab, `12-chord-symbols`, `02-coloured-marks-and-clef-forms`, `01-bar-duration-mismatch`,
`02-repeats-and-marks-on-tab` unrolled tab). 33 previously verified scenarios
demoted: `document/01-minimal-single-note`, `pitches/01-parenthesized-accidental`, `rhythm/03-sequence-space`, `dynamics/02-accent-prefix-suffix`, `score-text/05-directions-symbolic`, `articulations/01-rare-articulations`, `navigation/01-jumps-and-signs`, `percussion/01-minimal-kit`, `spec/accidentals`, `spec/articulations`, `spec/clef-changes`, `spec/dotted-notes`, `spec/dynamic-accents`, `spec/dynamics`, `spec/full-measure-rests`, `spec/grace-note`, `spec/jumps-dal-segno`, `spec/jumps-ds-al-fine`, `spec/key-signatures`, `spec/ottavas-8va`, `spec/repeats-alternate-endings-advanced`, `spec/repeats-alternate-endings-simple`, `spec/repeats-implied-start-repeat`, `spec/repeats-more-once-repeated`, `spec/repeats`, `spec/single-note-tremolos`, `spec/slurs-chords`, `spec/slurs-targeting-specific-notes`, `spec/slurs`, `spec/ties`, `spec/time-signature-glyphs`, `spec/time-signatures`, `spec/tremolos-multi-note`.

**What a reviewer should look for.** Nothing should have moved or changed colour. The
specific things that could: coloured marks (`02-coloured-marks-and-clef-forms`) and
diagnostic badges (`01-bar-duration-mismatch`, `08-out-of-range`) keep their colours,
which are now inline styles; chord symbols, lyrics, verse labels and directions are still
in the body face, not Bravura; fret numbers stay centred on their strings (their anchor
and baseline are still written, as non-defaults); slurs, ties and hairpins are still
drawn in ink colour. In the app, selection and playback recolouring is unchanged: those
rules carry classes or `!important` and outrank the zero-specificity defaults exactly as
they outranked the attributes.

## System-start prefix at 0.25sp — 2026-09-16

Owner: [core-space-units-sp.md](core-space-units-sp.md), *First calibration
decision*. Visual calibration reduced the fixed gap between a system's opening
barline and its clef to `0.25sp`. The gap remains independent of Space; only its
fixed value changed. Goldens moved for all 124 golden-bearing, non-verified
scenarios under `scenarios/lab/` and `scenarios/spec/` (121 `rendered`, three
`draft`). The five `verified` schema-gap rejection scenarios have no engraving
and did not move, so no verification record or status changed.

**What a reviewer should look for.** At every system opening, the clef begins
`0.25sp` after the left barline on notation, tab and both projections. The smaller
prefix must not touch the barline, brace or bracket, and clef/key/time groups must
retain their internal spacing. Mid-system bar starts are unchanged. Because the
freed width is redistributed by row justification, later events may shift within
the system; system membership and row breaks should remain unchanged unless the
extra width legitimately lets another measure fit.

## Coda and double-coda navigation — 2026-09-17

Owner: [core-coda-navigation.md](../complete/core-coda-navigation.md). The initial
batch added one synthetic scenario, `lab/navigation/coda-navigation`, carrying the
eight-direction graph distilled from the cached Blackbird source without retaining
any of that score's notes or metadata. Its notation, tab, combined, performed and
unrolled goldens were new.

**What a reviewer should look for.** The first and last bars show two segno and
two coda glyphs respectively, with visible separation rather than overprinting.
The single segno and coda each draw once. The four jump captions retain their
source wording and sit at their closing barlines in notation, tab and both views.
The performed view follows the hand-stated order in `notes.md`: each To-Coda is
ignored on its first visit, the single-coda route fires after D.S. al Coda, and
the double-coda route fires after D.S.S. al Double Coda.

Follow-up placement correction, 2026-09-17: coda glyphs now place their bottom
ink one staff space above the staff instead of inheriting the segno's mismatched
SMuFL baseline. Above-staff labels and navigation marks are also retained by the
system they name during vertical tightening, preventing a section such as
Blackbird's “Bridge” from being carried into the preceding system. The same new
scenario goldens were regenerated; this remains one pending review batch.

Second visual correction: the reported “coda glyphs” in the Blackbird screenshot
were segnos, which still used the old baseline and left 2.4 spaces below their
ink. Segnos and codas now share the same bbox-derived one-space bottom clearance;
their differing SMuFL origins no longer determine visible placement. This expanded
the same pending batch to the existing scenarios `lab/score-text/labels-with-navigation`,
`lab/score-text/labels-on-a-tab-staff`, `lab/navigation/jumps-and-signs`,
`lab/navigation/numbered-bars`, `lab/navigation/ds-final-ending`,
`lab/layout/coloured-marks-and-clef-forms`, `spec/jumps-dal-segno`, and
`spec/jumps-ds-al-fine`. Review that segnos moved down without touching their staff,
and that any section/tempo stack above them moved with the target rather than
changing its internal clearance.

Third visual correction: navigation direction text (`D.S.`, `D.S. al Fine`,
`D.S.S. al Double Coda`, and the other jump captions) and `fine` now align by
their bottom ink to the same one-space-above-staff row as segno and coda glyphs.
The previous fixed baseline left captions roughly two staff spaces above the
staff; the new baseline explicitly accounts for the body font's descent. This
updates the same pending batch in `lab/score-text/labels-with-navigation`,
`lab/score-text/labels-on-a-tab-staff`, `lab/navigation/jumps-and-signs`,
`lab/navigation/ds-final-ending`, `lab/navigation/coda-navigation`,
`lab/layout/coloured-marks-and-clef-forms`, `spec/jumps-dal-segno`, and
`spec/jumps-ds-al-fine`. Review that captions and nearby destination signs read
as one row without touching the staff, and that labels stacked above them retain
their clearance.

## The Soundslice pass: score faces, inked staff, verses over the tab — 2026-10-16

Owner: no roadmap doc — the owner compared studio's *Suzanne* side by side with
Soundslice's and chose each setting by eye in a live restyle demo, then asked for it
built. Engine changes, all at once:

- **Fret digits** in Montserrat Bold (`--score-font-fret`), 1.25sp → **1.37sp** (1.2
  string gaps, Soundslice's proportion). The text primitive has two new font kinds,
  `fret` and `lyric`, so every tab golden's digits now name their own family.
- **Tab staff lines** 0.1sp → **0.13sp**, the notation staff's weight; drawn in the ink
  (`--staff-line`) rather than the muted rule colour — that part is viewer CSS and no
  golden sees it.
- **Lyrics** in Lora (`--score-font-lyric`), 1.25sp → **1.5sp**, verse pitch 2.2sp →
  **1.1 ems (1.65sp)**, priced at 0.59em a character for spacing. Applies under
  notation staves too.
- **Verses stand over a standalone tab staff** — above its bar numbers and section
  marks, clearing only the ink under their own span, with `clearance.versesAbove`
  (1.5sp at default) of extra system air over a versed staff.
- **The section marker sits over the staff and the tempo over the marker** — the
  reverse of before — in tab and notation alike.
- Direction text stays at 1.25sp (it had borrowed the lyric size).

37 goldens moved, none verified, so nothing was demoted: every `lab/20`–`26` tab
scenario, `lab/00-document/02-empty-tab-canvas`, `lab/11-rhythm/05-swing-feel`,
`lab/31-score-text/09` and `10`, `lab/40-navigation/02` and `06`, `lab/50-lyrics/01`
and `02`, and `spec/lyric-line-metadata`, `spec/lyrics-basic`, `spec/lyrics-multi-line`.

**What a reviewer should look for.** On every tab view the digits are visibly bolder
and wider and still sit inside their masks without the string line showing through a
`0` or a `4`; grace digits stay 0.6 of their neighbours. In `lab/50-lyrics/02-tab-verses`
the verses stand over each tab system, nearer their own staff than the system above,
the bar number between the words and the staff. In `lab/31-score-text/09` and `10` the
stack over a bar reads, from the staff up: navigation sign, `[A] Riff`, tempo — the
tempo is now the top line. Lyrics under notation (`spec/lyrics-*`) are in the serif,
larger, and their verse rows sit closer together without descenders touching the next
row's capitals.

## Words hang over bare notes; the stretch solver reaches its width — 2026-10-16

Owner: no roadmap doc — the owner asked, measuring Soundslice's *Suzanne*: its eighths
stay 28.2px apart under any word, and only two words that would touch push their notes
apart, to half an em of white. Ours priced every syllable's whole width into its own
note's column, so the rhythm spread unevenly under words (27–54px for the same eighths)
and fewer bars fitted a system. Now (`spacing.ts` `lyricEdges`):

- A syllable prices nothing in its own column. Verse edges in the onset-merged model keep
  each syllable `2 × lyricSidePad` (0.7sp, ≈ Soundslice's half em) clear of the next
  syllable on its own verse line, plus 0.8em when a hyphen joins them, and inside its
  bar's content. Bars with words always run through the merged model; bars where no
  edge binds keep the legacy positions.
- **The merged stretch solver now always reaches the width it is given.** It iterated up
  from stretch 0 along the binding path and stopped after 12 steps or on a spring-less
  path, leaving a justified bar's notes crammed into its left part. It now finishes from
  above when that happens. This was latent before words were involved: `spec/grand-staff`
  and `spec/organ-layout` (no lyrics) had their second bar crammed and are corrected here.

Seven goldens moved, none verified: `lab/50-lyrics/01-verse-labels`, `02-tab-verses`,
`spec/lyric-line-metadata`, `spec/lyrics-basic`, `spec/lyrics-multi-line`,
`spec/grand-staff`, `spec/organ-layout`.

**What a reviewer should look for.** Under words the notes keep their rhythm's spacing;
a long word may hang over a neighbour that carries no syllable but never touches the next
word on its line or crosses a barline, and a hyphen sits clear of both syllables it
joins. In `spec/grand-staff` and `spec/organ-layout` the second bar's notes now spread
across the whole bar instead of bunching at its start.

## Tuplet notes stretch like any notes — 2026-10-17

Owner: no roadmap doc — the owner asked why a full-width system of *Merrily Kissed the
Quaker* (every bar triplets) stopped short of the right margin, and then why anything is
"non-stretchable". The answer recorded in
[core-tuplets-grace-notes.md](../complete/core-tuplets-grace-notes.md) (open question
"A rigid triplet beside a stretched neighbour", now answered): nothing musical — the plan
saw a tuplet as one rigid column, and the renderers walked its inside. Now each inner
event is a plan column of its own with a spring for the time it takes (written value ×
ratio), listed on the item's slot as `EventSlot.inner`; `tupletColumns` is gone.

Four goldens moved, none verified: `spec/tuplets`, `lab/11-rhythm/02-tuplet-number-hidden`,
`lab/26-tab-rhythm/01-triplets-on-tab`, `lab/26-tab-rhythm/03-unplayable-inside-a-tuplet`.

**What a reviewer should look for.** Triplet notes are spaced by their duration like
their neighbours: a triplet eighth takes slightly less room than a plain eighth, a
quarter triplet slightly less than a plain quarter, and in a justified bar the triplets
stretch along with everything else instead of staying bunched. A bar that opens with a
triplet has the same air after its barline as one opening with a plain note. In the
`both` views the tab digits stay exactly under their noteheads; brackets and numbers
still span their groups.

## Repeats are played after a jump — 2026-10-19

Owner: no roadmap doc — the owner asked why the D.S. returns of *One Of These Things
First* skipped the "Verse 1, 2, 3" strain's repeats, and decided that the lab plays
repeats after every jump (reversing the player campaign's item-1 convention, recorded
in [core-campaign-player.md](core-campaign-player.md)). Two fixes rode along: a bar that
closes a repeat and carries a jump (or Fine) finishes the repeat before the jump fires,
unless it sits in a numbered ending; and a jump to the coda plays the coda's repeats.

One scenario's performed goldens moved: `lab/navigation/ds-final-ending`
(`expected.performance.json`, `expected.midi.json`, `expected.unrolled.svg`). Its
engraving goldens did not move.

**What a reviewer should look for.** The unrolled view reads bars 1, 2, 1, 3, 4, then
the return 1 (from beat 2), 2, 1, 3, stopping at the Fine three beats into that last
bar 3 — the return takes ending 1 and the repeat before ending 2. `notes.md` states the
order by hand.

## Pickup bars — 2026-11-09

Owner: [core-anacrusis](../complete/core-anacrusis.md). A first bar numbered 0 and shorter
than the next is a pickup: it draws the next bar's signature, the bar after it draws
none, a last bar completing it draws none, and it prints no number. No existing golden
moved (no scenario declared `number: 0`).

One new scenario, unverified: `lab/11-rhythm/06-pickup-bar` (`expected.svg`,
`expected.tab.svg`, `expected.both.svg`, `expected.primitives.json`,
`expected.performance.json`, `expected.midi.json`).

**What a reviewer should look for.** One 4/4, at the pickup, in all three views — not
1/4, and nothing at the next bar. The last bar has no 3/4. No number over the pickup.
The pickup's two eighths beam together and sit as one beat's worth of bar, not a
stretched 4/4 bar. The performance plays the pickup as one beat: bar 1's downbeat at a
quarter in.

## Artificial (harp) harmonics — 2026-11-14

Owner: [core-artificial-harmonics](../complete/core-artificial-harmonics.md). A non-natural harmonic
is a stopped one: the ladder derives the fret held from its node, tab draws a touched one
(artificial, tap) as its touch fret in a diamond, and notation draws every stopped one
with a diamond notehead. No existing golden moved (no scenario held a non-natural
harmonic).

One new scenario, unverified: `lab/25-tab-techniques/09-artificial-harmonics`
(`expected.svg`, `expected.tab.svg`, `expected.both.svg`, `expected.primitives.json`,
`expected.performance.json`, `expected.midi.json`).

**What a reviewer should look for.** Tab: ◇19 on the D string and ◇21 on the G string
(twice each), the touch fret drawn small inside a diamond that clears the string lines,
the plain 9s and 7s between them as ever; the seventh event reads `2◇9` — held at 2,
touched seven frets up. Notation: diamond noteheads at A4 and E5 with "A.H." over each,
no circle; the plain C♯5 and F♯4 drawn as ever. The tab shows no "A.H." word — the
diamond says it.

## Legato-slide slurs hug the string on tab — 2026-11-15

Owner: no roadmap item — a rendering fix asked for while transcribing Blackwaterside
(the opening grace 6/7 slide's arc floated in the technique lane, detached from its
digits). On a tab staff a legato slide's slur now spans digit to digit just above them,
at the hammer/pull arc's lift (`TAB_HP_LIFT_SP`), instead of sitting in the lane at the
top of the staff between the digits' edges. The notation staff is unchanged. Neither
scenario was `verified`, so none was demoted.

Two scenarios moved (`expected.primitives.json`, `expected.tab.svg`, `expected.both.svg`):

- `lab/25-tab-techniques/02-slides`
- `lab/25-tab-techniques/07-grace-into-the-beat`

**What a reviewer should look for.** Each legato slide's arc starts over the first digit
and ends over the second, a little above both, on the string the slide travels — not a
small cap up at the staff's top line. A grace digit's arc still reaches its small digit.
The slant line between the digits is unchanged and the arc does not touch it; shift
slides (no arc) are unchanged.

## Strums — 2027-01-02

Owner: no roadmap item — asked for while bringing Page's marks to Scroll. Guitar Pro's brush
stroke, which the importers used to drop, is now the standard arpeggio with
`_x.mnxLab.strum` (v6.5): a straight arrow beside the chord where a roll has a wave, played in
half the time. No existing golden moved (no scenario held one).

One new scenario, unverified: `lab/32-articulations/06-strummed-chords`
(`expected.svg`, `expected.tab.svg`, `expected.both.svg`, `expected.primitives.json`,
`expected.performance.json`, `expected.midi.json`).

**What a reviewer should look for.** On both staves, a straight arrow pointing up beside the
first chord and pointing down beside the second, each spanning only its chord's own notes; the
third chord has the wave as ever, with its arrowhead at the top. In the performance, the first
chord's notes start 1/128 apart from the lowest, the second's 1/128 apart from the highest, and
the third's 1/64 apart from the lowest.
