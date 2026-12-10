// Regenerate everything that lists every corpus document, after a scenario is added
// or removed: the scenario's own goldens, then each corpus-wide report. Each report's
// test names only its own update command, so a new scenario used to fail the gate
// once per report (2026-12-10: seven, found over two gate runs).
//
//   npm run update:corpus-evidence
//
// Then read `git diff`: a new scenario should only ADD rows. A changed row for an
// existing document means code moved too — review it as that, not as bookkeeping.
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

export const CORPUS_EVIDENCE = [
  'update:primitives',            // the scenario's own goldens (and demotes any that moved)
  'update:traversal',             // harness/reports/traversal.json
  'update:converter-matrix',      // src/corpus/generated/converter-matrix.json
  'sweep:destruct',               // harness/reports/destruct-sweep.json
  'sweep:construct',              // harness/reports/construct-coverage.json
  'update:roundtrip-register',    // harness/fixtures/roundtrip-register.json
  'capture:musicxml-oracle',      // harness/fixtures/musicxml-independent.json (needs uv)
  'update:musicxml-independent',  // harness/reports/musicxml-independent.json
];

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  for (const script of CORPUS_EVIDENCE) {
    console.log(`\n▶ npm run ${script}`);
    const child = spawnSync('npm', ['run', '-s', script], { cwd: ROOT, stdio: 'inherit' });
    if (child.status !== 0) {
      console.error(`\n✗ ${script} failed; the reports before it are regenerated, the rest are not.`);
      process.exit(child.status ?? 1);
    }
  }
  console.log('\n✓ corpus evidence regenerated — review `git diff`: a new scenario only adds rows.');
}
