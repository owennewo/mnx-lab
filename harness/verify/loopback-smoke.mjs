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
import { devtoolsPort, connect, client, until, STUDIO_STATE, stopChrome, chooseInView, pressInView } from './browserHarness.mjs';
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
  const panel = `${page}?.querySelector('mnx-follow-panel')`;
  const button = text => `[...${panel}.renderRoot.querySelectorAll('button'), ...${player}.session.player.renderRoot.querySelectorAll('button')].find(b => (b.getAttribute('aria-label') ?? b.textContent).trim() === ${JSON.stringify(text)})`;
  const click = text => c.evaluate(`${button(text)}.click()`);
  const choose = (key, word) => c.evaluate(chooseInView(`${page}.querySelector('mnx-score-frame')`, key, word));
  const calibrate = () => c.evaluate(pressInView(`${page}.querySelector('mnx-score-frame')`, 'calibrate'));
  /** To the bar before or after, by the arrow keys. */
  const turn = way => c.evaluate(`void window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Arrow${way}', bubbles: true }))`);
  const status = `${player}.session.status`;
  const beat = `${player}.session.following.cursor.beat`;

  await c.send('Page.addScriptToEvaluateOnNewDocument', { source: `
    const connect = AudioNode.prototype.connect;
    window.__refuse = false; window.__late = 0;
    // Every context the page plays through, joined and made late by __late seconds: a device whose delay nobody reports.
    let hub, wire; const wires = new Map();
    const open = () => {
      if (hub) return;
      hub = new AudioContext(); wire = hub.createMediaStreamDestination(); window.__delay = hub.createDelay(1);
      connect.call(window.__delay, wire);
    };
    AudioNode.prototype.connect = function (to, ...rest) {
      const c = this.context;
      if (to === c.destination && c instanceof AudioContext && c !== hub) {
        open();
        if (!wires.has(c)) { const w = c.createMediaStreamDestination(); wires.set(c, w); connect.call(hub.createMediaStreamSource(w.stream), window.__delay); }
        connect.call(this, wires.get(c));
      }
      return connect.call(this, to, ...rest);
    };
    localStorage.setItem('mnx-studio.follow-tests', 'on');
    navigator.mediaDevices.getUserMedia = async constraints => {
      window.__asked = constraints.audio;
      if (window.__refuse) throw new DOMException('no', 'NotAllowedError');
      open(); await hub.resume(); window.__delay.delayTime.value = window.__late;
      return window.__stream = wire.stream.clone();
    };` });
  const notice = `${panel}.renderRoot.querySelector('.notice')?.textContent ?? ''`;
  const off = `${player}.session.hearing.off`;
  await c.send('Page.navigate', { url: `${origin}/studio/#/play` });
  await wait(`!!${player}?.session?.timeline`);
  await choose('mode', 'Loopback');
  await wait(`/speakers, not headphones/.test(${status})`);
  assert.ok(!requested.some(url => /listener\.worker|effetune/.test(url)), 'the listener loaded before it was wanted');

  // ── refused ───────────────────────────────────────────────────────────────
  await c.evaluate('window.__refuse = true');
  await click('Play');
  await wait(`/may not use the microphone/.test(${notice}) && !!${button('Play')}`);

  // ── the follower keeps with the synth ─────────────────────────────────────
  await c.evaluate('window.__refuse = false');
  await turn('Right');
  await wait(`${player}.session.following.cursor.beat === 4`);
  await click('Play');
  await wait(`!!${button('Pause')} && ${player}.session.following.marks.size > 6`);
  assert.equal(await c.evaluate(notice), '');
  assert.deepEqual(await c.evaluate('window.__asked'), { echoCancellation: false, noiseSuppression: false, autoGainControl: false });
  assert.ok(await c.evaluate(`${player}.session.level`) > -65, 'the level is not measured');
  const against = async () => { const errors = await c.evaluate(`(async () => { const p = ${player}, out = []; for (let i = 0; i < 80; i++) { await new Promise(r => setTimeout(r, 100));
    const at = p.session.player.position; out.push((p.session.following.cursor.beat - Number(at.num) / Number(at.den) * 4) / (p.session.bpm / 60)); } return out; })()`);
  const middle = [...errors].sort((a, b) => a - b)[errors.length >> 1], worst = Math.max(...errors.map(Math.abs));
  console.log(`cursor against synth: middle ${middle.toFixed(3)} s, worst ${worst.toFixed(3)} s`); return { middle, worst }; };
  const { middle, worst } = await against();
  assert.ok(Math.abs(middle) < 0.12 && worst < 0.5, `the cursor was ${middle} s from the synth, ${worst} s at worst`);
  const marks = await c.evaluate(`[...${player}.session.following.marks.values()].map(m => m === 'missed' ? 'missed' : 'heard')`);
  console.log(`${marks.filter(m => m === 'heard').length} notes heard, ${marks.filter(m => m === 'missed').length} missed`);
  assert.ok(marks.filter(m => m === 'missed').length <= marks.length * 0.2, 'many notes the synth played were missed');

  // ── the synth moves, and nobody tells the follower ────────────────────────
  // Early in a bar, so that the next one is far enough away to tell.
  await wait(`Number(${player}.session.player.position.num) / Number(${player}.session.player.position.den) * 4 % 4 < 1`);
  await turn('Right');
  await wait(`Math.abs(${off}) > 0.8`);
  await wait(`Math.abs(${off}) < 0.3 && /with the synth|0\\.[12] s/.test(${status})`);
  await click('Pause');
  assert.ok(await c.evaluate(`${player}.session.microphone !== null`), 'pausing stopped the listening');
  await wait(`${player}.session.following.cursor.stopped > 0.5`);
  await click('Stop listening');
  await wait(`${player}.session.microphone === null && window.__stream.getTracks().every(t => t.readyState === 'ended')`);

  // ── a delay nobody reports, measured and allowed for ──────────────────────
  await c.evaluate('window.__late = 0.2');
  await calibrate();
  await wait(`!!${button('Cancel')}`);
  await click('Cancel');
  await wait(`!${button('Cancel')}`);
  await calibrate();
  await wait(`/Calibrated/.test(${notice})`);
  const lag = await c.evaluate(`${player}.session.settings.lag`);
  console.log(`calibrated: ${lag} s with 0.2 s added`);
  assert.ok(Math.abs(lag - 0.2) < 0.08, `0.2 s was measured as ${lag}`);
  assert.equal(await c.evaluate(`JSON.parse(localStorage.getItem('mnx-studio.play-along')).lag`), lag);
  await click('Play');
  await wait(`!!${button('Pause')} && ${player}.session.following.marks.size > 6`);
  const allowed = await against();
  assert.ok(Math.abs(allowed.middle) < 0.06 && allowed.worst < 0.3, `calibrated, the cursor was still ${allowed.middle} s from the synth, ${allowed.worst} s at worst`);
  await click('Stop listening');

  console.log('Loopback smoke passed: a refusal is explained; the cursor kept with the synth by ear, found it again after a jump of a bar, saw it stop; the microphone was let go; a hidden delay was calibrated away.');
  if (c.logs.length) throw new Error('Browser console errors: ' + c.logs.join('\n'));
} finally { ws?.close(); await stopChrome(chrome); await fs.rm(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); await library.close(); }
