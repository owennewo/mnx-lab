#!/usr/bin/env node
// Personal operator tool: find what was played with the microphone in Follow, and
// get it out to see why the follower did what it did (docs/play-along.md).
//
//   npm run performances -- --list [--piece <part of its title or its id>]
//   npm run performances -- --latest [--piece …] --out <dir>
//   npm run performances -- --id <performance> --out <dir>
//
// Writes <id>.flac, the sound, and <id>.json, the log that is inside it: what the
// follower was told and heard, and where the cursor was. The live library by
// default; for the one on this computer, with `npm run dev` running:
//   --endpoint http://localhost:$(npm run -s dev:port) --local-session-file .secrets/local-library-session.json
// The playing is the owner's and the score may be copyrighted, so `--out` must be
// outside the repository. Same credentials as the ingest (tools/library-ingest.mjs).
import { mkdir, writeFile, realpath } from 'node:fs/promises';
import { resolve, join, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { operatorCredentials } from './library-ingest.mjs';
import { readNote } from '../src/audio/flac.ts';

const root = await realpath(fileURLToPath(new URL('../', import.meta.url)));
const USAGE = 'Usage: npm run performances -- (--list | --latest --out <dir> | --id <performance> --out <dir>) [--piece <title or id>] [--endpoint <origin>] [--token-file <path>] [--access-token-file <path> | --local-session-file <path>]';

/** Those on a piece whose id or title has this in it, latest first as they came. */
export function onPiece(performances, wanted) {
  if (!wanted) return performances;
  const said = wanted.toLowerCase();
  return performances.filter(p => p.piece_id.toLowerCase() === said || (p.title ?? '').toLowerCase().includes(said));
}

async function main(args) {
  const given = {};
  for (let i = 0; i < args.length; i++) {
    const name = args[i].replace(/^--/, '');
    if (name === 'list' || name === 'latest') given[name] = true;
    else if (['id', 'piece', 'out', 'endpoint', 'token-file', 'access-token-file', 'local-session-file'].includes(name) && args[i + 1]) given[name] = args[++i];
    else throw new Error(USAGE);
  }
  if (!given.list && !((given.latest || given.id) && given.out)) throw new Error(USAGE);
  const out = given.out && resolve(given.out), endpoint = given.endpoint ?? 'https://mnx-lab.totai.uk';
  if (out && (out === root || out.startsWith(root + sep))) throw new Error('--out must be outside the repository: this is private');
  const { token, access } = await operatorCredentials({ endpoint, tokenFile: given['token-file'], accessFile: given['access-token-file'], localSessionFile: given['local-session-file'] });
  const get = async path => {
    const response = await fetch(`${endpoint}/api/library/ingest/studio/performances${path}`, { headers: { Authorization: `Bearer ${token}`, ...access }, redirect: 'error' });
    if (!response.ok) throw new Error(`performances${path}: HTTP ${response.status}`);
    return response;
  };
  const found = onPiece((await (await get('')).json()).performances, given.piece);
  if (given.list) {
    for (const p of found) console.log(JSON.stringify({ id: p.id, piece: p.piece_id, title: p.title, played: p.played_at, seconds: Math.round(p.duration_s), bytes: p.bytes, until: p.expires_at ?? 'pinned' }));
    console.log(`${found.length} performance(s).`);
    return;
  }
  const one = given.id ? found.find(p => p.id === given.id) : found[0];
  if (!one) throw new Error('No such performance.');
  const file = new Uint8Array(await (await get(`/${encodeURIComponent(one.id)}`)).arrayBuffer());
  await mkdir(out, { recursive: true });
  await writeFile(join(out, `${one.id}.flac`), file);
  await writeFile(join(out, `${one.id}.json`), readNote(file).note);
  console.log(`${one.title ?? one.piece_id}, played ${one.played_at}, ${Math.round(one.duration_s)} s: ${join(out, one.id)}.flac and .json`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  main(process.argv.slice(2)).catch(error => { console.error(error instanceof Error ? error.message : String(error)); process.exitCode = 1; });
}
