// The play-along page (docs/play-along.md): #/play and #/play/<piece>.
//
// Keep up counts in and then moves the cursor with the synth; the arrow keys count in again from
// their bar; pausing stands still. Each thing to show can be hidden, a guess is
// called one, and an arrow key starts nobody who is paused or stopped. The simulated player is chased and its stop is seen. A file from
// the device and a piece of the library both open, no editor is loaded, the choices are remembered
// and a phone does not scroll sideways. Its own private library. Usage: npm run smoke:play-along
import { chromeBin, TEST_BROWSER_FLAGS } from './chromeBin.mjs';
import os from 'node:os';
import fs from 'node:fs/promises';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import { devtoolsPort, connect, client, until, STUDIO_STATE, stopChrome, chooseInView } from './browserHarness.mjs';
import { startLocalLibrary } from './localLibrary.mjs';
const fixture = fileURLToPath(new URL('../../converters/fixtures/House-of-the-Rising-Sun.gpx', import.meta.url));
const glide = fileURLToPath(new URL('../../converters/fixtures/Sun-did-glide.mnx.json', import.meta.url));
const verses = fileURLToPath(new URL('../../scenarios/lab/50-lyrics/02-tab-verses/document.mnx.json', import.meta.url));
const library = await startLocalLibrary();
const { origin, session } = library;
const profile = await fs.mkdtemp(`${os.tmpdir()}/mnx-play-along-browser-`);
const chrome = spawn(chromeBin(), [...TEST_BROWSER_FLAGS, '--headless=new', '--no-sandbox', '--disable-dev-shm-usage', '--autoplay-policy=no-user-gesture-required',
  '--window-size=1280,800', '--remote-debugging-port=0', `--user-data-dir=${profile}`, 'about:blank'], { stdio: 'ignore' });
let ws;
try {
  ws = new WebSocket(await connect(await devtoolsPort(profile))); await once(ws, 'open');
  const c = client(ws);
  for (const domain of ['Runtime', 'Page', 'Network', 'DOM']) await c.send(`${domain}.enable`);
  const requested = [];
  ws.addEventListener('message', event => {
    const message = JSON.parse(event.data);
    if (message.method === 'Network.requestWillBeSent') requested.push(message.params.request.url);
  });
  await c.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false });
  await c.send('Emulation.setFocusEmulationEnabled', { enabled: true });
  await c.send('Network.setCookie', { name: 'CF_Authorization', value: session.browser, url: origin, httpOnly: true, sameSite: 'Lax' });
  const wait = expression => until(c, expression, { timeoutMs: 20000, describe: STUDIO_STATE });
  const app = "document.querySelector('mnx-studio')?.shadowRoot";
  const page = `${app}?.querySelector('mnx-studio-play')?.shadowRoot`;
  const player = `${page}?.querySelector('mnx-play-along')`;
  const panel = `${page}?.querySelector('mnx-follow-panel')`;
  const button = text => `[...${panel}.renderRoot.querySelectorAll('button'), ...${player}.session.player.renderRoot.querySelectorAll('button')].find(b => (b.getAttribute('aria-label') ?? b.textContent).trim() === ${JSON.stringify(text)})`;
  const click = text => c.evaluate(`${button(text)}.click()`);
  const choose = (key, word) => c.evaluate(chooseInView(`${page}.querySelector('mnx-score-frame')`, key, word));
  /** To the bar before or after, by the arrow keys. */
  const turn = way => c.evaluate(`void window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Arrow${way}', bubbles: true }))`);
  const status = `${player}.session.status`;
  const beat = `${player}.session.following.cursor.beat`;
  /** How many different colours the canvas holds: a blank one holds one. */
  const colours = `(() => { const v = ${player}.renderRoot.querySelector('canvas'), d = v.getContext('2d').getImageData(0, 0, v.width, v.height).data, seen = new Set();
    for (let i = 0; i < d.length; i += 4 * 97) seen.add(d[i] << 16 | d[i + 1] << 8 | d[i + 2]); return seen.size; })()`;

  // ── the library leads to it ───────────────────────────────────────────────
  // The simulated player is offered to tests alone.
  await c.send('Page.addScriptToEvaluateOnNewDocument', { source: `localStorage.setItem('mnx-studio.follow-tests', 'on')` });
  await c.send('Page.navigate', { url: `${origin}/studio/#/` });
  await wait(`!!${app}?.querySelector('header a[aria-label="Play along"]')`);
  await c.evaluate(`${app}.querySelector('header a[aria-label="Play along"]').click()`);
  await wait(`!!${player}?.session?.timeline`);
  await wait(`${colours} > 6`);
  assert.equal(await c.evaluate(beat), 0);

  // ── what to show ──────────────────────────────────────────────────────────
  const key = `${player}.renderRoot.querySelector('canvas').getAttribute('aria-label')`;
  assert.match(await c.evaluate(key), /Right hand from the score. Left hand guessed. Left hand colours/);
  /** The canvas as it stands, to tell whether a choice changed it. */
  const picture = `${player}.renderRoot.querySelector('canvas').toDataURL()`;
  for (const choice of ['right', 'tracks', 'boxes', 'colour']) {
    await c.evaluate(`void (window.__before = ${picture})`);
    await choose(choice, 'Hide');
    await wait(`${player}.session.settings.${choice} === false && ${picture} !== window.__before`);
  }
  assert.doesNotMatch(await c.evaluate(key), /colours/, 'a key to colours that are not shown');
  for (const choice of ['tracks', 'boxes', 'colour']) await choose(choice, 'Show');
  await wait(`/colours/.test(${key})`);

  // ── the tray's volume opens over the music ────────────────────────────────
  const tray = `${player}.session.player.renderRoot`, volume = `${tray}.querySelector('[data-mix-open], .field.volume')`, levels = `${tray}.querySelector('.pop.volume:not([hidden])')`;
  await c.evaluate(`${volume}.click()`);
  await wait(`!!${levels}`);
  assert.ok(await c.evaluate(`(r => ${levels}.contains(${tray}.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)))(${levels}.getBoundingClientRect())`), 'the volume panel is behind the music');
  await c.evaluate(`${volume}.click()`);
  await wait(`!${levels}`);

  // ── Keep up ───────────────────────────────────────────────────────────────
  // The tray's rate is the tempo, and says so.
  await c.evaluate(`${player}.session.player.setRate(120 / ${player}.session.timeline.bpm)`);
  await wait(`/^Rate · 1[12]\\d bpm$/.test(${player}.session.player.renderRoot.querySelector('.field.rate .lab').textContent)`);
  const pace = await c.evaluate(`${player}.session.bpm / 60`);
  await click('Play');
  await wait(`!!${player}.renderRoot.querySelector('.count')`);
  assert.match(await c.evaluate(status), /Counting in to bar 1/);
  assert.equal(await c.evaluate(beat), 0, 'the cursor moved during the count-in');
  await wait(`${beat} > 1 && !${player}.renderRoot.querySelector('.count')`);
  // The cursor keeps the tempo.
  const [from, to, seconds] = await c.evaluate(`(async () => { const a = ${beat}, t = performance.now(); await new Promise(r => setTimeout(r, 1000)); return [a, ${beat}, (performance.now() - t) / 1000]; })()`);
  assert.ok(Math.abs((to - from) / seconds - pace) < 0.25, `the cursor moved ${(to - from) / seconds} beats a second, not ${pace}`);
  assert.equal(await c.evaluate(`${player}.session.following.marks.size`), 0, 'Keep up marked notes it never listened for');
  await turn('Right');
  await wait(`!!${player}.renderRoot.querySelector('.count') && ${beat} % 4 === 0 && ${beat} > 0`);
  await wait(`${beat} % 4 > 0.5`);
  await click('Pause');
  // The frame in flight when it was pressed still lands.
  await new Promise(r => setTimeout(r, 200));
  const stood = await c.evaluate(beat);
  await new Promise(r => setTimeout(r, 400));
  assert.equal(await c.evaluate(beat), stood, 'the cursor moved while paused');
  await turn('Left');
  await wait(`${beat} === (Math.floor(${stood} / 4) - 1) * 4`);
  await new Promise(r => setTimeout(r, 300));
  assert.ok(await c.evaluate(`!!${button('Play')} && !${player}.renderRoot.querySelector('.count')`), 'an arrow key started a paused player');

  // ── the music is dragged, and the tray goes with it ───────────────────────
  const drag = async (dx, during = '') => {
    const { x, y } = JSON.parse(await c.evaluate(`JSON.stringify((r => ({ x: ${dx < 0 ? 'r.right - 40' : 'r.x + 40'}, y: r.y + r.height / 2 }))(${player}.renderRoot.querySelector('canvas').getBoundingClientRect()))`));
    const mouse = (type, at) => c.send('Input.dispatchMouseEvent', { type, x: at, y, button: 'left', buttons: type === 'mouseReleased' ? 0 : 1, clickCount: 1 });
    await mouse('mousePressed', x);
    for (let i = 1; i <= 8; i++) await mouse('mouseMoved', x + dx * i / 8);
    if (during) assert.ok(await c.evaluate(during), `not so during the drag: ${during}`);
    await mouse('mouseReleased', x + dx);
  };
  const trayBar = `${player}.session.player.scorePosition.ordinal`;
  await drag(1100);
  await wait(`${beat} === 0 && ${trayBar} === 0`);
  await drag(-1000, `${player}.dragging && /Let go to start from bar/.test(${status}) && ${trayBar} === 0`);
  await wait(`${trayBar} > 0 && ${beat} === ${player}.session.timeline.bars[${trayBar}].from`);
  assert.ok(await c.evaluate(`!!${button('Play')}`), 'dragging started a paused player');
  // Playing, it is quiet while it is dragged and counts in again from where it is let go.
  await click('Play');
  await wait(`${player}.session.playing && !${player}.session.counting`);
  await drag(1100, `${player}.session.player.playback.wantsPlayback === false`);
  await wait(`${player}.session.counting && ${trayBar} === 0`);
  // The bar stands under the strings, so it is not laid over them as well.
  await wait(`${player}.renderRoot.querySelector('.said').offsetWidth <= 1`);
  await click('Stop');
  await wait(`!${player}.session.playing && ${beat} === 0`);
  if (process.env.SHOTS) { const s = await c.send('Page.captureScreenshot'); await fs.writeFile(`${process.env.SHOTS}/play-along.png`, Buffer.from(s.result.data, 'base64')); }

  // ── a file from this device ───────────────────────────────────────────────
  const input = await c.send('Runtime.evaluate', { expression: `${page}.querySelector('input[type=file]')` });
  await c.send('DOM.setFileInputFiles', { files: [fixture], objectId: input.result.result.objectId });
  await wait(`${player}?.session?.timeline?.bars.length === 49`);
  await wait(`${colours} > 4`);
  assert.match(await c.evaluate(key), /place. Left hand guessed/);

  // ── the words ─────────────────────────────────────────────────────────────
  const song = await c.send('Runtime.evaluate', { expression: `${page}.querySelector('input[type=file]')` });
  await c.send('DOM.setFileInputFiles', { files: [verses], objectId: song.result.result.objectId });
  await wait(`${player}?.session?.timeline?.words.length > 0 && ${player}.view.layout?.words`);
  await c.evaluate(`void (window.__before = ${picture})`);
  await choose('lyrics', 'Hide');
  await wait(`!${player}.view.layout.words && ${picture} !== window.__before`);
  await choose('lyrics', 'Current verse');
  await wait(`${player}.view.layout.words`);

  // ── the capo and the tuning ───────────────────────────────────────────────
  const capoed = await c.send('Runtime.evaluate', { expression: `${page}.querySelector('input[type=file]')` });
  await c.send('DOM.setFileInputFiles', { files: [glide], objectId: capoed.result.result.objectId });
  await wait(`/Capo \\d/.test(${key})`);
  /** The canvas's top left corner, where they stay as the music moves on. */
  const corner = `(() => { const v = ${player}.renderRoot.querySelector('canvas'), r = v.width / v.clientWidth; return v.getContext('2d').getImageData(8 * r, 6 * r, 60 * r, 22 * r).data.join(); })()`;
  const said = await c.evaluate(corner);
  assert.ok(new Set(said.split(',')).size > 4, 'nothing is written in the corner');
  if (process.env.SHOTS) { const s = await c.send('Page.captureScreenshot'); await fs.writeFile(`${process.env.SHOTS}/setup.png`, Buffer.from(s.result.data, 'base64')); }
  for (let i = 0; i < 3; i++) await turn('Right');
  await wait(`${beat} > 8 && !${player}.view.moving`);
  await new Promise(r => setTimeout(r, 300));
  assert.equal(await c.evaluate(corner), said, 'the capo went away with the first bar');
  if (process.env.SHOTS) { const s = await c.send('Page.captureScreenshot'); await fs.writeFile(`${process.env.SHOTS}/setup-later.png`, Buffer.from(s.result.data, 'base64'));
    await c.send('Emulation.setDeviceMetricsOverride', { width: 412, height: 780, deviceScaleFactor: 2, mobile: true });
    await new Promise(r => setTimeout(r, 500));
    const t = await c.send('Page.captureScreenshot'); await fs.writeFile(`${process.env.SHOTS}/setup-phone.png`, Buffer.from(t.result.data, 'base64'));
    await c.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false });
  }

  const again = await c.send('Runtime.evaluate', { expression: `${page}.querySelector('input[type=file]')` });
  await c.send('DOM.setFileInputFiles', { files: [fixture], objectId: again.result.result.objectId });
  await wait(`${player}?.session?.timeline?.bars.length === 49`);

  // ── the simulated player ──────────────────────────────────────────────────
  await choose('mode', 'Simulated');
  await choose('boxes', 'Hide');
  await click('Play');
  await wait(`${player}.session.following.marks.size > 4 && ${beat} > 2`);
  await wait(`/Song 160.*Target \\d+.*Player \\d+ now\\. Average \\d+, mostly \\d+ to \\d+ bpm/s.test(${panel}.renderRoot.querySelector('.tempo').textContent)`);
  await click('Stop playing');
  await wait(`/waiting for you/.test(${status})`);
  assert.ok(await c.evaluate(`!!${button('Carry on')}`));
  await turn('Right');
  await new Promise(r => setTimeout(r, 300));
  assert.ok(await c.evaluate(`!!${button('Carry on')} && !!${button('Pause')}`), 'an arrow key started a player who had stopped');
  await click('Pause');
  await turn('Right');
  await wait(`/will start from bar/.test(${status}) && !!${button('Play')}`);

  // ── a phone, and what is remembered ───────────────────────────────────────
  await c.send('Emulation.setDeviceMetricsOverride', { width: 412, height: 780, deviceScaleFactor: 2, mobile: true });
  await c.send('Page.reload');
  await wait(`!!${player}?.session?.timeline`);
  assert.deepEqual(await c.evaluate(`['mode', 'right', 'tracks', 'boxes', 'colour'].map(k => ${player}.session.settings[k])`), ['simulated', false, true, false, true], 'the choices were not remembered');
  assert.equal(await c.evaluate(`document.documentElement.scrollWidth > innerWidth || ${player}.scrollWidth > innerWidth`), false, 'the page overflows a phone sideways');
  if (process.env.SHOTS) { const s = await c.send('Page.captureScreenshot'); await fs.writeFile(`${process.env.SHOTS}/play-along-phone.png`, Buffer.from(s.result.data, 'base64')); }
  assert.ok(await c.evaluate(`${player}.renderRoot.querySelector('.stage').clientHeight`) >= 190, 'a phone leaves the music no room');
  assert.deepEqual(requested.filter(url => /editorHost/.test(url)), [], 'the play-along page loaded the editor');
  await c.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false });

  // ── a piece of the library, by its address ─────────────────────────────
  const title = `Play along smoke ${Date.now()}`, form = `${app}?.querySelector('mnx-studio-new-piece')?.shadowRoot`;
  await c.evaluate(`location.hash = '#/new'`);
  await wait(`!!${form}?.querySelector('form')`);
  await c.evaluate(`{ const i = ${form}.querySelector('label input'); i.value = ${JSON.stringify(title)}; i.dispatchEvent(new Event('input')); ${form}.querySelector('form').requestSubmit(); }`);
  await wait(`/^#\\/piece\\/[0-9a-f]{16}$/.test(location.hash)`);
  await c.evaluate(`localStorage.setItem('mnx-studio.mode', 'follow'); location.hash = location.hash.replace('piece', 'play')`);
  await wait(`${page}?.querySelector('mnx-score-frame')?.shadowRoot.querySelector('h1')?.textContent === ${JSON.stringify(title)} && !!${player}?.session?.timeline`);
  // Its way to the score is to the score, whatever mode pieces were last open in.
  await c.evaluate(`${page}.querySelector('a[slot=back][aria-label=Score]').click()`);
  await wait(`${app}?.querySelector('mnx-studio-piece')?.mode === 'edit'`);

  console.log('Play-along smoke passed: counted in, kept the tempo, stepped by bars, stood still paused; followed a simulated player to a stop; opened a file and a library piece; remembered its settings; no editor loaded.');
  if (c.logs.length) throw new Error('Browser console errors: ' + c.logs.join('\n'));
} finally { ws?.close(); await stopChrome(chrome); await fs.rm(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); await library.close(); }
