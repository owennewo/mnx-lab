// The Page / Scroll switch on a piece (docs/play-along.md), whose modes are `edit` and `follow`: Follow opens at the cursor's bar, on the
// repeat the cursor is on, with the edits not saved yet; Edit comes back to the bar Follow reached, or
// to the very note when it did not move. The keyboard goes with it. The last mode opens the next piece.
// A phone fits both, and a device that only plays has both and still keeps the bar.
// Its own private library. Usage: npm run smoke:edit-follow
import { chromeBin, TEST_BROWSER_FLAGS } from './chromeBin.mjs';
import os from 'node:os';
import fs from 'node:fs/promises';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import assert from 'node:assert/strict';
import { devtoolsPort, connect, client, until, STUDIO_STATE, stopChrome, chooseInView } from './browserHarness.mjs';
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
  const choose = (key, word) => c.evaluate(chooseInView(`${piece}.querySelector('mnx-score-frame')`, key, word));
  const following = `!!${follow}?.session?.timeline && !!${follow}.view.layout`;
  const open = async id => {
    await c.evaluate(`location.hash = '#/piece/${id}'`);
    await wait(`${page}?.pieceId === '${id}' && !!${page}.doc && !!${player}?.performance`);
  };

  await c.send('Page.addScriptToEvaluateOnNewDocument', { source: `localStorage.setItem('mnx-studio.view', 'tab'); localStorage.setItem('mnx-studio.follow-tests', 'on');` });
  await c.send('Page.navigate', { url: `${origin}/studio/#/piece/${first}` });
  await wait(`!!${page}?.editor && !!${player}?.performance`);
  assert.equal(await c.evaluate(`${mode('Page')}.getAttribute('aria-pressed') === 'true' && !${follow}`), true, 'a piece does not open in Edit the first time');

  const shot = async name => { const s = await c.send('Page.captureScreenshot'); await fs.writeFile(`${os.tmpdir()}/${name}.png`, Buffer.from(s.result.data, 'base64')); if (process.env.SHOTS) await fs.writeFile(`${process.env.SHOTS}/${name}.png`, Buffer.from(s.result.data, 'base64')); };
  /** The footer's panels open upwards over whatever the score's place holds: each is reached by a press all over it. */
  const footerPanels = async where => {
    await c.evaluate(`${player}.setLoopBars({ first: 0, last: 1 })`);
    for (const [name, opener] of [['rate', '.field.rate'], ['volume', '[data-mix-open], .field.volume'], ['loop', '.field.loop .more']]) {
      const control = `${player}.renderRoot.querySelector('${opener}')`, pop = `${player}.renderRoot.querySelector('.pop.${name}:not([hidden])')`;
      // A piece has its levels in the panel, so its tray may have no volume.
      if (name === 'volume' && !await c.evaluate(`!!${control}`)) continue;
      await wait(`!!${control} && !${control}.disabled`);
      await c.evaluate(`${control}.click()`);
      await wait(`!!${pop}`);
      const hidden = JSON.parse(await c.evaluate(`JSON.stringify((() => { const p = ${pop}, r = p.getBoundingClientRect(), missed = [];
        for (const fx of [0.05, 0.5, 0.95]) for (const fy of [0.1, 0.5, 0.9]) { const hit = ${player}.renderRoot.elementFromPoint(r.x + r.width * fx, r.y + r.height * fy); if (!hit || !p.contains(hit)) missed.push([fx, fy, hit?.localName ?? null]); }
        return missed; })())`));
      await shot(`edit-follow-${where}-${name}`);
      assert.deepEqual(hidden, [], `the footer's ${name} panel is covered in ${where}`);
      await c.evaluate(`${control}.click()`);
      await wait(`!${pop}`);
    }
    await c.evaluate(`${player}.setLoopBars(null)`);
  };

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
  // Where each thing in the header is, but Zoom, which is the score's.
  const header = `JSON.stringify([...${frame}.querySelector('.strip.top').querySelectorAll('h1, .btn:not([aria-label=Zoom])'), ...${piece}.querySelectorAll('[slot=back], [slot=title-action], [slot=actions], [slot=chips]')].map(e => [e.getAttribute('aria-label') ?? e.localName, Math.round(e.getBoundingClientRect().x), Math.round(e.getBoundingClientRect().y)]))`;
  const inEdit = await c.evaluate(header);
  await press('Scroll');
  await wait(following);
  assert.deepEqual(JSON.parse(await c.evaluate(header)), JSON.parse(inEdit), 'the header moved');
  assert.equal(await c.evaluate(`${frame}.querySelectorAll('.btn[aria-label=Zoom]').length`), 0, 'Follow offers the score’s zoom');
  assert.equal(await c.evaluate(`${follow}.session.bar`), visit, 'Follow did not open at the cursor');
  assert.equal(await c.evaluate(`${follow}.session.document === ${page}.editor.document && ${page}.save.status !== 'clean' || ${page}.save.status`), true, 'Follow does not show the unsaved score');
  assert.ok(await c.evaluate(`${follow}.session.timeline.notes.some(n => n.text === '9' && n.beat >= ${follow}.session.timeline.bars[${visit}].from && n.beat < ${follow}.session.timeline.bars[${visit}].to)`), 'the fret just typed is not in Follow');
  await shot('edit-follow-follow');
  await footerPanels('scroll');
  await c.evaluate(`${player}.goTo(${visit})`);
  await wait(`${follow}.session.bar === ${visit}`);

  // ── and back without moving: the same note ────────────────────────────────
  await press('Page');
  await wait(`!${follow}`);
  await new Promise(r => setTimeout(r, 400));
  assert.equal(await c.evaluate(cursor), note, 'the cursor lost its note');
  await wait(`${viewer}.selectionInactive === false`);
  await key('ArrowRight', 39);
  assert.notEqual(await c.evaluate(cursor), note, 'the score did not take the keyboard back');

  // ── back from another bar ─────────────────────────────────────────────────
  await press('Scroll');
  await wait(following);
  const from = await c.evaluate(`${follow}.session.bar`);
  // The keys are Follow's now: an arrow is a bar, and nothing reaches the score under it.
  const before = await c.evaluate(cursor);
  await key('ArrowLeft', 37); await key('ArrowLeft', 37);
  await wait(`${follow}.session.bar === ${from - 2}`);
  // The score's cursor stays on its note, or goes to the footer's bar: the footer moving takes it along, but not within 0.8 s of
  // the score's own move, so on a slow machine it has gone already. An arrow of its own would leave it on another note of this bar.
  assert.ok(await c.evaluate(`${cursor} === ${JSON.stringify(before)} || ${place} < ${from}`), 'a key meant for Follow moved the cursor under it');
  // Follow's settings are in View, under the same button.
  await c.evaluate(`${frame}.querySelector('button[aria-label=View]').click()`);
  await wait(`${frame}.querySelector('mnx-settings-pad')?.shadowRoot.querySelectorAll('.field').length === 9`);
  // Over the music, where a press reaches it.
  await wait(`(r => ${frame}.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)?.localName === 'mnx-settings-pad')(${frame}.querySelector('mnx-settings-pad').shadowRoot.querySelector('.card').getBoundingClientRect())`);
  await new Promise(r => setTimeout(r, 1500));
  await shot('edit-follow-view');
  await c.evaluate(`${frame}.querySelector('button[aria-label=View]').click()`);
  // Another way of following stays in the bar.
  await choose('mode', 'Simulated');
  await wait(`${follow}.session.settings.mode === 'simulated'`);
  assert.equal(await c.evaluate(`${follow}.session.bar`), from - 2, 'another mode went back to the start');
  await choose('mode', 'Keep up');
  await wait(`${follow}.session.settings.mode === 'keep-up' && ${follow}.session.bar === ${from - 2}`);
  // The tray is the score's own: a bar on a later pass, a loop and the rate are one press there, and go with the reader.
  assert.equal(await c.evaluate(`${follow}.session.player === ${player} && !${frame}.querySelector('.strip.bottom').inert && ${player}.getClientRects().length > 0`), true, 'Follow has no footer');
  assert.equal(await c.evaluate(`!!${player}.renderRoot.querySelector('.bar-toggle')`), false, 'Follow offers the sync bar');
  const pass = await c.evaluate(`JSON.stringify([...${player}.renderRoot.querySelectorAll('.rail .lane')].map(l => l.getAttribute('aria-label')).filter(l => /pass 2 of/.test(l)))`);
  const later = JSON.parse(pass)[0], lane = label => `[...${player}.renderRoot.querySelectorAll('.rail .lane')].find(l => l.getAttribute('aria-label') === ${JSON.stringify(label)})`;
  if (later) {
    await c.evaluate(`${lane(later)}.click()`);
    await wait(`${lane(later)}.getAttribute('aria-current') === 'true' && ${player}.performance.measures[${follow}.session.bar].occurrence === 2 && ${follow}.session.following.cursor.beat === ${follow}.session.timeline.bars[${follow}.session.bar].from`);
    await c.evaluate(`${player}.goTo(${from - 2})`);
    await wait(`${follow}.session.bar === ${from - 2}`);
  }
  // The panel opens beside Follow, which stays. What is chosen in it outlives another way of following.
  const panelHost = `${piece}.querySelector('mnx-studio-play-panel')`, slot = `${player}.renderRoot.querySelector('[data-loaded]')`;
  await c.evaluate(`${slot}.click()`);
  await wait(`!!${panelHost} && !!${follow}`);
  await shot('edit-follow-panel');
  // With a New take loaded, before it is recorded, the rate and the loop are still chosen in the footer.
  const load = async source => {
    if (!await c.evaluate(`!!${panelHost}`)) { await c.evaluate(`${slot}.click()`); await wait(`!!${panelHost}`); }
    await c.evaluate(`${panelHost}.renderRoot.querySelector('[data-source=${source}]').click()`);
  };
  await load('new');
  await wait(`/New take/.test(${slot}.textContent)`);
  await footerPanels('new-take');
  await load('synth');
  await wait(`!/New take/.test(${slot}.textContent)`);
  await c.evaluate(`${player}.goTo(${from - 2})`);
  await wait(`${follow}.session.bar === ${from - 2}`);
  if (!await c.evaluate(`!!${panelHost}`)) { await c.evaluate(`${slot}.click()`); await wait(`!!${panelHost}`); }
  const click = `${panelHost}.renderRoot.querySelector('[data-layer=click]')`;
  await c.evaluate(`${click}.click()`);
  await wait(`${click}.getAttribute('aria-pressed') === 'true' && /with click/.test(${slot}.textContent)`);
  await choose('mode', 'Loopback');
  await wait(`${player}.follow?.countIn === 'never'`);
  await shot('edit-follow-loopback');
  await c.evaluate(`${player}.renderRoot.querySelectorAll('.rail .lane')[0].click()`);
  await wait(`${follow}.session.bar === 0 && ${player}.scorePosition.ordinal === 0`);
  await c.evaluate(`${player}.goTo(${from - 2})`);
  await wait(`${follow}.session.bar === ${from - 2}`);
  await choose('mode', 'Keep up');
  await wait(`${player}.follow?.countIn === 'bar' && ${player}.layers.click && ${follow}.session.bar === ${from - 2}`);
  await c.evaluate(`${click}.click()`);
  await c.evaluate(`${slot}.click()`);
  await wait(`!${panelHost}`);
  // A loop: counted in, played round, and still there in Edit.
  await c.evaluate(`${player}.setLoopBars({ first: ${from - 2}, last: ${from - 2} }); ${player}.setRate(2)`);
  await key('Space', 32, ' ');
  await wait(`!!${player}.playback.transport?.loop?.counting`);
  await wait(`${player}.playback.transport?.loop?.k >= 1`);
  await press('Page');
  await wait(`!${follow} && ${player}.playback.wantsPlayback && ${player}.loop?.first === ${from - 2}`);
  await press('Scroll');
  await wait(`${following} && ${follow}.session.playing && ${player}.loop?.first === ${from - 2}`);
  await key('Space', 32, ' ');
  await wait(`!${follow}.session.playing`);
  await c.evaluate(`${player}.setLoopBars(null); ${player}.setRate(1); ${player}.goTo(${from - 2})`);
  await wait(`${follow}.session.bar === ${from - 2}`);
  // Played on from there, the bar it reaches is the bar Edit opens at, and the music goes on.
  await key('Space', 32, ' ');
  await wait(`${follow}.session.playing && ${follow}.session.bar === ${from - 1}`);
  await press('Page');
  await wait(`!${follow}`);
  assert.equal(await c.evaluate(`${player}.playback.wantsPlayback`), true, 'going to Edit stopped the music');
  await c.evaluate(`${player}.pause()`);
  await wait(`${player}.scorePosition?.ordinal >= ${from - 1} && ${place} === ${player}.scorePosition.ordinal`);
  /** The bar is where it can be seen, once any scroll to it has ended. */
  const inSight = `(() => { const at = ${viewer}.playheadRect(), box = ${viewer}.getBoundingClientRect(); return !!at && at.top >= box.top && at.bottom <= box.bottom; })()`;
  await wait(`!!${viewer}.selection?.cursor && ${inSight}`);
  await shot('edit-follow-edit');

  // ── playing in Edit: Follow opens where the music is, and goes on with it ─
  await c.evaluate(`${player}.toggle()`);
  await wait(`${player}.playback?.wantsPlayback && ${player}.scorePosition?.ordinal >= ${from}`);
  await press('Scroll');
  await wait(following);
  await wait(`${follow}.session.playing && !${follow}.session.counting`);
  assert.ok(await c.evaluate(`${follow}.session.bar`) >= from, 'Follow did not open where the music was');
  await c.evaluate(`${player}.pause()`);

  await press('Page');
  await wait(`!${follow}`);
  await footerPanels('page');
  await press('Scroll');
  await wait(following);

  // ── a panel is Edit's; the save panel is reached from Follow ──────────────
  await c.evaluate(`${piece}.querySelector('button.edit-piece').click()`);
  await wait(`!${follow} && !!${piece}.querySelector('mnx-studio-edit-piece')`);
  await press('Scroll');
  await wait(following);
  await c.evaluate(`${piece}.querySelector('button.save').click()`);
  await wait(`!${follow} && !!${piece}.querySelector('mnx-studio-save')`);

  // ── the last mode, on any piece, after a reload and out of focus mode ─────
  await press('Scroll');
  await wait(following);
  await open(second);
  await wait(following);
  assert.equal(await c.evaluate(`${follow}.session.bar`), 0, 'another piece opened at the last one’s bar');
  await c.evaluate(`localStorage.setItem('mnx-studio.focused', 'true')`);
  await c.send('Page.reload');
  await wait(following);
  assert.ok(await c.evaluate(`!!${mode('Page')}?.getClientRects().length`), 'a focused score hid the way out of Follow');
  await c.evaluate(`localStorage.setItem('mnx-studio.focused', 'false')`);

  // ── opening in Scroll never shows the page first, however late what draws it arrives ──
  const held = [], hold = event => { const m = JSON.parse(event.data); if (m.method === 'Fetch.requestPaused') held.push(m.params.requestId); };
  ws.addEventListener('message', hold);
  await c.send('Network.setCacheDisabled', { cacheDisabled: true });
  await c.send('Fetch.enable', { patterns: [{ urlPattern: '*/follow-*.js' }] });
  await c.send('Page.reload');
  await wait(`!!${page}?.editor && !!${viewer}.shadowRoot.querySelector('svg')`);
  assert.ok(held.length > 0, 'what draws Scroll was not held back');
  assert.equal(await c.evaluate(`!!customElements.get('mnx-play-along')`), false, 'Scroll arrived although it was held back');
  await c.evaluate('new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))');
  await shot('edit-follow-opening');
  // One colour all over the score's place: read from the picture, since the page is there underneath.
  const box = JSON.parse(await c.evaluate(`JSON.stringify((({ x, y, width, height }) => ({ x, y, width, height }))(${frame}.querySelector('.cover').getBoundingClientRect()))`));
  const picture = (await c.send('Page.captureScreenshot', { clip: { ...box, scale: 1 } })).result.data;
  const colours = await c.evaluate(`(async () => { const i = new Image(); i.src = 'data:image/png;base64,${picture}'; await i.decode(); const a = document.createElement('canvas'); a.width = i.width; a.height = i.height; const g = a.getContext('2d'); g.drawImage(i, 0, 0);
    return new Set(new Uint32Array(g.getImageData(0, 0, a.width, a.height).data.buffer)).size; })()`);
  assert.equal(colours, 1, 'the page showed before Scroll');
  for (const requestId of held) await c.send('Fetch.continueRequest', { requestId });
  await c.send('Fetch.disable');
  await c.send('Network.setCacheDisabled', { cacheDisabled: false });
  ws.removeEventListener('message', hold);
  await wait(following);
  await press('Page');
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
  await c.evaluate(`${mode('Scroll')}.click()`);
  await wait(following);
  for (let bar = 1; bar <= 12; bar++) { await c.evaluate(`void window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }))`); await wait(`${follow}.session.bar === ${bar}`); }
  await shot('edit-follow-phone');
  assert.equal(await c.evaluate(`document.documentElement.scrollWidth > innerWidth || ${follow}.scrollWidth > innerWidth`), false, 'the page overflows a phone sideways');
  await c.evaluate(`${mode('Page')}.click()`);
  await wait(`!${follow} && ${player}.scorePosition?.ordinal === 12 && ${inSight}`);

  console.log(`Page/Scroll smoke passed: opened at performed bar ${visit}, showed an unsaved fret, came back to the note and to another bar, remembered the mode on another piece, and fitted a phone.`);
  if (c.logs.length) throw new Error('Browser console errors: ' + c.logs.join('\n'));
} finally { ws?.close(); await stopChrome(chrome); await fs.rm(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); await library.close(); }
