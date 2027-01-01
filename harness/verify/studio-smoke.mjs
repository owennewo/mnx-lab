// Studio in a real browser against the local Worker/D1/R2 — the studio-shell
// counterpart of library-smoke.mjs. It brings its own private library
// (localLibrary.mjs); it needs only `npm run build`. In dev there is no Access
// gate, so the signed-out page is what an unauthenticated visit reaches;
// behind the gate it cannot.
import { chromeBin, TEST_BROWSER_FLAGS } from './chromeBin.mjs';
import os from 'node:os';
import fs from 'node:fs/promises';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import assert from 'node:assert/strict';
import { devtoolsPort, connect, client, until, STUDIO_STATE, stopChrome } from './browserHarness.mjs';
import { startLocalLibrary } from './localLibrary.mjs';
const root = new URL('../../', import.meta.url);
const library = await startLocalLibrary();
const { origin, session } = library;
// The service stores the SOURCE — a real .gp — and the browser converts it.
const bytes = new Uint8Array(await fs.readFile(new URL('converters/fixtures/Sun-did-glide.gp', root)));
const sha256 = Buffer.from(await crypto.subtle.digest('SHA-256', bytes)).toString('hex');
const headers = { Authorization: `Bearer ${library.writeToken}`, 'Cf-Access-Jwt-Assertion': session.machine };
const before = await fetch(origin + '/api/library/ingest/StudioSmoke', { headers }); assert.equal(before.status,200);
const { snapshot } = await before.json();
const manifest = { expected_revision: snapshot?.piece.revision ?? null,
  source: { kind: 'soundslice', id: 'StudioSmoke' }, renditions: [{ id: 'StudioSmoke-gp', format: 'gp', role: 'export', producer: 'soundslice-cli', producer_version: null, producer_options: null, filename: 'Sun-did-glide.gp', sha256, file: 'score' }], recordings: [], tags: [{ dimension: 'list', value: 'Studio collection', source_ref: 'test' }], canonical: { mode: 'initialize', rendition_id: 'StudioSmoke-gp' }, // Title and artist are HEADER dimensions this score never states itself, so the
  // Edit piece panel shows them as placeholders; the tuning is read off the music,
  // so it is a row there, correctable only by an alias. One fixture, both halves.
  derived_tags: [{ dimension: 'title', value: 'Studio smoke piece', source_ref: 'sidecar' }, { dimension: 'artist', value: 'Synthetic fixture', source_ref: 'sidecar' }, { dimension: 'tuning-name', value: 'open G', source_ref: 'sidecar' }] };
const form = new FormData(); form.set('manifest',JSON.stringify(manifest)); form.set('score',new Blob([bytes]),'Sun-did-glide.gp');
const stored = await fetch(origin+'/api/library/ingest',{method:'POST',headers,body:form}); assert.equal(stored.status,200);
const pieceId = (await stored.json()).snapshot.piece.id; assert.match(pieceId, /^[0-9a-f]{16}$/);
// The root is the site's home page, which links studio (core-campaign-synth Phase 3).
const rootResponse = await fetch(origin + '/', { redirect: 'manual' });
assert.equal(rootResponse.status, 200); assert.match(await rootResponse.text(), /href="\/studio\/"/);
const profile = await fs.mkdtemp(`${os.tmpdir()}/mnx-studio-browser-`);
const chrome = spawn(chromeBin(),[...TEST_BROWSER_FLAGS, '--headless=new','--no-sandbox','--disable-dev-shm-usage','--remote-debugging-port=0',`--user-data-dir=${profile}`,'about:blank'],{stdio:'ignore'});
let ws;
try {
  ws = new WebSocket(await connect(await devtoolsPort(profile))); await once(ws,'open');
  const c = client(ws); await c.send('Runtime.enable'); await c.send('Page.enable'); await c.send('Network.enable');
  const wait = expression => until(c, expression, { timeoutMs: 10000, describe: STUDIO_STATE });
  const app = "document.querySelector('mnx-studio').shadowRoot";
  const library = `${app}.querySelector('mnx-studio-library').shadowRoot`;
  const piece = `${app}.querySelector('mnx-studio-piece').shadowRoot`;
  // The piece page IS the score frame (core-score-frame.md): the title sits in
  // the frame's tools row, the player in its tray, the shell header is gone.
  const frame = `${piece}.querySelector('mnx-score-frame').shadowRoot`;
  // No identity: the shell reports it rather than showing an empty library.
  await c.send('Page.navigate',{url:origin+'/studio/'});
  await wait(`${app}?.textContent.includes('Signed out')`);
  assert.equal(await c.evaluate(`!!${app}.querySelector('mnx-studio-library')`), false);
  // Signed local identity: the library lists the ingested piece, the filter narrows it.
  await c.send('Network.setCookie',{name:'CF_Authorization',value:session.browser,url:origin,httpOnly:true,sameSite:'Lax'});
  // Same document, new hash would not reload; the session is read at boot, so reload.
  await c.send('Page.navigate',{url:origin+'/studio/#/'}); await c.send('Page.reload');
  await wait(`${app}?.querySelector('.who')?.textContent === 'local@example.test'`);
  await wait(`${library}?.textContent.includes('Studio smoke piece')`);
  await c.evaluate(`${library}.querySelector('input').value='list:Studio collection'; ${library}.querySelector('input').dispatchEvent(new Event('input'));`);
  await wait(`${library}.querySelector('datalist option')?.value==='list:Studio collection'`);
  await c.evaluate(`${library}.querySelector('form').dispatchEvent(new Event('submit',{cancelable:true}));`);
  await wait(`${library}.querySelector('.chip')?.textContent.includes('Studio collection')`);
  await wait(`${library}.querySelector('li .who a')?.textContent.includes('Studio smoke piece') && !${library}.querySelector('[role=status]')`);
  // Open it: the viewer draws, the player is wired, the tools row names the
  // piece, the shell's header is gone, and the tray under the score has its rail.
  await c.evaluate(`${library}.querySelector('li .who a').click()`);
  await wait(`location.hash==='#/piece/${pieceId}'`);
  await wait(`!!${piece}?.querySelector('mnx-document-viewer')?.shadowRoot?.querySelector('svg')`);
  await wait(`${piece}.querySelector('mnx-document-viewer').zoom === 1 && ${piece}.querySelector('mnx-document-viewer').densityH === 2 && ${piece}.querySelector('mnx-document-viewer').spacingMode === 'fill'`);
  await wait(`${frame}?.querySelector('.strip.top .head h1')?.textContent.includes('Studio smoke piece')`);
  assert.equal(await c.evaluate(`!!${app}.querySelector('header')`), false);
  await wait(`!!${piece}.querySelector('mnx-player').performance`);
  await wait(`!!${frame}.querySelector('.strip.bottom') && !!${piece}.querySelector('mnx-player').shadowRoot.querySelector('.rail')`);
  const shot = await c.send('Page.captureScreenshot'); await fs.writeFile('/tmp/mnx-studio-piece.png',Buffer.from(shot.result.data,'base64'));
  // The tools row: Zoom and Settings hosting the pads pinned under their
  // buttons. Studio leaves the staff view to the settings card's STAFF row —
  // no segmented control in the strip.
  assert.equal(await c.evaluate(`!!${frame}.querySelector('.seg')`), false);
  await c.evaluate(`[...${frame}.querySelectorAll('.strip.top .btn')].find(b => b.getAttribute('aria-label') === 'Zoom').click()`);
  await wait(`!!${frame}.querySelector('mnx-zoom-pad[pinned]')`);
  assert.equal(await c.evaluate(`!!${frame}.querySelector('mnx-zoom-pad').shadowRoot.querySelector('.focus-toggle, .spacing-toggle')`), false);
  await c.evaluate(`[...${frame}.querySelectorAll('.strip.top .btn')].find(b => b.getAttribute('aria-label') === 'View').click()`);
  await wait(`!${frame}.querySelector('mnx-zoom-pad') && !!${frame}.querySelector('mnx-settings-pad[pinned]')?.shadowRoot?.querySelector('.card')`);
  const pad = `${frame}.querySelector('mnx-settings-pad[pinned]').shadowRoot`;
  await wait(`${pad}.querySelector('button[data-row=systemAlignment] .word')?.textContent === 'Fill width'`);
  await c.evaluate(`${pad}.querySelector('button[data-row=view]').click()`);
  await wait(`!!${pad}.querySelector('.menu')`);
  await c.evaluate(`[...${pad}.querySelectorAll('.menu .item')].find(i => i.textContent.trim() === 'Tab').click()`);
  await wait(`${pad}.querySelector('button[data-row=view] .word')?.textContent === 'Tab' && localStorage.getItem('mnx-studio.view') === 'tab'`);
  // The theme is the settings card's last row now, not a button at the row's
  // end (2026-09-23). It names the value it wants rather than walking a cycle,
  // and pins the scheme on the document root so every light-dark() pair
  // follows. The card is still open from the STAFF row above.
  assert.equal(await c.evaluate(`!!${piece}.querySelector('button[slot=menu]')`), false);
  const pickTheme = async word => {
    await c.evaluate(`${pad}.querySelector('button[data-row=theme]').click()`);
    await wait(`!!${pad}.querySelector('.menu')`);
    await c.evaluate(`[...${pad}.querySelectorAll('.menu .item')].find(i => i.textContent.trim() === '${word}').click()`);
  };
  await pickTheme('Light');
  await wait(`document.documentElement.style.colorScheme === 'light' && localStorage.getItem('mnx-studio.theme') === 'light'`);
  await pickTheme('Dark');
  await wait(`document.documentElement.style.colorScheme === 'dark' && ${pad}.querySelector('button[data-row=theme] .word')?.textContent === 'Dark'`);
  await pickTheme('Auto');
  await wait(`document.documentElement.style.colorScheme === '' && localStorage.getItem('mnx-studio.theme') === null`);
  // The focus mark on the pane's corner hides both strips, remembers it, and
  // brings them back; the player is parked, not torn down, while focused.
  await c.evaluate(`${frame}.querySelector('.focus-mark').click()`);
  await wait(`!${frame}.querySelector('.strip.top') && !${frame}.querySelector('.strip.bottom') && ${frame}.querySelector('.focus-mark').getAttribute('aria-pressed') === 'true' && localStorage.getItem('mnx-studio.focused') === 'true'`);
  assert.equal(await c.evaluate(`!!${piece}.querySelector('mnx-player').performance`), true);
  const focusedShot = await c.send('Page.captureScreenshot'); await fs.writeFile('/tmp/mnx-studio-piece-focused.png',Buffer.from(focusedShot.result.data,'base64'));
  await c.evaluate(`${frame}.querySelector('.focus-mark').click()`);
  await wait(`!!${frame}.querySelector('.strip.top') && !!${frame}.querySelector('.strip.bottom') && localStorage.getItem('mnx-studio.focused') === 'false'`);
  // The Tags sheet: add a tag of your own, then correct how the artist shows with an alias.
  // ONE panel for what the piece IS, opened by the pencil beside the title.
  // Its three bands say where each value came from — the score's header as
  // fields, what the engine read off the notes, and your own — so the artist
  // here is an INPUT, not a read-only row: the old Tags sheet echoed the field
  // the Details sheet owned, and only the echo could be renamed.
  const sheet = `${piece}.querySelector('mnx-studio-edit-piece[slot=side]').shadowRoot`;
  await c.evaluate(`${piece}.querySelector('button[slot=title-action]').click()`);
  await wait(`${sheet}?.textContent.includes('From the music') && ${sheet}.textContent.includes('Read from the notes')`);
  // The artist this fixture shows was read at ingest, not stated by the score,
  // so the field carries it as a PLACEHOLDER: visible, and replaced the moment
  // one is typed. Hiding header dimensions from the rows below must not lose it.
  assert.deepEqual(await c.evaluate(`(() => { const i = [...${sheet}.querySelectorAll('label')].find(l => l.textContent.trim().startsWith('Artist')).querySelector('input'); return [i.value, i.placeholder]; })()`), ['', 'Synthetic fixture']);
  assert.equal(await c.evaluate(`${sheet}.textContent.toLowerCase().includes('tag')`), false, 'the panel still calls something a tag');
  // Your own values: dimensions nobody reads from the music.
  await c.evaluate(`${sheet}.querySelector('input[aria-label="Add a value"]').value = 'genre: folk'; ${sheet}.querySelector('input[aria-label="Add a value"]').dispatchEvent(new Event('input'));`);
  await c.evaluate(`[...${sheet}.querySelectorAll('form')].find(f => f.querySelector('input[aria-label="Add a value"]')).dispatchEvent(new Event('submit', { cancelable: true }))`);
  await wait(`[...${sheet}.querySelectorAll('.chip')].some(ch => ch.textContent.includes('folk'))`);
  // The sheet is busy until the write lands; a click on a disabled button is nothing.
  await wait(`!${sheet}.querySelector('input[aria-label="Add a value"]').disabled`);
  // What the notes say can only be corrected by an alias — and the header's own
  // dimensions are NOT among these rows, because they are the fields above.
  assert.equal(await c.evaluate(`[...${sheet}.querySelectorAll('.row')].some(r => r.textContent.includes('artist'))`), false, 'a header field appeared as a read-only row as well');
  // Whichever the file gave — a part here; a named tuning or a capo elsewhere.
  // The point is the correction, not the dimension.
  assert.ok(await c.evaluate(`${sheet}.querySelectorAll('.row').length > 0`), 'nothing was read from the notes');
  await c.evaluate(`${sheet}.querySelector('.row button').click()`);
  await wait(`!!${sheet}.querySelector('input[aria-label="Shown as"]')`);
  await c.evaluate(`const i = ${sheet}.querySelector('input[aria-label="Shown as"]'); i.value = 'A synthetic reading'; i.dispatchEvent(new Event('input')); [...${sheet}.querySelectorAll('button')].find(b => b.textContent === 'Save').click()`);
  await wait(`[...${sheet}.querySelectorAll('.row')].some(r => r.textContent.includes('A synthetic reading'))`);
  await c.evaluate(`${sheet}.querySelector('button[aria-label="Close"]').click()`);
  await wait(`!${piece}.querySelector('mnx-studio-edit-piece')`);
  // The Play or record panel: opened from the name beside the tray's one button, in the frame's
  // side slot. What there is to load leads, and the Master is last, by the tray. Neither the tray nor the header carries a source or sound
  // control of its own.
  const player = `${piece}.querySelector('mnx-player')`;
  assert.equal(await c.evaluate(`!!${player}.shadowRoot.querySelector('select[aria-label="Playback sound"]')`), false);
  assert.equal(await c.evaluate(`!!${player}.shadowRoot.querySelector('select[aria-label="Playback source"]')`), false);
  assert.equal(await c.evaluate(`[...${piece}.querySelectorAll('button[slot=actions]')].some(b => /Source|Parts/.test(b.getAttribute('aria-label') ?? ''))`), false, 'the header still carries a source or parts button');
  const handle = `${player}.shadowRoot.querySelector('[data-loaded]')`;
  await wait(`${handle}?.getAttribute('aria-label')?.startsWith('Loaded: Synth, From the tab')`);
  assert.equal(await c.evaluate(`['Stop', 'Record'].some(l => ${player}.shadowRoot.querySelector('button[aria-label=' + l + ']'))`), false, 'the tray has more than the one button');
  await c.evaluate(`${handle}.click()`);
  const mix = `${piece}.querySelector('mnx-studio-play-panel[slot=panel]')?.shadowRoot`;
  // No recording yet: the synth is loaded, so it is not offered along with itself, and the click is off.
  const part = `${mix}?.querySelector('section[aria-label="Parts"] .ch')`;
  await wait(`${mix}?.querySelectorAll('section[aria-label="Parts"] .ch').length === 1 && ${handle}.getAttribute('aria-expanded') === 'true'`);
  await wait(`${mix}.querySelector('[data-source="synth"]')?.getAttribute('aria-pressed') === 'true' && !${mix}.querySelector('[data-layer="synth"]') && ${mix}.querySelector('[data-layer="click"]').getAttribute('aria-pressed') === 'false' && !!${mix}.querySelector('mnx-studio-originals').shadowRoot.querySelector('.add')`);
  // A lone part cannot leave the score; a level and a sound reach the player's mix and the
  // per-piece preference, and the click layer reaches the player and the tray.
  await wait(`${part}.querySelector('button[aria-label^="Hide"]').disabled`);
  // A lone part's level is the Synth row's slider: the part's row keeps its sound, not a second slider.
  const partLevel = `${mix}?.querySelector('[data-source="synth"] ~ .under input[type=range]')`;
  assert.equal(await c.evaluate(`!${part}.querySelector('input[type=range]') && ${partLevel}.getAttribute('aria-label').endsWith(' volume')`), true, 'a lone part\'s level is not in the Synth row');
  await c.evaluate(`{ const r = ${partLevel}; r.value = '0.5'; r.dispatchEvent(new Event('input')); }`);
  await wait(`${player}.partMix[0]?.volume === 0.5 && JSON.parse(localStorage.getItem('mnx-studio.parts.${pieceId}')).mix[0].volume === 0.5`);
  await c.evaluate(`${mix}.querySelector('[data-layer="click"]').click()`);
  await wait(`${player}.layers.click === true && ${handle}.getAttribute('aria-label').startsWith('Loaded: Synth, with click')`);
  // An instrument is a synth design (core-campaign-synth Phase 6).
  await c.evaluate(`{ const s = ${mix}.querySelector('select'); s.value = 'design:basic-piano'; s.dispatchEvent(new Event('change')); }`);
  await wait(`${player}.partMix[0]?.instrument?.design === 'basic-piano'`);
  // The Master is the player's volume.
  await c.evaluate(`{ const r = ${mix}.querySelector('input[aria-label="Master volume"]'); r.value = '0.5'; r.dispatchEvent(new Event('input')); }`);
  await wait(`${player}.masterVolume === 0.5`);
  const mixShot = await c.send('Page.captureScreenshot'); await fs.writeFile('/tmp/mnx-studio-play-panel.png',Buffer.from(mixShot.result.data,'base64'));
  // Put the mix back so the next run starts from the default.
  await c.evaluate(`{ const r = ${partLevel}; r.value = '1'; r.dispatchEvent(new Event('input')); }`);
  await c.evaluate(`${mix}.querySelector('[data-layer="click"]').click()`);
  await c.evaluate(`{ const s = ${mix}.querySelector('select'); s.value = s.options[0].value; s.dispatchEvent(new Event('change')); }`);
  await c.evaluate(`{ const r = ${mix}.querySelector('input[aria-label="Master volume"]'); r.value = '0.7'; r.dispatchEvent(new Event('input')); }`);
  await wait(`${player}.partMix[0]?.volume === 1 && ${player}.layers.click === false && ${mix}.querySelector('[data-layer="click"]').getAttribute('aria-pressed') === 'false' && ${player}.partMix[0]?.instrument?.kind === 'design'`);
  await c.evaluate(`${mix}.querySelector('button[aria-label="Close"]').click()`);
  await wait(`!${piece}.querySelector('mnx-studio-play-panel') && ${handle}.getAttribute('aria-expanded') === 'false'`);
  // Back to the library without a reload: the frame goes with the piece, the header returns.
  await c.evaluate(`${piece}.querySelector('a[slot=back]').click()`);
  await wait(`!!${app}.querySelector('mnx-studio-library') && !!${app}.querySelector('header') && !${app}.querySelector('mnx-studio-piece')`);
  // Option A's rail: the opened piece is the top row under Recent, the row
  // carries its chips and the star, and a list value narrows the list. The
  // artist reads as the sidecar gave it — the panel no longer offers to alias a
  // header value, because it offers the FIELD instead, and this score never
  // stated one; correcting it library-wide is the Aliases page's business.
  await wait(`${library}?.textContent.includes('Artist:') && ${library}.textContent.includes('Genre:')`);
  await wait(`${library}.querySelector('li .who a')?.textContent.includes('Studio smoke piece') && ${library}.querySelector('li .when').textContent !== ''`);
  await wait(`${library}.querySelector('li .who .artist')?.textContent === 'Synthetic fixture'`);
  // The way back keeps the library's view (it lives in the URL): the list
  // filter set before the piece opened is still on. Clear it, then choose it
  // again from the rail.
  const listLine = `[...${library}.querySelectorAll('.line')].find(l => l.textContent.includes('List:'))`;
  await wait(`${listLine}?.textContent.includes('Studio collection')`);
  await c.evaluate(`${listLine}.click()`);
  await wait(`${listLine}?.textContent.includes('All')`);
  await c.evaluate(`${listLine}.click()`);
  await wait(`!!${library}.querySelector('.group')`);
  await c.evaluate(`[...${library}.querySelectorAll('.option')].find(o => o.textContent.includes('Studio collection')).click()`);
  await wait(`[...${library}.querySelectorAll('.line')].some(l => l.textContent.includes('List:') && l.textContent.includes('Studio collection')) && ${library}.querySelector('.chip')?.textContent.includes('Studio collection')`);
  await wait(`${library}.querySelectorAll('li').length === 1`);
  await c.evaluate(`${library}.querySelector('li .star').click()`);
  await wait(`${library}.querySelector('li .star').getAttribute('aria-pressed') === 'true'`);
  await wait(`[...${library}.querySelectorAll('.line')].some(l => l.textContent.includes('Favourites') && l.textContent.includes('1'))`);
  const railShot = await c.send('Page.captureScreenshot'); await fs.writeFile('/tmp/mnx-studio-library.png',Buffer.from(railShot.result.data,'base64'));
  // A phone has no room for the rail: Filters opens the same lines as a sheet,
  // the links that live only there included, and choosing in it narrows the list.
  await c.send('Emulation.setDeviceMetricsOverride',{width:412,height:915,deviceScaleFactor:2,mobile:true});
  const badge = `${library}.querySelector('button.filters .badge')?.textContent`;
  await wait(`getComputedStyle(${library}.querySelector('.rail')).display === 'none' && ${badge} === '1'`);
  await c.evaluate(`${library}.querySelector('button.filters').click()`);
  const filterSheet = `${library}.querySelector('dialog.sheet')`;
  await wait(`${filterSheet}?.open && !!${filterSheet}.querySelector('a.foot[href*="deleted"]') && !!${filterSheet}.querySelector('a.foot[href*="aliases"]')`);
  const sheetList = `[...${filterSheet}.querySelectorAll('.line')].find(l => l.textContent.includes('List:'))`;
  await c.evaluate(`${sheetList}.click()`);
  await wait(`${badge} === undefined && ${sheetList}?.textContent.includes('All') && ${filterSheet}.open`);
  await c.evaluate(`${sheetList}.click()`);
  await wait(`!!${filterSheet}.querySelector('.group')`);
  await c.evaluate(`[...${filterSheet}.querySelectorAll('.option')].find(o => o.textContent.includes('Studio collection')).click()`);
  await wait(`${badge} === '1' && ${filterSheet}.querySelector('.show').textContent.trim() === 'Show 1 piece'`);
  const sheetShot = await c.send('Page.captureScreenshot'); await fs.writeFile('/tmp/mnx-studio-library-sheet.png',Buffer.from(sheetShot.result.data,'base64'));
  await c.evaluate(`${filterSheet}.querySelector('.show').click()`);
  await wait(`!${filterSheet} && ${library}.activeElement?.classList.contains('filters') && ${library}.querySelectorAll('li').length === 1`);
  await c.send('Emulation.clearDeviceMetricsOverride');
  await wait(`getComputedStyle(${library}.querySelector('.rail')).display !== 'none'`);
  await c.evaluate(`[...${library}.querySelectorAll('.sort button')].find(b => b.textContent === 'Title').click()`);
  await wait(`${library}.querySelector('.sort button.on').textContent === 'Title' && ${library}.querySelectorAll('li').length === 1`);
  // The alias page lists what the panel set — the reading it corrected.
  await c.evaluate(`${library}.querySelector('a.foot[href*="aliases"]').click()`);
  await wait(`!!${app}.querySelector('mnx-studio-aliases')?.shadowRoot?.textContent.includes('A synthetic reading')`);
  const aliases = `${app}.querySelector('mnx-studio-aliases').shadowRoot`;
  await c.evaluate(`${aliases}.querySelector('button[aria-label="Remove alias"]').click()`);
  await wait(`${aliases}.textContent.includes('No aliases yet')`);
  // The header names the build, and the build serves its commit for an
  // installed app to compare against (deployWatch.ts). Coming back to the
  // foreground after a deploy offers Update — in the header, and in the
  // piece's head row — and never reloads by itself.
  const served = await (await fetch(origin + '/studio/version.json')).json();
  assert.match(served.commit, /^[0-9a-f]{7,}$/);
  assert.equal(await c.evaluate(`${app}.querySelector('header .build').textContent`), served.commit);
  assert.equal(await c.evaluate(`!!${app}.querySelector('button.update')`), false);
  await c.send('Fetch.enable', { patterns: [{ urlPattern: '*/studio/version.json' }] });
  const newer = event => { const message = JSON.parse(event.data); if (message.method !== 'Fetch.requestPaused') return;
    void c.send('Fetch.fulfillRequest', { requestId: message.params.requestId, responseCode: 200, responseHeaders: [{ name: 'Content-Type', value: 'application/json' }],
      body: Buffer.from(JSON.stringify({ commit: 'f00dfeed' })).toString('base64') }); };
  ws.addEventListener('message', newer);
  await c.evaluate(`document.dispatchEvent(new Event('visibilitychange'))`);
  await wait(`${app}.querySelector('header button.update')?.title.includes('f00dfeed')`);
  await c.send('Page.navigate',{url:origin+`/studio/#/piece/${pieceId}`});
  await wait(`${piece}?.querySelector('[slot=chips] button.update')?.textContent === 'Update'`);
  ws.removeEventListener('message', newer); await c.send('Fetch.disable');
  // A missing piece is a page, not a blank screen.
  await c.send('Page.navigate',{url:origin+'/studio/#/piece/soundslice%3ANoSuchPiece'});
  await wait(`${piece}?.textContent.includes('Could not open this piece')`);
  assert.equal(await c.evaluate(`Object.values(localStorage).some(v=>v.includes('Studio smoke piece') || v.includes('local@example.test'))`),false);
  console.log('Studio smoke passed: root redirect, signed-out page, library list + filter, canonical .gp converted into the score frame + player, the tools row and tray (Zoom, Settings, the focus mark), Tags sheet add + alias, rail facets + favourite + sort, the phone Filters sheet, alias page, build stamp + Update after a newer deploy, missing piece, no private localStorage.');
  if (c.logs.length) throw new Error('Browser console errors: '+c.logs.join('\n'));
} finally { ws?.close(); await stopChrome(chrome); await fs.rm(profile,{recursive:true,force:true,maxRetries:10,retryDelay:200}); await library.close(); }
