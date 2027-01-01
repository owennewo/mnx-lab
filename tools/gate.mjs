// The landing gate, targeted: read what this branch changed against
// origin/main and run the tests, build and smokes that can see it — all of
// them when a change reaches data every test reads, none when it is prose.
// The rule and the evidence behind it: docs/gates.md.
//
//   npm run gate               run it
//   npm run gate -- --plan     say what would run, and why, and stop
//   npm run gate -- --full     everything, whatever changed
//   npm run gate -- --plan-for <path>…   what it would run if those paths changed (runs nothing)
//   npm run gate -- --sequential   one step after another (for reading a failure's output in order)
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { planSmokes, smokeCoverage } from '../harness/verify/run-smokes.mjs';

const ROOT = fileURLToPath(new URL('../', import.meta.url));

// Read from disk by tests rather than imported, so vitest's import graph
// cannot see a change to them: any one of these runs the whole suite.
const DATA = [
  /^scenarios\//, /^public\//, /^migrations\//, /^spec\//, /^vendor\//, /^\.gitmodules$/,
  /^harness\/(fixtures|reports|musicxml-oracle)\//, /^converters\/fixtures\//,
  /^worker\/generated\//, /^worker\/models[^/]*\.json$/,
  /^package(-lock)?\.json$/, /^tsconfig[^/]*\.json$/, /^[^/]*\.config\.ts$/, /^wrangler\.jsonc$/,
  /^\.dependency-cruiser\.cjs$/, /^(studio|workbench)\/index\.html$/, /^embed\.html$/,
  // The home and notices pages and their sources (core-campaign-synth Phase 3).
  /^index\.html$/, /^notices\//, /^site\//, /^(NOTICE|LICENSE)\.md$/,
];
// Tests that read SOURCE from disk (a boundary check, a source census, a token
// scan of the shells' styles), so a code change reaches them without an import:
// they run with any code change. harness/helpers/readAudit.ts keeps this list
// true both ways — an undeclared reader fails, and so does a declared one that
// reads no source (unless it spawns a tool, whose reads it cannot see).
export const SOURCE_READERS = [
  'architecture-boundaries', 'audio-boundary', 'converter-matrix',
  'design-tokens', 'app-icons', 'smoke-runner',
].map(name => `harness/conformance/${name}.test.ts`);
// The only test that reads prose: the link check. (keymap-docs was listed too,
// but reads no markdown — it is reached by import like any other.)
const MARKDOWN_TESTS = ['local-markdown-links'].map(name => `harness/conformance/${name}.test.ts`);
const MARKDOWN_READ = /^(docs\/|README\.md$|CLAUDE\.md$|apps\/[^/]+\/README\.md$)/;
// Prose, plans and agent configuration: nothing builds, imports or reads them.
const INERT = /^(docs\/|roadmap\/|research\/|\.claude\/)|^[^/]+\.md$|^apps\/[^/]+\/README\.md$|^\.gitignore$|^\.dev\.vars\.example$/;
// Code the build and vitest's import graph see.
const CODE = /^(src|apps|worker|converters|harness|tools|experiments)\//;
// The synth (synth/, core-campaign-synth.md S12): its own workspace and runner, like the
// converters. Any change there except its prose runs its functional suite, the build (its
// shell is in the site bundle) and the `synth` smoke; its timing-based cost check, benchmark
// and DSP reproducibility check stay manual (they need a quiet machine or the FAUST compiler).
const SYNTH = /^synth\//;
// The recording-align search (tools/recording-align/align.py): Python, so no import graph reaches it.
// Its selftest (synthetic performances with known bar lines, ~1 min) runs when it changes, in the
// MuScriptor environment the skill uses; a machine without that environment skips it, and says so.
const ALIGN_PY = /^tools\/recording-align\/align\.py$/;
export const ALIGN_PYTHON = path.join(os.homedir(), '.venvs', 'muscriptor', 'bin', 'python');
const SYNTH_PROSE = /^synth\/[^/]+\.md$/;
// Root tests that play mnx-lab's performances through the synth (they read its WASM and data
// from disk, which vitest's import graph cannot see): they run with any synth change.
export const SYNTH_READERS = ['contract-stream', 'host-backend', 'host-instruments', 'mix-layers', 'play-along-listening', 'tick'].map(name => `harness/conformance/${name}.test.ts`);

/** The areas a smoke may declare in `covers` (harness/verify/run-smokes.mjs). Playback in
 *  src/audio is reached through the shared src/ layers, which run every smoke. */
export const SMOKE_AREAS = ['workbench', 'studio', 'library', 'embed', 'lib', 'synth', 'home'];

const SHARED_SRC = /^src\/(model|engine|audio|edit|elements|storage|importers|corpus|assist)\//;
const CONVERTERS = ['guitarpro-mnx', 'musicxml-mnx'];

/** Which smoke areas a path reaches; `all` when it could reach any of them. */
function smokeAreas(file, coverage) {
  const own = coverage.filter(smoke => smoke.files.includes(file));
  if (own.length) return own.map(smoke => `smoke:${smoke.name}`);
  if (SHARED_SRC.test(file) || /^public\//.test(file) || /^converters\/(?!fixtures\/)/.test(file)) return ['all'];
  if (/^(package(-lock)?\.json|tsconfig[^/]*\.json|vite\.config\.ts|wrangler\.jsonc|worker\/generated\/)/.test(file)) return ['all'];
  if (/^harness\/(verify|browser)\//.test(file)) return ['all'];
  // Only studio's play-along page listens and follows.
  if (/^src\/(follow|playalong)\//.test(file)) return ['studio'];
  if (/^src\/workbench\/|^workbench\/|^src\/entries\/main\.ts$/.test(file)) return ['workbench'];
  if (/^apps\/studio\/|^studio\//.test(file)) return ['studio'];
  if (/^src\/entries\/embed\.ts$|^vite\.embed\.config\.ts$|^embed\.html$|^apps\/viewer-embedded\//.test(file)) return ['embed'];
  if (/^src\/entries\/lib\.ts$|^vite\.lib\.config\.ts$/.test(file)) return ['lib'];
  if (/^(worker|migrations)\/|^tools\/library-local-auth\.mjs$/.test(file)) return ['library'];
  if (SYNTH.test(file) && !SYNTH_PROSE.test(file)) return ['synth'];
  if (/^index\.html$|^notices\/|^site\/|^(NOTICE|LICENSE)\.md$|^tools\/notices\.mjs$/.test(file)) return ['home'];
  // The corpus is bundled into the workbench, which the workbench smokes open.
  if (/^scenarios\//.test(file)) return ['workbench'];
  return [];
}

/**
 * The plan for a set of changed paths. Pure: the one thing it cannot know —
 * which test files import a changed module — is left as `tests.mode: 'changed'`
 * for the caller to resolve with vitest.
 */
export function planGate(files, { full = false } = {}) {
  const coverage = smokeCoverage();
  const reasons = [];
  const unknown = files.filter(file => !INERT.test(file) && !CODE.test(file) && !SYNTH.test(file) && !DATA.some(re => re.test(file)));
  if (full || unknown.length) {
    if (unknown.length) reasons.push(`unrecognised paths run everything: ${unknown.join(', ')}`);
    else reasons.push('--full');
    return {
      tests: { mode: 'full' }, converters: CONVERTERS, listeningBench: true, synth: true, alignSelftest: true, build: true,
      smokes: coverage.map(smoke => smoke.name), reasons,
    };
  }
  const data = files.filter(file => DATA.some(re => re.test(file)));
  const code = files.filter(file => CODE.test(file) && !data.includes(file));
  const markdown = files.filter(file => MARKDOWN_READ.test(file));

  let tests;
  if (data.length) {
    tests = { mode: 'full' };
    reasons.push(`data read from disk changed (${data.slice(0, 3).join(', ')}${data.length > 3 ? ', …' : ''}): every test`);
  } else if (code.length) {
    tests = { mode: 'changed', always: [...SOURCE_READERS, ...(markdown.length ? MARKDOWN_TESTS : [])] };
    reasons.push('code changed: the tests that import it, plus the source readers');
  } else if (markdown.length) {
    tests = { mode: 'files', files: MARKDOWN_TESTS };
    reasons.push('prose read by tests changed: the link check only');
  } else {
    tests = { mode: 'none' };
    reasons.push('nothing any test reads changed');
  }

  if (files.some(file => SYNTH.test(file) && !SYNTH_PROSE.test(file))) {
    if (tests.mode === 'none') tests = { mode: 'files', files: SYNTH_READERS };
    else if (tests.mode === 'files') tests = { ...tests, files: [...tests.files, ...SYNTH_READERS] };
    else if (tests.mode === 'changed') tests = { ...tests, always: [...tests.always, ...SYNTH_READERS] };
    if (tests.mode !== 'full') reasons.push('synth changed: the root tests that play through it');
  }

  const converters = files.some(file => /^src\/model\/|^converters\/fixtures\//.test(file))
    ? CONVERTERS
    : CONVERTERS.filter(name => files.some(file => file.startsWith(`converters/${name}/`)));
  if (converters.length) reasons.push(`converter suites: ${converters.join(', ')}`);

  // The synth's shell is part of the site bundle its smoke loads.
  const build = data.length > 0 || code.length > 0 || files.some(file => SYNTH.test(file) && !SYNTH_PROSE.test(file));
  if (!build) reasons.push('no build: nothing it compiles changed');

  const areas = new Set(files.flatMap(file => smokeAreas(file, coverage)));
  const smokes = areas.has('all')
    ? coverage.map(smoke => smoke.name)
    : coverage.filter(smoke => areas.has(`smoke:${smoke.name}`) || smoke.covers.some(area => areas.has(area))).map(smoke => smoke.name);
  reasons.push(smokes.length === coverage.length ? 'every smoke' : smokes.length ? `smokes for ${[...areas].join(', ')}` : 'no smokes');
  const listeningBench = files.some(file => /^experiments\/performance-listening\/(?!archive\/)|^src\/(audio|model)\/|^package(-lock)?\.json$|^spec\/mnx-schema\.json$|^tools\/gate\.mjs$/.test(file));
  if (listeningBench) reasons.push('listening bench: whole workspace suite (including disk-read contracts and oracles)');
  const synth = data.length > 0 || files.some(file => SYNTH.test(file) && !SYNTH_PROSE.test(file));
  if (synth) reasons.push('synth: its functional suite');
  const alignSelftest = files.some(file => ALIGN_PY.test(file));
  if (alignSelftest) reasons.push('recording-align search changed: its selftest');
  return { tests, converters, listeningBench, synth, alignSelftest, build, smokes, reasons };
}

/**
 * Would a change to `file` alone make the gate run `test`, for a test that
 * READS the file from disk? An import is vitest's to follow; a read is not, so
 * only a full suite, the prose checks' file list or the declared source readers
 * can reach it. harness/helpers/readAudit.ts asks this of every read a test makes.
 */
export function gateReaches(file, test) {
  const { tests } = planGate([file]);
  return tests.mode === 'full' ||
    (tests.mode === 'files' && tests.files.includes(test)) ||
    (tests.mode === 'changed' && tests.always.includes(test));
}

const git = args => spawnSync('git', args, { cwd: ROOT, encoding: 'utf8' }).stdout.trim();

/** What this checkout changed since it left origin/main, committed or not. */
function changedFiles(base) {
  const since = git(['merge-base', base, 'HEAD']);
  if (!since) throw new Error(`No merge base with ${base}; fetch it first.`);
  const listed = [
    ...git(['diff', '--name-only', since]).split('\n'),
    ...git(['ls-files', '--others', '--exclude-standard']).split('\n'),
  ];
  return { since, files: [...new Set(listed.filter(Boolean))].sort() };
}

/** Scenario directories this branch adds (their meta.json is new since `since`). */
function addedScenarios(since) {
  const added = [
    ...git(['diff', '--name-only', '--diff-filter=A', since]).split('\n'),
    ...git(['ls-files', '--others', '--exclude-standard']).split('\n'),
  ];
  return [...new Set(added.filter(file => /^scenarios\/.+\/meta\.json$/.test(file)).map(file => path.dirname(file)))].sort();
}

function run(label, command, args) {
  console.log(`\n▶ ${label}\n> ${command} ${args.join(' ')}`);
  const child = spawnSync(command, args, { cwd: ROOT, stdio: 'inherit' });
  if (child.status !== 0) {
    console.error(`\n✗ gate failed at: ${label}`);
    process.exit(child.status ?? 1);
  }
}

function testFiles(tests, since) {
  if (tests.mode === 'files') return tests.files;
  if (tests.mode !== 'changed') return [];
  const listed = spawnSync('npx', ['vitest', 'list', '--filesOnly', '--changed', since], { cwd: ROOT, encoding: 'utf8' });
  if (listed.status !== 0) throw new Error(`vitest list failed:\n${listed.stderr}`);
  const affected = listed.stdout.split('\n').map(line => line.trim()).filter(line => line.endsWith('.test.ts'))
    .map(line => path.relative(ROOT, line.replace(/^file:\/\//, '')));
  return [...new Set([...affected, ...tests.always])].filter(file => fs.existsSync(path.join(ROOT, file))).sort();
}

async function main() {
  const args = process.argv.slice(2);
  const full = args.includes('--full');
  const baseAt = args.indexOf('--base');
  const base = baseAt >= 0 ? args[baseAt + 1] : 'origin/main';
  // --plan-for <path>…: what the gate would run if those paths changed, without changing them
  // (a probe edit was the only way to see a lane before: run 19's align selftest).
  const forAt = args.indexOf('--plan-for');
  const hypothetical = forAt >= 0 ? args.slice(forAt + 1).filter(arg => !arg.startsWith('--')) : null;
  if (hypothetical && !hypothetical.length) throw new Error('--plan-for needs at least one path');
  const { since, files } = hypothetical ? { since: null, files: hypothetical } : changedFiles(base);
  const plan = planGate(files, { full });
  const tests = hypothetical
    ? (plan.tests.mode === 'files' ? plan.tests.files : plan.tests.mode === 'changed' ? plan.tests.always : [])
    : testFiles(plan.tests, since);

  console.log(hypothetical
    ? `gate: planned for ${files.join(', ')}${plan.tests.mode === 'changed' ? ' (plus whatever test imports them: vitest decides that from a real diff)' : ''}`
    : `gate: ${files.length} path(s) changed since ${base} (${since.slice(0, 8)})`);
  for (const reason of plan.reasons) console.log(`  · ${reason}`);
  console.log(`  tests:      ${plan.tests.mode === 'full' ? 'npm test (all)' : tests.length ? `${tests.length} file(s)` : 'none'}`);
  console.log(`  converters: ${plan.converters.join(', ') || 'none'}`);
  console.log(`  bench:      ${plan.listeningBench ? 'mnx-listening-bench' : 'none'}`);
  console.log(`  synth:      ${plan.synth ? '@mnx-lab/synth test:gate' : 'none'}`);
  const alignPython = plan.alignSelftest && fs.existsSync(ALIGN_PYTHON);
  console.log(`  align:      ${!plan.alignSelftest ? 'none' : alignPython ? 'align.py selftest' : `align.py selftest SKIPPED: no ${ALIGN_PYTHON} (the sync-recording skill's environment)`}`);
  console.log(`  build:      ${plan.build ? 'npm run build' : 'none'}`);
  console.log(`  smokes:     ${plan.smokes.join(' ') || 'none'}`);
  if (args.includes('--plan') || hypothetical) {
    if (tests.length && plan.tests.mode !== 'full') for (const file of tests) console.log(`    ${file}`);
    return;
  }

  // Two lanes that share nothing: the tests (and converter suites, and the
  // bench) need no build, and the smokes need only the build.
  const checks = [
    ...(plan.tests.mode === 'full' ? [['tests', 'npm', ['test']]] : tests.length ? [['tests', 'npx', ['vitest', 'run', ...tests]]] : []),
    ...plan.converters.map(name => [`converter ${name}`, 'npm', ['-w', `@mnx-editor/${name}`, 'test']]),
    ...(plan.listeningBench ? [['listening bench', 'npm', ['-w', 'mnx-listening-bench', 'test']]] : []),
    ...(plan.synth ? [['synth', 'npm', ['-w', '@mnx-lab/synth', 'run', 'test:gate']]] : []),
    ...(alignPython ? [['align selftest', ALIGN_PYTHON, ['-I', 'tools/recording-align/align.py', 'selftest']]] : []),
  ];
  // The gate build is the site face; embed and lib still build their own.
  const onlySite = plan.smokes.length && planSmokes(plan.smokes).builds.every(build => build.args[1] === 'build:site');
  // `npm run build` is check:static then the bundle. The smokes need only the
  // bundle, so the static checks take a lane of their own and the smokes start
  // ~25 s sooner (2026-09-25: 125/129 s two lanes, 113/113 s three).
  const statics = plan.build ? [['static checks', 'npm', ['run', 'check:static']]] : [];
  const browser = [
    ...(plan.build ? [['bundle', 'npm', ['run', 'build:site']]] : []),
    ...(plan.smokes.length ? [['smokes', process.execPath, ['harness/verify/run-smokes.mjs', ...(plan.build && onlySite ? ['--built'] : []), ...plan.smokes]]] : []),
  ];
  // The lanes run side by side unless asked not to: measured on 2026-09-25, full
  // gates took 145/157 s one after the other and 131-136 s overlapped, green 4 of 4.
  if (args.includes('--sequential')) {
    for (const [label, command, commandArgs] of [...checks, ...statics, ...browser]) run(label, command, commandArgs);
    console.log('\n✓ gate passed');
    return;
  }
  const failed = (await Promise.all([lane('checks', checks), lane('static checks', statics), lane('bundle and smokes', browser)])).flat();
  if (failed.length) {
    console.error(`\n✗ gate failed at: ${failed.join(', ')}`);
    const added = addedScenarios(since);
    if (failed.includes('tests') && added.length)
      console.error(`  This branch adds ${added.length} scenario(s) (${added.slice(0, 2).join(', ')}${added.length > 2 ? ', …' : ''}): ` +
        'the corpus-wide reports list every scenario, and `npm run update:corpus-evidence` regenerates them all.');
    process.exit(1);
  }
  console.log('\n✓ gate passed');
}

/** A lane's commands in order, output held and printed whole; the failed labels. */
async function lane(name, commands) {
  if (!commands.length) return [];
  const output = [];
  const failed = [];
  const started = performance.now();
  for (const [label, command, commandArgs] of commands) {
    output.push(Buffer.from(`\n▶ ${label}\n> ${command} ${commandArgs.join(' ')}\n`));
    const status = await new Promise(resolve => {
      const child = spawn(command, commandArgs, { cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'] });
      child.stdout.on('data', chunk => output.push(chunk));
      child.stderr.on('data', chunk => output.push(chunk));
      child.on('close', code => resolve(code ?? 1));
    });
    if (status !== 0) { failed.push(label); break; }
  }
  process.stdout.write(Buffer.concat([Buffer.from(`\n━━ ${name} ${failed.length ? 'FAILED' : 'passed'} in ${((performance.now() - started) / 1000).toFixed(1)}s\n`), ...output]));
  return failed;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch(error => { console.error(error.message); process.exitCode = 1; });
}
