// The play-along page (docs/play-along.md): #/play and #/play/<piece>.
//
// Keep up counts in and then moves the cursor with the synth; the bar buttons count in again from
// their bar; pausing stands still. Each thing to show can be hidden, a guess is
// called one, and a bar button starts nobody who is paused or stopped. The simulated player is chased and its stop is seen. A file from
// the device and a piece of the library both open, no editor is loaded, the choices are remembered
// and a phone does not scroll sideways. Its own private library. Usage: npm run smoke:play-along
import { chromeBin, TEST_BROWSER_FLAGS } from './chromeBin.mjs';
import os from 'node:os';
import fs from 'node:fs/promises';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import { devtoolsPort, connect, client, until, STUDIO_STATE, stopChrome } from './browserHarness.mjs';
import { startLocalLibrary } from './localLibrary.mjs';
const fixture = fileURLToPath(new URL('../../converters/fixtures/House-of-the-Rising-Sun.gpx', import.meta.url));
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
  const button = text => `[...${player}.renderRoot.querySelectorAll('button')].find(b => (b.getAttribute('aria-label') ?? b.textContent).trim() === ${JSON.stringify(text)})`;
  const click = text => c.evaluate(`${button(text)}.click()`);
  const status = `${player}.renderRoot.querySelector('.status').textContent`;
  const beat = `${player}.view.cursor.beat`;
  /** How many different colours the canvas holds: a blank one holds one. */
  const colours = `(() => { const v = ${player}.renderRoot.querySelector('canvas'), d = v.getContext('2d').getImageData(0, 0, v.width, v.height).data, seen = new Set();
    for (let i = 0; i < d.length; i += 4 * 97) seen.add(d[i] << 16 | d[i + 1] << 8 | d[i + 2]); return seen.size; })()`;

  // ── the library leads to it ───────────────────────────────────────────────
  await c.send('Page.navigate', { url: `${origin}/studio/#/` });
  await wait(`!!${app}?.querySelector('header a[aria-label="Play along"]')`);
  await c.evaluate(`${app}.querySelector('header a[aria-label="Play along"]').click()`);
  await wait(`!!${player}?.timeline`);
  await wait(`${colours} > 6`);
  assert.equal(await c.evaluate(beat), 0);

  // ── what to show ──────────────────────────────────────────────────────────
  const key = `${player}.renderRoot.querySelector('.source').textContent`;
  assert.equal(await c.evaluate(key), 'Right hand from the score. Left hand guessed');
  /** The canvas as it stands, to tell whether a choice changed it. */
  const picture = `${player}.renderRoot.querySelector('canvas').toDataURL()`;
  for (const choice of ['Right fingers', 'Finger tracks', 'Chord boxes', 'Colour']) {
    await c.evaluate(`void (window.__before = ${picture})`);
    await click(choice);
    await wait(`${button(choice)}.getAttribute('aria-pressed') === 'false' && ${picture} !== window.__before`);
  }
  assert.equal(await c.evaluate(`!!${player}.renderRoot.querySelector('.hand')`), false, 'the hand is a key to colours that are not shown');
  for (const choice of ['Finger tracks', 'Chord boxes', 'Colour']) await click(choice);
  await wait(`!!${player}.renderRoot.querySelector('.hand')`);

  // ── Keep up ───────────────────────────────────────────────────────────────
  await c.evaluate(`(() => { const i = ${player}.renderRoot.querySelector('.tempo input'); i.value = '120'; i.dispatchEvent(new Event('change')); })()`);
  await click('Play');
  await wait(`!!${player}.renderRoot.querySelector('.count')`);
  assert.match(await c.evaluate(status), /Counting in to bar 1/);
  assert.equal(await c.evaluate(beat), 0, 'the cursor moved during the count-in');
  await wait(`${beat} > 1 && !${player}.renderRoot.querySelector('.count')`);
  // The cursor keeps the tempo: two beats a second.
  const [from, to, seconds] = await c.evaluate(`(async () => { const a = ${beat}, t = performance.now(); await new Promise(r => setTimeout(r, 1000)); return [a, ${beat}, (performance.now() - t) / 1000]; })()`);
  assert.ok(Math.abs((to - from) / seconds - 2) < 0.25, `the cursor moved ${(to - from) / seconds} beats a second at 120 bpm`);
  assert.equal(await c.evaluate(`${player}.view.marks.size`), 0, 'Keep up marked notes it never listened for');
  await click('Next bar');
  await wait(`!!${player}.renderRoot.querySelector('.count') && ${beat} % 4 === 0 && ${beat} > 0`);
  await wait(`${beat} % 4 > 0.5`);
  await click('Pause');
  // The frame in flight when it was pressed still lands.
  await new Promise(r => setTimeout(r, 200));
  const stood = await c.evaluate(beat);
  await new Promise(r => setTimeout(r, 400));
  assert.equal(await c.evaluate(beat), stood, 'the cursor moved while paused');
  await click('Previous bar');
  await wait(`${beat} === (Math.floor(${stood} / 4) - 1) * 4`);
  await new Promise(r => setTimeout(r, 300));
  assert.ok(await c.evaluate(`!!${button('Play')} && !${player}.renderRoot.querySelector('.count')`), 'a bar button started a paused player');

  // ── a file from this device ───────────────────────────────────────────────
  const input = await c.send('Runtime.evaluate', { expression: `${page}.querySelector('input[type=file]')` });
  await c.send('DOM.setFileInputFiles', { files: [fixture], objectId: input.result.result.objectId });
  await wait(`${player}?.timeline?.bars.length === 49`);
  await wait(`${colours} > 4`);
  assert.equal(await c.evaluate(key), 'Left hand guessed');

  // ── the simulated player ──────────────────────────────────────────────────
  await click('Simulated');
  await click('Chord boxes');
  await click('Play');
  await wait(`${player}.view.marks.size > 4 && ${beat} > 2`);
  await click('Stop playing');
  await wait(`/waiting for you/.test(${status})`);
  assert.ok(await c.evaluate(`!!${button('Carry on')}`));
  await click('Next bar');
  await new Promise(r => setTimeout(r, 300));
  assert.ok(await c.evaluate(`!!${button('Carry on')} && !!${button('Pause')}`), 'a bar button started a player who had stopped');
  await click('Pause');
  await click('Next bar');
  await wait(`/will start from bar/.test(${status}) && !!${button('Play')}`);

  // ── a phone, and what is remembered ───────────────────────────────────────
  await c.send('Emulation.setDeviceMetricsOverride', { width: 412, height: 780, deviceScaleFactor: 2, mobile: true });
  await c.send('Page.reload');
  await wait(`!!${player}?.timeline`);
  assert.deepEqual(await c.evaluate(`['mode', 'right', 'tracks', 'boxes', 'colour'].map(k => ${player}.settings[k])`), ['simulated', false, true, false, true], 'the choices were not remembered');
  assert.equal(await c.evaluate(`document.documentElement.scrollWidth > innerWidth || ${player}.scrollWidth > innerWidth`), false, 'the page overflows a phone sideways');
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
  await wait(`${page}?.querySelector('h1')?.textContent === ${JSON.stringify(title)} && !!${player}?.timeline`);
  // Its way to the score is to the score, whatever mode pieces were last open in.
  await c.evaluate(`[...${page}.querySelectorAll('header a')].find(a => a.textContent === 'Score').click()`);
  await wait(`${app}?.querySelector('mnx-studio-piece')?.mode === 'edit'`);

  console.log('Play-along smoke passed: counted in, kept the tempo, stepped by bars, stood still paused; followed a simulated player to a stop; opened a file and a library piece; remembered its settings; no editor loaded.');
  if (c.logs.length) throw new Error('Browser console errors: ' + c.logs.join('\n'));
} finally { ws?.close(); await stopChrome(chrome); await fs.rm(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); await library.close(); }
