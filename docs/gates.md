<!-- Split out of CLAUDE.md; CLAUDE.md links here and keeps the rule that must
     hold in every session. Paths in prose are repo-root-relative. -->

# The landing gate: what a diff reaches

`npm run gate` (`tools/gate.mjs`) is landing step 5. It lists what the branch changed
since it left `origin/main` — committed, uncommitted and untracked — and runs what those
paths can reach. `--plan` prints the plan and the reasons and stops; `--full` runs
everything regardless. The rule is `planGate()`, pure and pinned by
`harness/conformance/gate-plan.test.ts`.

## Three lanes, side by side

The tests (with the converter suites and any bench) need no build; the smokes need only
the bundle; and the build's static checks (`npm run check:static`: validators, boundaries,
tsc for app, worker and harness) feed neither. So the gate runs three lanes at once —
*checks*, *static checks*, and *bundle and smokes* — each printed whole when it finishes,
failing if any fails. Together they are exactly `npm test` plus `npm run build` plus the
smokes. Measured on 2026-09-25 (paired full gates): one after another 145 and 157 s; two
lanes (tests ∥ build-then-smokes) 131–136 s; three lanes 113 s, green throughout. Six
smokes at once instead of four gained nothing: the lanes now share the machine's six
cores, so total CPU is the limit. `--sequential` runs every step in turn, streaming, which
is easier to read when chasing a failure.

To see what a change would run before making it: `npm run gate -- --plan-for <path>…` prints the
plan for those paths without touching or running anything (the tests that would import them are
the one thing it cannot list: vitest reads those from a real diff).

## The rule

| the diff touches | tests | build | smokes |
|---|---|---|---|
| only prose, plans, agent config (`roadmap/`, `research/`, `.claude/`, `*.md`) | none | none | none |
| prose a test reads (`docs/`, `README.md`, `CLAUDE.md`) | the link check | none | none |
| data read from disk (below) | **all** (`npm test`) | yes | by area |
| code (`src/`, `apps/`, `worker/`, `converters/`, `harness/`, `tools/`, `experiments/`) | what imports it (`vitest --changed`) + the source readers | yes | by area |
| the synth (`synth/`, except its top-level prose) | its own functional suite (`npm -w @mnx-lab/synth run test:gate`), plus the root tests that play through it (`SYNTH_READERS`) | yes (its shell is in the site bundle) | `synth` |
| the recording-align search (`tools/recording-align/align.py`) | as code, plus `align.py selftest` in the sync skill's MuScriptor environment (skipped, and said so, where it is missing) | yes | by area |
| anything else | **all** | yes | **all** |

**Data read from disk** runs every test because vitest's import graph cannot see it:
`scenarios/`, `public/`, `migrations/`, `spec/`, `vendor/`, `harness/{fixtures,reports,musicxml-oracle}/`,
`converters/fixtures/`, `worker/generated/`, `worker/models*.json`, `package*.json`,
`tsconfig*.json`, `*.config.ts`, `wrangler.jsonc`, `.dependency-cruiser.cjs`, and the three
HTML entry pages.

**The source readers** are tests that read source files from disk instead of importing
them, so an import graph never selects them: `architecture-boundaries`,
`audio-boundary`, `converter-matrix`, `design-tokens`, `app-icons`,
`smoke-runner`.
They run with any code change. The list was first written from a grep and was wrong
both ways — `design-tokens` and `app-icons` scan the shells' source and were missing,
`musicxml-independent` and `roster` read none — which is what the read audit below
now prevents.

**Converter suites** run when their package changes, and both run when `src/model/` or
`converters/fixtures/` does (the shared model contract).

**Listening bench suite** (`mnx-listening-bench`) runs for active performance-listening
changes (including contracts, sets and oracle JSON), shared `src/audio/` and
`src/model/`, the pinned MNX schema, root package inputs and the gate itself.
A full or unknown-path gate includes it. Its test script also typechecks the bench.
Production-to-experiment imports are already forbidden by dependency-cruiser.

**Smokes by area.** Each smoke declares `covers` in `harness/verify/run-smokes.mjs`:
the shell it drives (`workbench`, `studio`), `library` when it runs the Worker, or the
face it loads (`embed`, `lib`, `audio`). A path maps to areas: `src/workbench/` →
`workbench`; `apps/studio/` → `studio`; `worker/`, `migrations/` → `library`;
`scenarios/` → `workbench` (the corpus is bundled into it); a smoke's own file → that
smoke. Shared `src/` layers, `public/`, the converters, root configs and the shared
smoke plumbing (`harness/verify/`, `harness/browser/`) reach every smoke.

## Why it is shaped this way (2026-09-24)

Measured before it existed (`lab-faster-gates`): a full landing gate on a 6-core machine
was `npm test` ~39–65 s, `npm run build` ~15–25 s and every smoke ~55 s four at once —
and every agent's gates share those six cores. Replaying this rule over main's last 60
commits: 15% were prose and run in about two seconds; 38% were code, where
`vitest --changed` picks a median of one test file (13 of 23 picked none) plus the
source readers; 47% touched data and still run the whole suite. The worked examples:
a docs edit gates in ~2 s, a studio-only edit in ~52 s (12 of 24 smokes), a full gate
~165 s.

**Why not vitest's import graph alone.** Probed file by file, `vitest --changed`
selected **no** test for a changed golden (`expected.primitives.json`), the SMuFL
metadata, a migration, the round-trip register or a converter fixture — 81 of 153 test
files read the filesystem, and the graph sees none of it. Hence the data list: it is
the list of what tests read from disk, and it fails safe.

**Why an unknown path runs everything.** A new top-level directory or root file is
exactly the change the rule has never been asked about. Running everything costs one
slow gate; a wrong "none" costs a red `main` for every other agent.

## Keeping it honest

These are enforced, not remembered:

- **The read audit** (`harness/helpers/readAudit.ts`, a vitest setup file) records every
  repository file each test file reads through `fs` and asks the gate, per file,
  `gateReaches(path, test)`: would a change to that path alone run this test? If not,
  the test file fails, naming the path — add it to `DATA`, or the test to
  `SOURCE_READERS`. A new test runs in its author's own gate (it is a changed file), so
  the author meets this first. It also fails a declared source reader that reads no
  source. Blind spot: reads by a spawned process (dependency-cruiser, `uv`) are not
  seen; a test that spawns one is trusted, and is declared by hand if it reads source.
- **The smoke table** (`harness/conformance/smoke-runner.test.ts`): every
  `harness/verify/*-smoke.mjs` is registered in `run-smokes.mjs` — an unregistered smoke
  never runs — and every smoke's `covers` names only areas the gate maps paths to.
- **Two smoke traps are refused outright** (same test): a profile made under a literal
  `/tmp` (outside the runner's scoped `TMPDIR`: the 6.3 GB leak) and waiting for Chrome's
  `'exit'` event by hand (the teardown hang) — `stopChrome()` does it safely.
- A new top-level directory is unknown — and runs everything — until it is classified.
- A new top-level directory is unknown — and runs everything — until it is classified.
- When in doubt, `npm run gate -- --full`. The gate narrows the work; it never
  replaces judgement about what a change could break.
