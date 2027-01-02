// Precompiles JSON Schema validators into standalone ESM modules.
// Cloudflare Workers disallow runtime code generation (new Function), which
// ajv.compile() relies on — so validators must be generated at build time.
//
// Outputs (committed; regenerate on schema bump):
//   worker/generated/validate-mnx.mjs         — official MNX schema (default export)
//   worker/generated/validate-extensions.mjs  — `_x.mnxLab` extension sub-validators
//     (named exports: validateNoteExt, validatePartExt, validateGlobalMeasureExt,
//      validateRootExt)
//   worker/generated/validate-mnx-proposed.mjs — ONLY while a spec proposal is in
//     flight (spec/mnx-schema.proposed.json present). For dev-time checks —
//     tests and tooling — that a proposal-shaped document is well formed.
//     **The Worker must never import it**: /api/edit-notation validates against
//     the published spec, or the LLM learns to emit fields that do not exist.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import Ajv2020 from 'ajv/dist/2020.js';
import standaloneCode from 'ajv/dist/standalone/index.js';

const root = path.dirname(path.dirname(path.dirname(fileURLToPath(import.meta.url))));
const outDir = path.join(root, 'worker', 'generated');
fs.mkdirSync(outDir, { recursive: true });

function loadSchema(rel) {
  return JSON.parse(fs.readFileSync(path.join(root, 'spec', rel), 'utf8'));
}

// Ajv emits ESM on request, but splices its runtime helpers in as
// `require("ajv/dist/runtime/<name>").default` regardless — each helper's
// `.code` string is hard-coded CJS. workerd has no `require`, so the Worker's
// dev server died on the first schema keyword that needed one (`maxLength` →
// ucs2length, arriving with the extension schema's string bounds) while the
// production bundle, which rewrites the call, kept working. Inline each
// helper's own source instead: the generated module stays dependency-free,
// and a `require` that survives is a red build rather than a runtime surprise.
async function inlineRuntimeHelpers(code) {
  const pattern = /require\("ajv\/dist\/runtime\/([A-Za-z0-9_]+)"\)\.default/g;
  let out = code;
  for (const name of new Set([...code.matchAll(pattern)].map(m => m[1]))) {
    const mod = await import(`ajv/dist/runtime/${name}.js`);
    const helper = mod.default?.default ?? mod.default;
    const source = String(helper);
    if (typeof helper !== 'function' || !/^function\s/.test(source)) {
      throw new Error(`ajv runtime helper "${name}" is not a plain function; cannot inline it`);
    }
    out = out.replaceAll(`require("ajv/dist/runtime/${name}").default`, `(${source})`);
  }
  if (/\brequire\(/.test(out)) throw new Error('generated validator still contains require()');
  return out;
}

async function writeModule(rel, code) {
  const outPath = path.join(outDir, rel);
  code = await inlineRuntimeHelpers(code);
  fs.writeFileSync(outPath, code);
  console.log(`Wrote ${path.relative(root, outPath)} (${(code.length / 1024).toFixed(1)} kB)`);
}

// 1. Official MNX schema → default-export validator
{
  const ajv = new Ajv2020.default({
    allErrors: true,
    code: { source: true, esm: true },
  });
  const validate = ajv.compile(loadSchema('mnx-schema.json'));
  await writeModule('validate-mnx.mjs', standaloneCode.default(ajv, validate));
}

// 1b. Proposed MNX schema, if a proposal is in flight. Optional by design: the
//     file is absent between proposals, and its absence must never fail a build.
{
  const proposedPath = path.join(root, 'spec', 'mnx-schema.proposed.json');
  if (fs.existsSync(proposedPath)) {
    const ajv = new Ajv2020.default({
      allErrors: true,
      code: { source: true, esm: true },
    });
    const validate = ajv.compile(JSON.parse(fs.readFileSync(proposedPath, 'utf8')));
    await writeModule('validate-mnx-proposed.mjs', standaloneCode.default(ajv, validate));
  }
}

// 2. `_x.mnxLab` extensions → named-export sub-validators for the five
//    placement points (note, part, arpeggio, global measure, document root). The schema is a
//    $defs library; the worker walks the document and validates each vendor
//    dict. Validating the WHOLE dict rather than each feature block also
//    catches a misspelled sibling key, which a per-block walk cannot.
{
  const ajv = new Ajv2020.default({
    allErrors: true,
    code: { source: true, esm: true },
  });
  const extSchema = loadSchema('mnx-lab-extensions.schema.json');
  ajv.addSchema(extSchema);
  const base = extSchema.$id;
  await writeModule(
    'validate-extensions.mjs',
    standaloneCode.default(ajv, {
      validateNoteExt: `${base}#/$defs/note-ext`,
      validatePartExt: `${base}#/$defs/part-ext`,
      validateGlobalMeasureExt: `${base}#/$defs/global-measure-ext`,
      validateArpeggioExt: `${base}#/$defs/arpeggio-ext`,
      validateRootExt: `${base}#/$defs/root-ext`,
    })
  );
}

// Storage preserves the two label objects already emitted by our converters. Do not
// import the whole proposed schema into the Worker or widen the AI-edit validator.
// This tiny validator plus the published validator covers the stored converter dialect.
{
  const published = loadSchema('mnx-schema.json');
  const proposed = fs.existsSync(path.join(root, 'spec', 'mnx-schema.proposed.json'))
    ? loadSchema('mnx-schema.proposed.json') : published;
  const ajv = new Ajv2020.default({ allErrors: true, code: { source: true, esm: true } });
  const validate = ajv.compile({
    $defs: { ...published.$defs, section: proposed.$defs.section ?? false },
    $ref: '#/$defs/section'
  });
  await writeModule('validate-library-label.mjs', standaloneCode.default(ajv, validate));
}
