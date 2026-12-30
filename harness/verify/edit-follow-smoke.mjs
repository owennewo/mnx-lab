// The Edit / Follow switch on a piece (docs/play-along.md): Follow opens at the cursor's bar, on the
// repeat the cursor is on, with the edits not saved yet; Edit comes back to the bar Follow reached, or
// to the very note when it did not move. The keyboard goes with it. The last mode opens the next piece.
// A phone fits both, and a device that only plays offers Score instead of Edit and still keeps the bar.
// Its own private library. Usage: npm run smoke:edit-follow
import { chromeBin, TEST_BROWSER_FLAGS } from './chromeBin.mjs';
import os from 'node:os';
import fs from 'node:fs/promises';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import assert from 'node:assert/strict';
import { devtoolsPort, connect, client, until, STUDIO_STATE, stopChrome } from './browserHarness.mjs';
import { startLocalLibrary } from './localLibrary.mjs';
const library = await startLocalLibrary();
const { origin, session } = library;
const bytes = new Uint8Array(await fs.readFile(new URL('../../converters/fixtures/Sun-did-glide.gp', import.meta.url)));
const sha256 = Buffer.from(await crypto.subtle.digest('SHA-256', bytes)).toString('hex');
const headers = { Authorization: `Bearer ${library.writeToken}`, 'Cf-Access-Jwt-Assertion': session.machine };
async function ingest(id) {
  const manifest = { expected_revision: null, source: { kind: 'soundslice', id }, recordings: [], tags: [],
    renditions: [{ id: `${id}-gp`, format: 'gp', role: 'export', producer: 'soundslice-cli', producer_version: null, producer_options: null, filename: 'score.gp', sha256, file: 'score' }],
    canonical: { mode: 'initialize', rendition_id: `${id}-gp` }, derived_tags: [{ dimension: 'title', value: id, source_ref: 'sidecar' }] };
  const form = new FormData(); form.set('manifest', JSON.stringify(manifest)); form.set('score', new Blob([bytes]), 'score.gp');
  const stored = await fetch(`${origin}/api/library/ingest`, { method: 'POST', headers, body: form });
  assert.equal(stored.status, 200);
  return (await stored.json()).snapshot.piece.id;
}
const first = await ingest('FollowOne'), second = await ingest('FollowTwo');
const profile = await fs.mkdtemp(`${os.tmpdir()}/mnx-edit-follow-browser-`);
const chrome = spawn(chromeBin(), [...TEST_BROWSER_FLAGS, '--headless=new', '--no-sandbox', '--disable-dev-shm-usage', '--autoplay-policy=no-user-gesture-required',
  '--window-size=1280,800', '--remote-debugging-port=0', `--user-data-dir=${profile}`, 'about:blank'], { stdio: 'ignore' });
let ws;
try {
  ws = new WebSocket(await connect(await devtoolsPort(profile))); await once(ws, 'open');
  const c = client(ws);
  for (const domain of ['Runtime', 'Page', 'Network']) await c.send(`${domain}.enable`);
  await c.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false });
  await c.send('Emulation.setFocusEmulationEnabled', { enabled: true });
  await c.send('Network.setCookie', { name: 'CF_Authorization', value: session.browser, url: origin, httpOnly: true, sameSite: 'Lax' });
  const wait = expression => until(c, expression, { timeoutMs: 20000, describe: STUDIO_STATE });
  const key = async (code, vk, text) => {
    const base = { code, key: text ?? code, windowsVirtualKeyCode: vk };
    await c.send('Input.dispatchKeyEvent', { type: text ? 'keyDown' : 'rawKeyDown', ...base, ...(text ? { text } : {}) });
    await c.send('Input.dispatchKeyEvent', { type: 'keyUp', ...base });
  };
  const page = "document.querySelector('mnx-studio')?.shadowRoot?.querySelector('mnx-studio-piece')", piece = `${page}?.shadowRoot`;
  const frame = `${piece}.querySelector('mnx-score-frame').shadowRoot`;
  const player = `${piece}?.querySelector('mnx-player')`, viewer = `${piece}.querySelector('mnx-document-viewer')`, follow = `${piece}?.querySelector('mnx-play-along')`;
  const place = `${page}.editor.session.performedOrdinal`, cursor = `JSON.stringify(${page}.editor.session.cursor)`;
  const mode = word => `[...${piece}.querySelectorAll('.mode button')].find(b => b.textContent.trim() === '${word}')`;
  /** A real press, because where the keyboard goes afterwards is part of it. */
  const press = async word => {
    const { x, y } = JSON.parse(await c.evaluate(`JSON.stringify((r => ({ x: r.x + r.width / 2, y: r.y + r.height / 2 }))(${mode(word)}.getBoundingClientRect()))`));
    for (const type of ['mousePressed', 'mouseReleased']) await c.send('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: 1 });
  };
  const following = `!!${follow}?.timeline && !!${follow}.view.layout`;
  const open = async id => {
    await c.evaluate(`location.hash = '#/piece/${id}'`);
    await wait(`${page}?.pieceId === '${id}' && !!${page}.doc && !!${player}?.performance`);
  };

  await c.send('Page.addScriptToEvaluateOnNewDocument', { source: `localStorage.setItem('mnx-studio.view', 'tab')` });
  await c.send('Page.navigate', { url: `${origin}/studio/#/piece/${first}` });
  await wait(`!!${page}?.editor && !!${player}?.performance`);
  assert.equal(await c.evaluate(`${mode('Edit')}.getAttribute('aria-pressed') === 'true' && !${follow}`), true, 'a piece does not open in Edit the first time');

  // ── to Follow, at the cursor ──────────────────────────────────────────────
  // The second playing of a repeated bar, where the score has one: a bar is where it is played, not where it is written.
  const visit = await c.evaluate(`(${player}.performance.measures.find(m => m.occurrence > 1) ?? ${player}.performance.measures[5]).ordinal`);
  assert.ok(visit > 0);
  await c.evaluate(`${page}.editor.handleIntent({ type: 'goToPerformed', ordinal: ${visit}, onset: [0, 1] }); ${viewer}.focus()`);
  await key('ArrowRight', 39);
  assert.equal(await c.evaluate(place), visit);
  await wait(`${page}.editor.session.projection === 'tab'`);
  const note = await c.evaluate(cursor);
  // A fret typed a moment ago, still waiting for a second digit, is an edit too.
  await key('Digit9', 57, '9');
  await press('Follow');
  await wait(following);
  assert.equal(await c.evaluate(`${follow}.bar`), visit, 'Follow did not open at the cursor');
  assert.equal(await c.evaluate(`${follow}.document === ${page}.editor.document && ${page}.save.status !== 'clean' || ${page}.save.status`), true, 'Follow does not show the unsaved score');
  assert.ok(await c.evaluate(`${follow}.timeline.notes.some(n => n.text === '9' && n.beat >= ${follow}.timeline.bars[${visit}].from && n.beat < ${follow}.timeline.bars[${visit}].to)`), 'the fret just typed is not in Follow');
  const shot = async name => { const s = await c.send('Page.captureScreenshot'); await fs.writeFile(`${os.tmpdir()}/${name}.png`, Buffer.from(s.result.data, 'base64')); if (process.env.SHOTS) await fs.writeFile(`${process.env.SHOTS}/${name}.png`, Buffer.from(s.result.data, 'base64')); };
  await shot('edit-follow-follow');

  // ── and back without moving: the same note ────────────────────────────────
  await press('Edit');
  await wait(`!${follow}`);
  await new Promise(r => setTimeout(r, 400));
  assert.equal(await c.evaluate(cursor), note, 'the cursor lost its note');
  await wait(`${viewer}.selectionInactive === false`);
  await key('ArrowRight', 39);
  assert.notEqual(await c.evaluate(cursor), note, 'the score did not take the keyboard back');

  // ── back from another bar ─────────────────────────────────────────────────
  await press('Follow');
  await wait(following);
  const from = await c.evaluate(`${follow}.bar`);
  // The keys are Follow's now: an arrow is a bar, and nothing reaches the score under it.
  const before = await c.evaluate(cursor);
  await key('ArrowLeft', 37); await key('ArrowLeft', 37);
  await wait(`${follow}.bar === ${from - 2}`);
  assert.equal(await c.evaluate(cursor), before, 'a key meant for Follow moved the cursor under it');
  // Another way of following stays in the bar.
  await c.evaluate(`[...${follow}.renderRoot.querySelectorAll('button')].find(b => b.textContent === 'Simulated').click()`);
  await wait(`${follow}.settings.mode === 'simulated'`);
  assert.equal(await c.evaluate(`${follow}.bar`), from - 2, 'another mode went back to the start');
  await c.evaluate(`[...${follow}.renderRoot.querySelectorAll('button')].find(b => b.textContent === 'Keep up').click()`);
  await wait(`${follow}.settings.mode === 'keep-up' && ${follow}.bar === ${from - 2}`);
  // Played on from there, the bar it reaches is the bar Edit opens at, and the sound stops.
  await key('Space', 32, ' ');
  await wait(`${follow}.playing && ${follow}.bar === ${from - 1}`);
  await press('Edit');
  await wait(`!${follow} && ${place} === ${from - 1}`);
  await wait(`${player}.scorePosition?.ordinal === ${from - 1}`);
  /** The bar is where it can be seen, once any scroll to it has ended. */
  const inSight = `(() => { const at = ${viewer}.playheadRect(), box = ${viewer}.getBoundingClientRect(); return !!at && at.top >= box.top && at.bottom <= box.bottom; })()`;
  await wait(`!!${viewer}.selection?.cursor && ${inSight}`);
  await shot('edit-follow-edit');

  // ── playing in Edit: Follow opens where the music is, and it stops ────────
  await c.evaluate(`${player}.toggle()`);
  await wait(`${player}.playback?.wantsPlayback && ${player}.scorePosition?.ordinal >= ${from}`);
  await press('Follow');
  await wait(following);
  assert.equal(await c.evaluate(`${player}.playback.wantsPlayback`), false, 'the score went on playing under Follow');
  assert.ok(await c.evaluate(`${follow}.bar`) >= from, 'Follow did not open where the music was');

  // ── a panel is Edit's; the save panel is reached from Follow ──────────────
  assert.equal(await c.evaluate(`!!${piece}.querySelector('button.edit-piece') || !!${frame}.querySelector('.btn.tool')`), false, 'Follow offers the score’s tools');
  await c.evaluate(`${piece}.querySelector('button.save').click()`);
  await wait(`!${follow} && !!${piece}.querySelector('mnx-studio-save')`);

  // ── the last mode, on any piece, after a reload and out of focus mode ─────
  await press('Follow');
  await wait(following);
  await open(second);
  await wait(following);
  assert.equal(await c.evaluate(`${follow}.bar`), 0, 'another piece opened at the last one’s bar');
  await c.evaluate(`localStorage.setItem('mnx-studio.focused', 'true')`);
  await c.send('Page.reload');
  await wait(following);
  assert.ok(await c.evaluate(`!!${mode('Edit')}?.getClientRects().length`), 'a focused score hid the way out of Follow');
  await c.evaluate(`localStorage.setItem('mnx-studio.focused', 'false')`);
  await press('Edit');
  await wait(`!${follow}`);
  await open(first);
  await wait(`!!${page}.editor`);
  assert.equal(await c.evaluate(`!!${follow}`), false, 'Edit was not remembered');

  // ── a phone that only plays ───────────────────────────────────────────────
  await c.send('Emulation.setDeviceMetricsOverride', { width: 412, height: 780, deviceScaleFactor: 2, mobile: true });
  await c.send('Emulation.setTouchEmulationEnabled', { enabled: true });
  await c.send('Page.reload');
  await wait(`${page}?.playOnly === true && !!${page}.doc && !!${player}?.performance`);
  await shot('edit-follow-phone-score');
  assert.equal(await c.evaluate(`${page}.editor`), null);
  await c.evaluate(`${mode('Follow')}.click()`);
  await wait(following);
  for (let bar = 1; bar <= 12; bar++) { await c.evaluate(`${follow}.renderRoot.querySelector('.next').click()`); await wait(`${follow}.bar === ${bar}`); }
  await shot('edit-follow-phone');
  assert.equal(await c.evaluate(`document.documentElement.scrollWidth > innerWidth || ${follow}.scrollWidth > innerWidth`), false, 'the page overflows a phone sideways');
  await c.evaluate(`${mode('Score')}.click()`);
  await wait(`!${follow} && ${player}.scorePosition?.ordinal === 12 && ${inSight}`);

  console.log(`Edit/Follow smoke passed: opened at performed bar ${visit}, showed an unsaved fret, came back to the note and to another bar, remembered the mode on another piece, and fitted a phone.`);
  if (c.logs.length) throw new Error('Browser console errors: ' + c.logs.join('\n'));
} finally { ws?.close(); await stopChrome(chrome); await fs.rm(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); await library.close(); }
