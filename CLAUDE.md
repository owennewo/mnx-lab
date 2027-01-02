# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Overview

**MNX Lab** (package `mnx-lab`) — a test bench for the developing W3C MNX notation format,
with emphasis on guitar tab. Custom SMuFL/SVG rendering engine (no third-party notation
libraries), an LLM-assisted edit loop through OpenRouter, and a scenario corpus with
human-verified engravings. The repo was rebuilt from an empty slate in 2026-07 per
[roadmap/complete/lab-structure-lab.md](roadmap/complete/lab-structure-lab.md); the full
pre-rebuild tree and history live on the **`pre-rebuild` tag** — retrieve missing things
from there (`git show pre-rebuild:<path>`), never reconstruct them from memory.

The repo runs **two development loops**, and every artifact declares which it serves:

- **Implementation loop** — the spec is the constant, our code the variable. Scenarios
  are oracles; `status: verified` and the primitives goldens are verdicts about **our code**.
- **Spec loop** — our implementation is the (rough) constant, the schema the variable.
  `schema: proposed` scenarios are probes grouped by `proposal` topic; their verdicts and
  engravings are evidence about **the spec**, packaged for upstream in `spec/proposals/`.

## Running the project

```bash
git submodule update --init vendor/mnx   # the MNX spec sources (dev-time only)
npm run dev                # Vite dev server + Worker API (via @cloudflare/vite-plugin); no setup —
                           # prepares the local library, signs studio in, on this checkout's port
npm run -s dev:port        # that port: 5173 in the primary checkout, a fixed one per worktree
npm run gate               # the landing gate: tests, build, smokes this branch's diff reaches
npm run gate -- --plan     # what it would run and why, without running it (tests ∥ static checks ∥ bundle+smokes; --sequential)
npm run gate -- --plan-for <path>…   # the same for paths you have not changed yet
npm run smoke -- <names>   # browser smokes (--help lists them); each brings its own library
npm test                   # harness suites over the corpus (root vitest)
npm run check:scenarios    # corpus police
npm run verify:scenarios   # attention queue / approval writer — drive via /verify
npm run update:primitives  # regenerate layout goldens; keeps statuses honest
npm run update:corpus-evidence   # after adding/removing a scenario: goldens + every corpus-wide report
npm run update:roundtrip-register   # what a .gp save loses, remeasured; git diff is the review
npm run report:roundtrip-library -- <dir> <out.json>   # the same, over a private .gp library, reported outside the repo
npm run sync:spec          # pinned spec fixture → scenarios/spec/ (owns that tree)
npm run push:proposal -- <topic>   # inject a topic's evidence into the proposal branch
npm run update:roster      # worker/models.query.json → worker/models.json (stored queries)
npm run refresh:catalog    # refetch OpenRouter's catalog snapshot, then regenerate
npm run build              # check:static (validators + boundaries + tsc app+worker+harness) + vite build
npm run typecheck:harness  # the harness part alone (tsc over harness/; worker/ is judged by tsc -p worker)
npm run build:lib          # the mnx-lab library face → dist/lib
npm run build:embed        # the embed face → dist/embed/mnx-lab.js
npm run performances -- --latest --piece <title> --out <dir>   # what the owner last played in Follow: sound + follower log (docs/play-along.md, Performances)
npm run originals -- --list   # which pieces' YouTube originals the listener has heard, for the stars; --piece/--all listens (docs/play-along.md, Stars)
npm run smoke:lib          # npm pack → install → render SVG in Node via mnx-lab/engine
npm run deploy             # build + wrangler deploy (mnx-lab.totai.uk)
```

## Working in parallel: one worktree per agent

**Assume other agents are working in this repo right now.** `main` in the primary checkout
(`/home/williao/Work/mnx-lab`) is **shared integration space, not a workspace** — leave it
on `main` and clean. Every session that will change a tracked file takes its own worktree
**first, before the first edit**, including for "small" changes. Read-only sessions
(answering questions, reading the roadmap) stay where they are and change nothing.

```bash
git -C ~/Work/mnx-lab worktree add ~/Work/mnx-labs-worktrees/<task> -b <task> main
cd ~/Work/mnx-labs-worktrees/<task> && npm ci     # worktrees do NOT share node_modules
ln -s CLAUDE.md AGENTS.md                        # Codex + agy read AGENTS.md; gitignored
```

`<task>` is the roadmap doc's slug where the work has one (`core-vertical-density`),
otherwise a short kebab-case name. Worktrees live **outside the repo** so nothing in the
tree ever has to know they exist. **If `add` refuses, another agent already owns that
task** — pick up something else rather than working around it. `git worktree add` does not
populate `vendor/mnx`; leave it empty unless the task is in the spec loop, and run
`git submodule update --init vendor/mnx` inside the worktree if it is.

**Running things in a worktree needs no setup.** `npm run dev` prepares the local library
and signs studio in by itself, on the worktree's own port (`npm run -s dev:port`); a busy
port fails instead of drifting to the next, so a browser never shows you another
checkout. Library smokes start a private server of their own — never start `wrangler dev`
for one. **Stop whatever you start before you finish**: `workerd` ignores SIGTERM and
takes SIGKILL, and `worktree:retire` (below) sweeps anything left behind.

**Never `git stash`.** The stash stack is shared by every worktree: on 2026-09-23 two
agents stashed at once and each popped the other's work. To run old code, commit yours
(a WIP commit you amend later), then `git checkout --detach <old>` in your own worktree,
build, test, and `git checkout <task>` back.

### Landing the work

Self-merging to `main` is expected, not something to ask about — but it is the one moment
when concurrent work collides, so it runs to a fixed order. **Run it with `npm run land`
from the worktree**, which does steps 1–7 (installing the worktree's dependencies first if
it has none) and stops at the first failure; a hand-typed chain
once piped the gate through `tail`, lost its exit code and landed a red build.

1. Commit everything in the worktree; the tree must be clean.
2. `git fetch origin && git rebase origin/main` — **rebase, never merge**.
3. **Re-earn the goldens.** If the rebase touched `src/model/`, `src/engine/` or
   `scenarios/`, run `npm run update:primitives` and require `git diff -- scenarios/` to
   come back **clean**. Never hand-merge a conflict *inside* an `expected.*` file — take
   either side wholesale, regenerate, and let the diff be the verdict.
4. **Never hand-edit a `verification:` block or a `status:` field to resolve a conflict.**
   Keep `main`'s record; if your change really moved the output, `update:primitives`
   demotes it and the queue asks a human — the correct outcome.
5. Gates, once on the final rebased tree in the worktree: **`npm run gate`**. It reads
   what the branch changed against `origin/main` and runs what that reaches — the whole
   suite when data read from disk changed (scenarios, goldens, `public/`, migrations,
   fixtures, configs), the tests that import changed code otherwise, the converter
   suites the model or a converter reaches, `npm run build` for anything compiled, and
   the smokes whose shell, Worker or face the diff touches; prose alone runs the link
   check and nothing else. A path it does not recognise runs everything. Root tests
   include the complete scenario checks; `npm run check:scenarios` is the standalone
   diagnostic, not an additional gate. The rule, its evidence and how to extend it:
   [docs/gates.md](docs/gates.md).
6. `git -C ~/Work/mnx-lab merge --ff-only <task>`. **Fast-forward only** — a refusal means
   `main` moved while you were testing, so return to step 2 and run the whole sequence
   again. Never `--no-ff`, never force-push `main`, never rewrite a commit already on `main`.
7. Push `main`.

If a gate fails, stop and fix it in the worktree. Landing a red build costs every other
agent their next rebase.

### Retiring the worktree

**A worktree is deleted the moment it stops being needed** — on completion, or as soon as
it is abandoned, superseded, or turns out to be a no-op, whichever comes first.

```bash
cd ~/Work/mnx-lab && npm run worktree:retire -- <task>
```

It refuses a branch not yet merged into `main` before touching anything, then stops
everything still running from the worktree (a dev server, a smoke's
workerd — which ignores SIGTERM and would otherwise hold its port long after the tree is
gone), then runs `git worktree remove`, `branch -d` (not `-D` — it must already be
merged) and `worktree prune`, and stops at git's first refusal. A refusal is information: a dirty tree means go look at what is uncommitted before
reaching for `--force`; `branch -d` refusing means the work is not on `main` yet.
**Removal comes *before* the roadmap doc moves to `complete/`** — an item is not complete
while its worktree is still on disk.

### Reflecting on the work

After landing, name in your reply up to three things this work exposed that, if fixed,
would likely improve future agent runs or the codebase: what cost time, nearly went
wrong, or should have been caught. Each is specific: what happened, where, and the fix.
If nothing qualifies, say so in a line. Reflecting changes nothing: the human decides
what to act on, and a `proposed/` doc is still written only when asked for.

Why outside the repo, why rebase, why goldens are regenerated rather than merged:
[docs/worktrees.md](docs/worktrees.md).

## Repository shape

```
spec/                the standard + our proposals. mnx-schema.json is a verbatim copy
                     of the pinned upstream release — NEVER hand-edited;
                     mnx-lab-extensions.schema.json is the _x.mnxLab vendor schema (v6.x —
                     point releases keep the /v6 $id; docs/mnx-extensions.md names the current one);
                     proposals/<topic>/ are evidence bundles; tools/ syncs down, pushes up
scenarios/           ONE corpus format, two axes (below); manifest.json, meta.schema.json
harness/             every way the evidence is exercised — conformance/, verify/
                     (check-scenarios + verify-scenarios are the ONLY status writers),
                     render/ (PNG engravings; needs a Chrome-family browser), helpers/
src/                 the apparatus — capability layers (order below)
  model/  engine/  audio/  follow/  playalong/  edit/  corpus/  storage/  importers/  assist/  elements/  workbench/  entries/
worker/              Hono. The assist DEMO for visitors with no key of their own; studio's
                     LIBRARY API (api/library.ts + library/, over D1 + R2, behind Cloudflare
                     Access — pieces, renditions, recordings, tags; migrations/ is its schema);
                     and two reserved 501 seams (documents, auth). generated/ is schema DATA
                     precompiled from spec/, importable from any layer
converters/          npm-workspace sub-packages + fixtures/ (the three scores)
apps/studio/         the consumer product — a Lit shell over elements/ + storage/ (+ edit/'s
                     DOM-free ops, to make pieces), at /studio/
apps/viewer-embedded/ a mock host page for the embed face (smoke:embed / dev:embed-app)
roadmap/ docs/ research/ vendor/mnx    unchanged at root
```

### The layer order (machine-enforced)

```
model                                      (floor — imports nothing internal)
model → engine · audio · edit · corpus · storage · importers   (peers over the model;
                                            importers also reach converters/)
model · audio → follow                     (what a follower is told, and says back)
engine · audio · follow · model → playalong   (the play-along view: canvas, not engraving —
                                            docs/play-along.md)
edit  → assist                             (assist carries ops; edit owns them)
engine · audio · edit · playalong · model → elements   (the embeddable surface; the viewer and player
                                            import no edit/ — only the editor's host binding)
elements → workbench                       (workbench shell — leaf)
workbench · elements → entries             (build faces)
worker: model + assist only                (sibling ceiling; DOM-free)
```

`.dependency-cruiser.cjs` + `npm run check:boundaries` (inside `npm run build`) make a
violation a red build. **`workbench/` and `entries/` are leaves — nothing imports them**;
anything two shells want is first *promoted* into `elements/` or below, a deliberate,
reviewed move. `model`/`engine`/`audio` stay importable from Node — no DOM at module top
level; `engine/headless.ts` is the guarantee and the harness's entry. Lit implements `elements/`
(shadow DOM is the embeddability story) and both shells; the model, engine, audio and
editing logic remain framework-independent. **The editor's mount is a host binding** — `bindEditor` in
`src/elements/editorHost.ts`, beside `bindPlayback` — and it is the ONE editor surface: both
shells sit on it, and what a host keeps (which session is in force, the neighbouring
document, its own inspector words) plugs in through the binding's options, never a second
mount. Studio loads it behind a dynamic `import()`; the workbench, which always edits,
imports it directly. The editing logic stays in `src/edit/`, and nothing the viewer or the
player imports may reach it, so an embed that only views pays nothing for the editor.
**The binding knows nothing about what device it is on** — a touch entry bar was built and
rejected on 2026-09-20 ([roadmap/rejected/studio-editor-touch.md](roadmap/rejected/studio-editor-touch.md)),
and the standing rule is that **studio plays and does not edit on a touch device**: the
piece page declines to bind at all where the primary pointer is coarse, and that test lives
in the shell. Read the rejected doc before proposing any touch-editing surface.

### Build faces (one source tree)

| Face | Entry | Artifact |
|---|---|---|
| Workbench | `workbench/index.html` → `src/entries/main.ts` | `/workbench/` on the deployed site + Worker |
| Home | `index.html` (+ `site/site.css`) | `/` — links the three shells and `/notices/` (generated by `tools/notices.mjs`) |
| Studio | `studio/index.html` → `apps/studio/src/main.ts` | `/studio/` — Cloudflare Access at the edge |
| Synth | `synth/` workspace, its own app build (the `synthShell` plugin in `vite.config.ts`) | `/synth/` — open; see [synth/README.md](synth/README.md) |
| Embed | `src/entries/embed.ts` (`embed.html` = mock host demo) | `dist/embed/mnx-lab.js` (IIFE+ESM) — registers `elements/` only |
| Library | `src/entries/lib.ts` via `build:lib` | `mnx-lab` with subpath exports `mnx-lab/{model,engine,audio,elements}` + `mnx-lab/smufl/*` |

The trigger for graduating to independently-versioned packages is a real external
consumer needing independent versioning — a check, not a debate.

## Testing during development

- Run the smallest relevant test files or named cases while iterating, e.g.
  `npm test -- harness/conformance/edit-ops.test.ts` or add `-t "case name"`.
  Broaden checks when shared behavior changes, failures reveal wider impact, or
  coverage is uncertain. Do not routinely run full gates before and after each edit.
- Run `npm run gate` once on the final rebased tree, immediately before landing
  (`--full` when you have reason to distrust the targeting). Repeat successful checks
  only when their inputs change or a failure needs diagnosis; a moved `main` still
  requires the landing sequence again.
- Build once for the selected browser smokes: `npm run smoke -- selection inspector`.
  After the gate build, use `npm run smoke -- --built selection inspector` instead.
  `--built` requires current artifacts for every selected face; rebuild after changes.
- For a bug fix, demonstrate the regression on old code with the smallest useful test
  (commit, then check the old commit out detached — never stash; see above).
  A baseline smoke is otherwise needed only when existing behavior or harness health
  is uncertain. Do not rebuild the whole application to prove a pure unit regression.
- Install dependencies once per worktree. Repeat `npm ci` only when dependency inputs
  change or the installation is broken. Never share a mutable `node_modules` tree.
- Root tests exclude converter-package suites: run `npm -w @mnx-editor/<name> test`
  when that converter or its shared model contracts change (the gate does). Preserve the golden
  regeneration and human-verification rules below.
- Prefer assertions about behavior and invariants. Avoid source-text checks that only
  pin imports or spellings, and do not add tests solely to mirror implementation.
- A new `.mjs` module that a harness test imports needs a `.d.mts` beside it declaring
  what the test uses (`harness/verify/chromeBin.d.mts`, `tools/devServer.d.mts`): the
  harness type check is strict and fails the gate with TS7016 otherwise.

## The corpus: one format, two axes

Each scenario is a directory (`meta.json`, `document.mnx.json`, optional
`expected.primitives.json` + `expected.svg` (+ `expected.tab.svg` + `expected.both.svg`)
goldens and `notes.md`) with **two orthogonal axes** in meta:

- **`origin`**: `mirrored` (generated from the pinned spec by `sync:spec`, which owns
  the whole `scenarios/spec/` tree — hand-edit forbidden) | `local` (ours, under
  `scenarios/lab/<category>/`). `spec/` vs `lab/` is an *ownership boundary*, not a
  taxonomy.
- **`schema`**: `published` (default) | `proposed` — which schema judges
  `expect.standard`. `proposed` **must** name its `proposal: <topic>` and
  `spec/proposals/<topic>/` must exist; `mirrored` is always `published`.
  `check-scenarios` enforces all of this.

Three rules that must hold in every session:

- **Verification is a human assertion with provenance.** `status: verified` and the
  `verification:` record are written **only** by `harness/verify/verify-scenarios.mjs` —
  never by hand, anywhere, for any reason. The approval flow is the conversational
  **`/verify` skill** (`.claude/skills/verify/`); there is no human-facing CLI.
- **The goldens are the crown jewels.** Any move or refactor of `model/`/`engine/` must
  reproduce them byte-identically (`npm run update:primitives`, then a clean
  `git diff -- scenarios/`); a mismatch stops the line — never "close enough".
- **Verification debt is decoupled from the work that caused it.** An item may reach
  `complete/` owing approvals if the batch is registered in the standing ledger
  [roadmap/inprogress/lab-verify.md](roadmap/inprogress/lab-verify.md).

How the status transitions work, what each golden pins that the others structurally cannot
see, and why `expected.both.svg` is text rather than pixels:
[docs/corpus.md](docs/corpus.md). The initial 57/57 sweep in
[roadmap/complete/lab-spec-approval.md](roadmap/complete/lab-spec-approval.md) is still the
recipe for verifying renderer features.

## The workbench (`src/workbench/`) — review-first, no backend

Home is the **attention queue**; every scenario has a stable deep link
(`#/scenario/<id>`; the staff view and repeats mode are per-browser localStorage
preferences, not link state); `#/objects` is the coverage map. Tab views
exist only when the strings are KNOWN — **no instrument is ever assumed**. Theming is
`light-dark()`, never an attribute.

**The workbench has no backend — by rule.** It must stay fully functional from static
build output alone: the corpus is committed JSON, the only browser persistence is
localStorage UI preferences, and every verification write happens through harness
scripts editing repo files — git is the database and the audit trail. The real API layer
(documents, auth, sync) belongs to **studio**
([apps/studio/README.md](apps/studio/README.md)) on the reserved seams.

The queue, the panel's five-band frame, `#/objects`, the topic grouping, document focus,
the compare pane and the theming rationale: [docs/workbench.md](docs/workbench.md).

## AI editing flow — one loop, two paths

`src/assist/stream.ts` is the **designated single entry point** and it picks the path:
the user's key runs `src/assist/editLoop.ts` browser-direct against OpenRouter; no key
POSTs to the Worker's demo. Both paths yield the same `src/assist/protocol.ts` frames,
so a caller tells them apart only by the `demoMode`/`mockMode` stamp on the done frame.
**An unstamped done frame means the user's own key paid for it.**

Three rules that outlive the details: **never restore a hardcoded `fetch` to the loop**
(the injected `ChatTransport` is what makes it testable); **the loop uses the published
schema only** — never teach the LLM proposed-schema fields; and **`worker/models.json`
is generated** — hand-editing the roster is a red test (`npm run update:roster`).
`workbench/` may reach the Worker only through `assist/` and `storage/` (optional library reads).

The self-correction loop, the validator/CSP/model-selection machinery and the
`anyOf` error filtering: [docs/assist-loop.md](docs/assist-loop.md).

## Rendering (custom SMuFL/SVG engine)

Pipeline: layout → primitives → SVG. `src/engine/layout/{notation,tab}.ts` are pure
functions emitting staff-space primitives; `src/engine/render/svg.ts` is the dumb
emitter. **All horizontal spacing** lives in `src/engine/layout/spacing.ts` — tune the
named knobs, never per-renderer grid math. Tab-staff emission lives ONCE in
`src/engine/layout/tabStaff.ts` — extend it there, never fork it. Layouts render
**forgivingly**: unsupported content degrades to a placeholder plus a per-measure badge,
never a silent clamp. Everything renders into shadow DOM. Do **not** reintroduce VexFlow
or any notation library.

The `both` single-system walk, the fret/string derivation ladder, diagnostic severities
and the note↔JSON cross-highlight: [docs/rendering.md](docs/rendering.md).

## MNX types and `_x.mnxLab` (v6.x)

Types: `src/model/mnx.ts`. **Documents are written as `.mnx.json`** (`.json`/`.mnx`
accepted on read; helpers in `converters/musicxml-mnx/src/common/mnxFile.ts`).
Everything published MNX can't express lives under the one vendor key **`_x.mnxLab`** (the
`_x` sub-key names a vendor, not a feature). Version numbers drift in prose: the pinned
`spec/mnx-schema.json` says which MNX release it is in its `$id`, and
[docs/mnx-extensions.md](docs/mnx-extensions.md)'s title says which `_x.mnxLab` point release
is current — trust those over any "v19" or "v6.2" written elsewhere, including below. **Extend `_x.mnxLab` and its schema — never
standard MNX fields.**

The invariants: note-level **flat** `string`/`fret`/`fingering`, where the **string is
the authoritative choice** and `fret` is optional and non-authoritative (validation only);
part-level flat `strings[]`/`capo`; **single-source** — no TAB clefs, no duplicated
staves; only `tab.technique` and `tab.staffKind` stay under the `tab` sub-namespace.
**Five placement points** — note, part, arpeggio, global measure, and the **document root**, where
v6.2 put `work` (what the piece is) and `encoding` (what wrote the file). Document
metadata is read from the DOCUMENT, never from a host wrapper, and **nothing in the
layout engine reads `work`** — the printed title is `scores[].name`, a layout label.
Blocks are shaped like the standard objects they draft (camelCase, `rhythmic-position`,
note-id references) so adoption deletes the wrapper. Saved documents upgrade v1→…→v6 on
load via `src/model/upgradeTabExtension.ts`.

Schema: `spec/mnx-lab-extensions.schema.json`. The full shape, the register and the
rationale: [docs/mnx-extensions.md](docs/mnx-extensions.md).

## The spec loop: sync down, push up

`vendor/mnx` is the spec repo as a submodule, **pin only**, and it is never checked out
to a proposal branch. A build **may read it but must never require it**. Upstream is a
*generated* site (Django fixture `doctools/data.json`); a spec change edits the fixture,
never `mnx-schema.json` by hand. Reading it, moving the pin, the worktree recipe and the
doctools/`uv` setup: [docs/mnx-spec-submodule.md](docs/mnx-spec-submodule.md).

- **`npm run sync:spec` (down)**: pinned fixture → `scenarios/spec/` mirrored scenarios
  (+ prose-drift tripwire in `spec/spec-prose.json`).
- **`node spec/tools/push-proposal.mjs <topic>` (up)**: injects a topic's scenarios,
  our engravings and `coversDefs` joins into the proposal branch's fixture, byte-stable.
  Proposal branches live in **git worktrees** (`~/Work/mnx-proposals/<branch>`).
- **On adoption**: move the pin, re-vendor, `sync:spec` mirrors the examples back down,
  the local scenarios retire, and `mnx-schema.proposed.json` + every
  `"schema": "proposed"` declaration are deleted.
  [#529](https://github.com/w3c-cg/mnx/pull/529) is the worked precedent.

## Converters

`converters/*` are npm workspaces; their CLIs are Node-only. **Home-grown importers may
enter the app build** — the workbench opens `.gp`/`.gpx`/`.gp3-5` by running
`guitarpro-mnx`'s clean-room importer (`src/cleanRoom.ts` → `gpif/`, `gp345/`) in a lazy
web worker (`src/importers/guitarProImporter.worker.ts`), and `.musicxml`/`.mxl`/`.xml`
through `musicxml-mnx` in its own (`musicXmlImporter.worker.ts`, which imports
`import/musicxml.ts` + `common/mxl.ts` directly — the package index drags in Node-only
`fs`). `src/importers/` is the layer both shells open files through — a local file or a
library piece's canonical `.gp`, since **the mnx-lab service stores sources, never derived
MNX** (MNX is the working format, not yet the storage format; the reader converts). **Third-party codecs may not:
alphaTab is a devDependency of `converters/guitarpro-mnx`, kept only as the
differential-parity oracle for its tests (`src/import/gp.ts`, `src/export/gp.ts` — the
live paths are `cleanRoom.ts` and `gpif/fromMnx.ts`), and must never reach `src/` or any
bundle.** Shared fixtures in
`converters/fixtures/` — **authored as Guitar Pro** (`.gpx` sources; `.mnx.json` derived
via `guitarpro-mnx --import`, `.xml` via `musicxml-mnx --export`). Reference-fixture round trips are tested, with normalization accounted for; this is not a
corpus-wide losslessness guarantee. The [round-trip register](harness/fixtures/roundtrip-register.json)
records the measured Guitar Pro storage losses. Six traps, all of which have bitten:

- Note ids are legitimately rewritten by the MusicXML split — compare technique targets
  by **resolution, not string equality**.
- **Guitar Pro string numbering is inverted** relative to `_x.mnxLab` — go through
  `converters/guitarpro-mnx/src/common/tuning.ts`, never open-code it.
- MusicXML allows `<lyric>` on rests — never assume pitched notes.
- Tuplets and grace notes are **containers in MNX, per-beat/per-note flags in both file
  formats**, so each direction collapses or expands a run — the same asymmetry as voltas,
  solved the same way ([roadmap/complete/core-tuplets-grace-notes.md](roadmap/complete/core-tuplets-grace-notes.md)).
- **A `.gp` studio STORES is not the `.gp` it hands a person.** Storage exports go through
  `exportForStorage` / `checkStorage` (`src/importers/`), which use the converter's
  `STORAGE_EXPORT_OPTIONS` — the download defaults tidy a score for a reader, and a tidied
  file does not read back as the document that was saved
  (`harness/fixtures/roundtrip-register.json` is the evidence, `npm run
  update:roundtrip-register` remeasures it).
- **`_x.mnxLab.encoding` is stamped by whoever writes the file, never forwarded** — so a
  round trip replaces it, and comparisons of a committed document against a re-import
  must discount it. Its **date is opt-in** (`--encoding-date`): derived files are
  committed, and a timestamp makes every regeneration a diff.

CLI: `npx --no -- musicxml-mnx|guitarpro-mnx --import|--export <file> [--output out] [--encoding-date]`
(derived output names refuse to overwrite). The `--` matters: without it npm keeps
`--import`/`--output` for itself and the CLI prints its usage. The bin is the built
`dist/cli.js`, so build the package first in a fresh worktree.

## Conventions

- **Model choice.** The workhorse is **Claude Opus on high effort**: the default for
  sessions, subagents, experimenters and auditors alike. **Claude Fable and OpenAI's
  Astra models are expensive**; don't launch them unless there is a very strong reason,
  and state the reason when you do. Where a rule asks for a *different* model (an oracle
  audit, an independent review), pick a cheaper model that is genuinely different from
  the author's, such as Sonnet or an OpenAI Sol model, never Fable or Astra by default.
- **`.ts` extensions in imports are required** (`moduleResolution: bundler`).
- **Decorator config**: `experimentalDecorators` + `emitDecoratorMetadata` for Lit —
  don't flip to standard decorators without testing the whole tree.
- The clean-room shell is plain Lit — no Web Awesome, no other UI kit.
- Tests: root vitest = `harness/`; converter packages run their own
  (`npm -w @mnx-editor/<name> test`). The Worker's **library routes are tested** in
  `harness/conformance/` over Miniflare's local D1/R2 with signed identities
  (`library*.test.ts`, `piece-*.test.ts`, `recording-management.test.ts`); the assist demo
  and the UI have no unit tests. The UI's proof is the real-browser smokes in
  `harness/verify/*-smoke.mjs` (`npm run smoke -- <names>` or `npm run smoke:<name>`);
  `npm run gate` picks the ones a diff reaches by the areas each declares in
  `run-smokes.mjs`, so a new smoke declares its `covers`. Their traps are all harness facts rather
  than facts about the code, and every one has cost a debugging session: a glyph's box is
  its whole em square, navigating to the same `#fragment` does not reload, scrolling
  detaches a held node, and a throw from `finally` replaces the failure being reported —
  [docs/browser-smokes.md](docs/browser-smokes.md). Those that need the library bring
  their own (`harness/verify/localLibrary.mjs`): **never start `wrangler dev` for a smoke.**
- `dist/` is gitignored build output. The scratch site for proposal verification comes
  from `makesite` in the worktree, not from this repo.
- **Git**: one worktree per agent, rebase, `--ff-only` self-merge to `main`, worktree
  deleted before the roadmap doc moves to `complete/` — *Working in parallel* above
  governs every session that edits a tracked file.

## Research loops: experiment, audit, review

Research that iterates on an algorithm against measured evidence runs as a loop with
separate roles. This is the general approach; `experiments/performance-listening/` is
the current instance, and its documents are the reference:

- **The user sets direction** and approves anything that loosens a contract, sets gates
  or decides product questions. Their directions are quoted into a repository record
  before the work they shape ends.
- **Experimenters** run one numbered experiment each, from pre-registration to landed
  record ([PROMPT_EXPERIMENTER.md](experiments/performance-listening/PROMPT_EXPERIMENTER.md)).
  The pre-registration lands before anything runs, and results are appended below it.
- **Auditors** check every new evaluator oracle before anything is judged by it
  ([AUDITING_AN_ORACLE.md](experiments/performance-listening/AUDITING_AN_ORACLE.md)).
- **A process reviewer** checks, after each experiment or batch, that the process was
  followed, that the claims follow from the evidence, and that the loop still measures
  what the user wants. It fixes process documents directly and brings course
  corrections to the user ([PROMPT_REVIEWER.md](experiments/performance-listening/PROMPT_REVIEWER.md),
  recorded in [reviews.md](experiments/performance-listening/reviews.md)).
- Audits and reviews are done by a session that did not write what it checks, on a
  different model where possible. State lives in the repository (research log, ledger,
  reports, reviews), never in a model's memory.
- The user may ask for a **batch** of experiments, often five, with a goal and no review
  in between; the batch stops where it needs the user, and the reviewer then assesses
  the batch as a whole.
- Whoever launches a session states its model and tool; the records carry it. Model choice
  follows *Conventions → Model choice* above.

## Making a piece from a score: `tools/recording-align`

A library piece can be made without an importable file: **tab text** (`score.tab.txt`, a
small reviewable bar-by-bar format, `tools/recording-align/tabText.ts`) is read off a video's
on-screen notation or off a tab PDF, then `align.ts build` checks it and makes the `.gp`
studio stores, and `align.ts create` makes the piece. For a PDF exported by a notation program
(not a scan), **`align.ts pdf --pdf <file>` drafts the tab text from the PDF's own text** —
frets by string and bar, grace notes, harmonics, repeats, section labels, tuning, tempo — so
only the rhythm and voices are read by eye, and it checks a built transcription against the
page afterwards. The tools run under vite-node, not plain `node` (`npx vite-node --config
vitest.config.ts tools/recording-align/align.ts -- <command>`). The same directory syncs a
recording to a piece; the **`/sync-recording` skill** drives both, and
[tools/recording-align/README.md](tools/recording-align/README.md) documents every command.
An arranger's sold score read this way belongs in the owner's private library, never in
`scenarios/`. For a song, **`lyrics.py hear` + `align.ts lyrics`** put what the singer sings on the
notes: Parakeet hears the separated voice with word times, and the recording's sync places each word
on its note, as lyric-panel text studio's parser checks (README, "Lyrics from a recording"). Saves
go through **`align.ts checkpoint`**, which refuses any change to a bar the edit does not name
(`--bars none --settings` for an edit outside the bars, such as the title).

## The glow-up log: improving the owner's pieces

[GLOWUP_LOG.md](GLOWUP_LOG.md) records which pieces in the owner's studio library have
been through which treatment — a `/sync-recording` sync, the form fixed to what the
recording plays, the notes checked against the recording, lyrics entered. **Any session
that changes a library piece by one of these treatments updates it in the same session**:
the piece's ledger row, and a dated entry in its Log (what was done, the numbers, the
checkpoints left, what is still open). A sync run still records its numbers in
`tools/recording-align/RUNS.md`; the log links the run rather than repeating it. The log
is a tracked file, so its update goes through a worktree and the landing sequence like
any other edit. "What should I glow up next" answers from the ledger: ▶ pieces first,
then the fewest treatments.

## Roadmap-driven development

Interpret roadmap-shaped requests against `roadmap/`: "add to the roadmap" → new doc in
`roadmap/proposed/` + index line; "what's next" → propose from `inprogress/` +
`proposed/`; finished efforts move to `complete/`. The buckets, the mandatory
`studio-`/`workbench-`/`core-`/`spec-`/`lab-` prefixes, what `low-priority/`, `rejected/`
and campaigns mean, and Claude's authority to demote a near-zero-value `proposed/` doc to
`rejected/` on its own judgement are all defined in
[roadmap/README.md](roadmap/README.md) — read it before filing or moving a doc.

Three rules it does not carry, because they govern how you behave rather than how the tree
is filed:

- **"What's next" answers from `proposed/` itself.** Reach into `proposed/low-priority/`
  only when asked for the whole field, or when something there is a named dependency of
  the item in hand.
- **A `proposed/` doc is written only when it is asked for.** Noticing future work during
  a task is not a mandate to file it: name it in the reply and let the human decide. A
  finished item's own follow-ups, a tempting refactor, and an idea that arrived mid-review
  are not the ask. `proposed/` is the record of what was *chosen*, so a doc nobody
  recognises costs the next reader more than the idea was worth.
- **Campaigns carry three things**: the shared contract their items follow, the index,
  and a running progress + learnings log appended as items land, so later items start
  smarter than earlier ones. "Add to campaign X" → a new index row; closing an item → its
  learnings entry. An indexed proposal names its campaign and inherits its contract.
- **Standing docs live in `inprogress/` and never move to `complete/`** — they record an
  obligation rather than a work item. Closing an item that moved a golden means
  **registering the batch** in
  [roadmap/inprogress/lab-verify.md](roadmap/inprogress/lab-verify.md) first (cause,
  scenario set, what a reviewer should look for), with a two-way link between the two
  docs. Registration is not pre-approval, and the hand-edit ban above is unchanged.
