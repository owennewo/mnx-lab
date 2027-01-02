// Microphone mode on the play-along page (docs/play-along.md): someone plays a ukulele, and the follower finds
// them by ear, told nothing but the score, the bar and the tempo.
//
// The player is a recording made here: mnx-lab's synth, rendered in Node, played into a `getUserMedia` of this
// test's own. So it is a perfect player on a clean line, and what this proves is the page. The key-tap
// calibration is real key presses, each with a click made by the test a known time later.
// Its own private library. Usage: npm run smoke:microphone
import { readFileSync } from 'node:fs';
import { chromeBin, TEST_BROWSER_FLAGS } from './chromeBin.mjs';
import os from 'node:os';
import fs from 'node:fs/promises';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import assert from 'node:assert/strict';
import { devtoolsPort, connect, client, until, STUDIO_STATE, stopChrome, chooseInView, pressInView } from './browserHarness.mjs';
import { startLocalLibrary } from './localLibrary.mjs';
import { createServer } from 'vite';
import { render } from '../../synth/web/host/node.js';
const library = await startLocalLibrary();
const { origin, session } = library;
const profile = await fs.mkdtemp(`${os.tmpdir()}/mnx-microphone-browser-`);
const chrome = spawn(chromeBin(), [...TEST_BROWSER_FLAGS, '--headless=new', '--no-sandbox', '--disable-dev-shm-usage', '--autoplay-policy=no-user-gesture-required',
  '--window-size=1280,800', '--remote-debugging-port=0', `--user-data-dir=${profile}`, 'about:blank'], { stdio: 'ignore' });
let ws;
try {
  ws = new WebSocket(await connect(await devtoolsPort(profile))); await once(ws, 'open');
  const c = client(ws);
  for (const domain of ['Runtime', 'Page', 'Network', 'DOM']) await c.send(`${domain}.enable`);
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
  const notice = `${panel}.renderRoot.querySelector('.notice')?.textContent ?? ''`;

  // ── the player: the page's own ukulele passage, played by the synth ───────
  const vite = await createServer({ configFile: false, appType: 'custom', logLevel: 'error', optimizeDeps: { noDiscovery: true, include: [] }, server: { middlewareMode: true, ws: false } });
  const [{ compilePerformance }, { performanceToStream }, { hostSetup }] = await Promise.all(['performance', 'contractStream', 'hostSetup'].map(name => vite.ssrLoadModule(`/src/audio/${name}.ts`)));
  await vite.close();
  const document_ = JSON.parse(readFileSync('src/playalong/passages/ukulele-picking.mnx.json', 'utf8')), compiled = compilePerformance(document_);
  const routed = hostSetup(compiled.performance, document_);
  const { audio: [left, right] } = render({ setup: routed.setup, notes: performanceToStream(compiled.performance, { partOf: routed.partOf, document: document_ }).notes, seconds: 29, rate: 48000 });
  const pcm = Int16Array.from(left, (v, i) => Math.max(-1, Math.min(1, v + right[i])) * 32000);
  const BPS = 72 / 60, BAR = 4 / BPS;

  await c.send('Page.addScriptToEvaluateOnNewDocument', { source: `
    let hub, wire, late;
    const open = async () => {
      if (!hub) { hub = new AudioContext({ sampleRate: 48000 }); wire = hub.createMediaStreamDestination(); late = hub.createDelay(1); late.connect(wire); }
      await hub.resume();
    };
    window.__late = 0;
    navigator.mediaDevices.getUserMedia = async constraints => {
      window.__asked = constraints.audio; window.__opened = (window.__opened ?? 0) + 1;
      await open(); late.delayTime.value = window.__late;
      return window.__stream = wire.stream.clone();
    };
    // Someone plays from this many seconds into the recording, for this long; __began is when, on the page's clock.
    window.__play = (from, seconds) => {
      window.__sound ??= (() => { const raw = atob(window.__pcm), b = hub.createBuffer(1, raw.length / 2, 48000), out = b.getChannelData(0);
        for (let i = 0; i < out.length; i++) out[i] = ((raw.charCodeAt(2 * i) | raw.charCodeAt(2 * i + 1) << 8) << 16 >> 16) / 32768; return b; })();
      const source = hub.createBufferSource(); source.buffer = window.__sound; source.connect(late);
      source.start(hub.currentTime + 0.1, from, seconds); window.__began = performance.now() / 1000 + 0.1;
    };
    // A key makes a click as it goes down, and a softer one as it comes up.
    const knock = loud => { const b = hub.createBuffer(1, 480, 48000), d = b.getChannelData(0); for (let i = 0; i < 480; i++) d[i] = loud * (Math.random() * 2 - 1) * Math.exp(-i / 60); const s = hub.createBufferSource(); s.buffer = b; s.connect(late); s.start(); };
    window.addEventListener('keydown', () => hub && knock(0.3), true); window.addEventListener('keyup', () => hub && knock(0.1), true);` });
  await c.send('Page.navigate', { url: `${origin}/studio/#/play` });
  await wait(`!!${player}?.session?.timeline`);
  await c.evaluate(`window.__pcm = ${JSON.stringify(Buffer.from(pcm.buffer).toString('base64'))}; { const s = ${page}.querySelector('select'); s.value = 'ukulele-picking'; s.dispatchEvent(new Event('change')); }`);
  await wait(`${player}.session.timeline.strings.length === 4`);
  await wait(`!!${button('Record')} && !!${button('Play')}`);

  assert.equal(await c.evaluate(`${panel}.renderRoot.textContent.trim()`), '', 'there is a panel before anything is listening');

  // ── the keys: how late the microphone is ──────────────────────────────────
  await c.evaluate('window.__late = 0.15');
  await calibrate();
  await wait(`/Tap any key 10 times/.test(${status})`);
  for (let i = 0; i < 10; i++) {
    // The space bar would press the button that has the focus, or start listening.
    for (const type of ['keyDown', 'keyUp']) { await c.send('Input.dispatchKeyEvent', { type, key: ' ', code: 'Space', text: type === 'keyDown' ? ' ' : undefined, windowsVirtualKeyCode: 32 }); await new Promise(r => setTimeout(r, 90)); }
    await new Promise(r => setTimeout(r, 480));
  }
  await wait(`/Calibrated/.test(${notice})`);
  const micLag = await c.evaluate(`${player}.session.settings.micLag`);
  console.log(`calibrated by tapping: ${micLag} s with 0.15 s added`);
  assert.ok(Math.abs(micLag - 0.15) < 0.08, `0.15 s was measured as ${micLag}`);
  assert.equal(await c.evaluate(`${player}.session.settings.lag`), null, 'the loopback figure was changed too');

  // ── someone plays from the first bar ──────────────────────────────────────
  // One press counts a bar in, and nothing that is heard meanwhile counts.
  await click('Record');
  await wait(`/Counting in to bar 1/.test(${status}) && !!${button('Stop recording')} && !!${button('Restart')} && !${button('Play')} && !${button('Record')}`);
  await c.evaluate('window.__play(0, 1)');
  await wait(`/Listening. Start from bar 1/.test(${status})`);
  const against = async (bar, seconds) => { const errors = await c.evaluate(`(async () => { const p = ${player}, out = []; for (let i = 0; i < ${seconds * 10}; i++) { await new Promise(r => setTimeout(r, 100));
    const at = performance.now() / 1000 - window.__began; if (at > 1) out.push(p.session.following.cursor.beat / ${BPS} - at - ${bar * BAR}); } return out; })()`);
    const middle = [...errors].sort((a, b) => a - b)[errors.length >> 1], worst = Math.max(...errors.map(Math.abs));
    console.log(`cursor against the player from bar ${bar + 1}: middle ${middle.toFixed(3)} s, worst ${worst.toFixed(3)} s`);
    assert.ok(Math.abs(middle) < 0.1 && worst < 0.35, `the cursor was ${middle} s from the player, ${worst} s at worst`); };
  // The beat leads from the end of the count; with nobody playing it is given two beats, and then waits with the cursor at the start.
  const mood = `${player}.session.following.target?.picture.mood`, beatWord = `${panel}.renderRoot.querySelector('.beat')?.textContent ?? ''`;
  await wait(`${mood} === 'on' && ${beat} > 0.5 && /On the beat/.test(${beatWord})`);
  await wait(`${mood} === 'quiet' && ${beat} < 0.05 && /is waiting/.test(${beatWord})`);
  // Nobody plays, and the microphone could as well be muted.
  const you = `${panel}.renderRoot.querySelector('.you').textContent`;
  await wait(`/no sound from the microphone/.test(${you})`);
  await c.evaluate('window.__play(0, 5)');
  await against(0, 4.5);
  assert.match(await c.evaluate(you), /now\. Average/);
  assert.ok(await c.evaluate(`!${panel}.renderRoot.querySelector('.acts')`), 'the panel takes room while listening');
  await wait(`/waiting for you/.test(${status})`);

  // ── another bar is a new start, and the microphone stays open ────────────
  await turn('Right');
  const from = await c.evaluate(beat);
  assert.ok(from % 4 === 0 && from >= 4, `the next start is at beat ${from}`);
  assert.ok(await c.evaluate(`!!${button('Stop recording')}`), 'the arrow key stopped the listening');
  await wait(`/Listening. Start from bar/.test(${status})`);
  await c.evaluate(`window.__play(${from / BPS}, 4)`);
  await against(from / 4, 3.5);
  assert.equal(await c.evaluate('window.__opened'), 2, 'the microphone was opened again');

  // ── again from where it began, in one press ──────────────────────────────
  await wait(`/waiting for you/.test(${status})`);
  await click('Restart');
  await wait(`/Listening. Start from bar 1/.test(${status}) && Math.abs(${beat}) < 0.5`);
  // At the tempo, but a beat behind it: it holds, and then comes to them.
  await wait(`${player}.session.following.target.picture.line > 0.85`);
  await c.evaluate('window.__play(0, 9)');
  await wait(`${mood} === 'off' && /Behind the beat/.test(${beatWord})`);
  if (process.env.SHOTS) await (await import('node:fs/promises')).writeFile(`${process.env.SHOTS}/behind.png`, Buffer.from((await c.send('Page.captureScreenshot')).result.data, 'base64'));
  await wait(`${mood} === 'on' && ${player}.session.following.target.picture.gap < 0.2 && ${beat} > 7`);
  const met = await c.evaluate(`${player}.session.following.target.picture.line / ${BPS} - (performance.now() / 1000 - window.__began)`);
  console.log(`the beat came back ${met.toFixed(3)} s from the player`);
  assert.ok(Math.abs(met) < 0.15, `the beat came back ${met} s from the player`);
  assert.match(await c.evaluate(`${panel}.renderRoot.querySelector('.pace').textContent`), /On tempo|% (slow|fast)/);

  // ── a loop is all there is to listen for: playing it again takes the cursor back ──
  // What is still sounding would be heard as the loop's first notes.
  await wait(`/waiting for you/.test(${status})`);
  // One performance is of the same bars at the same speed: neither can be changed until the listening stops.
  const tray = `${player}.session.player`, held = `[...${tray}.renderRoot.querySelectorAll('.field.loop button, button.field.rate')].every(b => b.disabled && /while you record/.test(b.title))`;
  assert.ok(await c.evaluate(held), 'the loop or the rate can be changed while the microphone is listening');
  await c.evaluate(`${tray}.setLoopBars({ first: 1, last: 2 }); ${tray}.setRate(0.5)`);
  assert.deepEqual(await c.evaluate(`[${tray}.loop, ${tray}.playback.rate]`), [null, 1], 'the loop or the rate was changed while the microphone was listening');
  await click('Stop recording');
  await wait(`!${tray}.renderRoot.querySelector('button.field.rate').disabled && !${tray}.renderRoot.querySelector('.field.loop .toggle').disabled`);
  await c.evaluate(`${tray}.setLoopBars({ first: 1, last: 2 })`);
  await click('Record');
  await wait(`/Listening. Start from bar 2/.test(${status}) && Math.abs(${beat} - 4) < 0.05`);
  await c.evaluate(`window.__play(${BAR}, ${2 * BAR})`);
  await wait(`${beat} > 10`);
  await wait(`performance.now() / 1000 - window.__began > ${2 * BAR - 0.15}`);
  await c.evaluate(`window.__play(${BAR}, ${2 * BAR})`);
  await new Promise(r => setTimeout(r, 2500));
  const again = await c.evaluate(`({ off: ${beat} / ${BPS} - (performance.now() / 1000 - window.__began) - ${BAR}, bar: ${player}.session.bar })`);
  console.log(`second time round the loop: ${again.off.toFixed(3)} s from the player, in bar ${again.bar + 1}`);
  assert.ok(Math.abs(again.off) < 0.35, `the cursor did not go back with the loop: ${JSON.stringify(again)}`);
  assert.equal(await c.evaluate('window.__opened'), 4, 'the loop opened the microphone again');
  assert.equal(await c.evaluate(`${player}.session.ending`), null, 'a loop would stop by itself');
  await click('Stop recording');
  await wait(`!!${button('Record')} && window.__stream.getTracks().every(t => t.readyState === 'ended')`);

  // ── the last two bars: a while after the end it stops by itself, ready at the top ──
  await c.evaluate(`${tray}.setLoopBars(null); ${tray}.goTo(6)`);
  await wait(`${tray}.loop === null && ${player}.session.bar === 6`);
  // The loop's playing goes on for a while after it was let go, and would be heard as these bars' first notes.
  await wait(`performance.now() / 1000 - window.__began > ${2 * BAR + 1}`);
  await click('Record');
  await wait(`/Listening. Start from bar/.test(${status})`);
  await c.evaluate(`window.__play(${6 * BAR}, ${2 * BAR + 1})`);
  await wait(`!!${button('Record')} && /reached the end/.test(${panel}.renderRoot.textContent) && ${player}.session.bar === 0 && window.__stream.getTracks().every(t => t.readyState === 'ended')`);
  const after = await c.evaluate(`performance.now() / 1000 - window.__began`) - 2 * BAR;
  console.log(`stopped ${after.toFixed(1)} s after the last bar`);
  assert.ok(after > 4 && after < 9, `it stopped ${after} s after the last bar`);

  console.log('Microphone smoke passed: tapping measured the microphone; the cursor waited for the first note and kept with the player; another bar was a new start with the microphone still open; a loop took the cursor back each time it was played; it was let go; and at the end of the piece it stopped by itself.');
  if (c.logs.length) throw new Error('Browser console errors: ' + c.logs.join('\n'));
} finally { ws?.close(); await stopChrome(chrome); await fs.rm(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); await library.close(); }
