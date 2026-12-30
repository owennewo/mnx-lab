// Loopback on the play-along page (docs/play-along.md): the synth plays, the listener hears it and the
// follower keeps the cursor with it, told nothing but the score, the bar and the tempo.
//
// The microphone here is a wire: `getUserMedia` hands back what the page sends to its speakers. All the rest
// is the real thing — the capture worklet, JIT-MPE and the follower in their worker, and the two clocks —
// so what this proves is everything but a room. Its own private library. Usage: npm run smoke:loopback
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
const profile = await fs.mkdtemp(`${os.tmpdir()}/mnx-loopback-browser-`);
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

  await c.send('Page.addScriptToEvaluateOnNewDocument', { source: `
    const connect = AudioNode.prototype.connect;
    window.__wire = null; window.__refuse = false;
    AudioNode.prototype.connect = function (to, ...rest) {
      if (to === this.context.destination && !window.__wire) window.__wire = this.context.createMediaStreamDestination();
      if (to === this.context.destination && window.__wire.context === this.context) connect.call(this, window.__wire);
      return connect.call(this, to, ...rest);
    };
    navigator.mediaDevices.getUserMedia = async constraints => {
      window.__asked = constraints.audio;
      if (window.__refuse) throw new DOMException('no', 'NotAllowedError');
      // The synth makes its context as the page opens or when it first plays: an open one is needed here.
      for (let i = 0; i < 200 && !window.__wire; i++) await new Promise(r => setTimeout(r, 50));
      return window.__stream = window.__wire.stream.clone();
    };` });
  const notice = `${player}.renderRoot.querySelector('.notice')?.textContent ?? ''`;
  const off = `${player}.hearing.off`;
  await c.send('Page.navigate', { url: `${origin}/studio/#/play` });
  await wait(`!!${player}?.timeline`);
  await click('Loopback');
  await wait(`/speakers, not headphones/.test(${status})`);
  assert.ok(!requested.some(url => /listener\.worker|effetune/.test(url)), 'the listener loaded before it was wanted');

  // ── refused ───────────────────────────────────────────────────────────────
  await c.evaluate('window.__refuse = true');
  await click('Play');
  await wait(`/may not use the microphone/.test(${notice}) && !!${button('Play')}`);

  // ── the follower keeps with the synth ─────────────────────────────────────
  await c.evaluate('window.__refuse = false');
  await click('Next bar');
  await wait(`${player}.view.cursor.beat === 4`);
  await click('Play');
  await wait(`!!${button('Pause')} && ${player}.view.marks.size > 6`);
  assert.equal(await c.evaluate(notice), '');
  assert.deepEqual(await c.evaluate('window.__asked'), { echoCancellation: false, noiseSuppression: false, autoGainControl: false });
  assert.ok(await c.evaluate(`${player}.level`) > -65, 'the level is not measured');
  const errors = await c.evaluate(`(async () => { const p = ${player}, out = []; for (let i = 0; i < 80; i++) { await new Promise(r => setTimeout(r, 100));
    const own = p.keepUp.estimate(0).places[0]; out.push((p.view.cursor.beat - own.beat) / own.beatsPerSecond); } return out; })()`);
  const middle = [...errors].sort((a, b) => a - b)[errors.length >> 1], worst = Math.max(...errors.map(Math.abs));
  console.log(`cursor against synth: middle ${middle.toFixed(3)} s, worst ${worst.toFixed(3)} s`);
  assert.ok(Math.abs(middle) < 0.12 && worst < 0.5, `the cursor was ${middle} s from the synth, ${worst} s at worst`);
  const marks = await c.evaluate(`[...${player}.view.marks.values()].map(m => m === 'missed' ? 'missed' : 'heard')`);
  console.log(`${marks.filter(m => m === 'heard').length} notes heard, ${marks.filter(m => m === 'missed').length} missed`);
  assert.ok(marks.filter(m => m === 'missed').length <= marks.length * 0.2, 'many notes the synth played were missed');

  // ── the synth moves, and nobody tells the follower ────────────────────────
  // Early in a bar, so that the next one is far enough away to tell.
  await wait(`${player}.keepUp.estimate(0).places[0].beat % 4 < 1`);
  await click('Next bar');
  await wait(`Math.abs(${off}) > 0.8`);
  await wait(`Math.abs(${off}) < 0.3 && /with the synth|0\\.[12] s/.test(${status})`);
  await click('Pause');
  assert.ok(await c.evaluate(`${player}.microphone !== null`), 'pausing stopped the listening');
  await wait(`${player}.view.cursor.stopped > 0.5`);
  await click('Stop listening');
  await wait(`${player}.microphone === null && window.__stream.getTracks().every(t => t.readyState === 'ended')`);

  console.log('Loopback smoke passed: a refusal is explained; the cursor kept with the synth by ear, found it again after a bar button, saw it stop; the microphone was let go.');
  if (c.logs.length) throw new Error('Browser console errors: ' + c.logs.join('\n'));
} finally { ws?.close(); await stopChrome(chrome); await fs.rm(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); await library.close(); }
