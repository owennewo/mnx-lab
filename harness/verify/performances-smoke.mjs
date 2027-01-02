// Performances (docs/play-along.md): a piece played with the microphone in Follow is saved with its log, is listed
// beside the piece, plays back in the browser, can be pinned and deleted, and comes out through the operator's tool.
// One that could not be sent waits in the browser and goes when studio next opens.
//
// The player is mnx-lab's synth, rendered in Node, played into a `getUserMedia` of this test's own.
// Its own private library. Usage: npm run smoke:performances
import { chromeBin, TEST_BROWSER_FLAGS } from './chromeBin.mjs';
import os from 'node:os';
import fs from 'node:fs/promises';
import { execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import { once } from 'node:events';
import assert from 'node:assert/strict';
import { devtoolsPort, connect, client, until, STUDIO_STATE, stopChrome, chooseInView } from './browserHarness.mjs';
import { startLocalLibrary } from './localLibrary.mjs';
import { createServer } from 'vite';
import { render } from '../../synth/web/host/node.js';
const library = await startLocalLibrary();
const { origin, session } = library;
const bytes = new Uint8Array(await fs.readFile(new URL('../../converters/fixtures/Sun-did-glide.gp', import.meta.url)));
const sha256 = Buffer.from(await crypto.subtle.digest('SHA-256', bytes)).toString('hex');
const manifest = { expected_revision: null, source: { kind: 'soundslice', id: 'Played' }, tags: [],
  renditions: [{ id: 'played-gp', format: 'gp', role: 'export', producer: 'soundslice-cli', producer_version: null, producer_options: null, filename: 'score.gp', sha256, file: 'score' }],
  canonical: { mode: 'initialize', rendition_id: 'played-gp' }, derived_tags: [{ dimension: 'title', value: 'Sun did glide', source_ref: 'sidecar' }] };
// The original recording is the synth too, with its sync: a bar's start, in seconds, for each bar.
const vite = await createServer({ configFile: false, appType: 'custom', logLevel: 'error', optimizeDeps: { noDiscovery: true, include: [] }, server: { middlewareMode: true, ws: false } });
const [{ compilePerformance }, { performanceToStream }, { hostSetup }, { makeTimeline }] = await Promise.all(['audio/performance', 'audio/contractStream', 'audio/hostSetup', 'playalong/timeline'].map(name => vite.ssrLoadModule(`/src/${name}.ts`)));
await vite.close();
const score = JSON.parse(await fs.readFile(new URL('../../converters/fixtures/Sun-did-glide.mnx.json', import.meta.url), 'utf8')), compiled = compilePerformance(score), routed = hostSetup(compiled.performance, score);
const played = seconds => {
  const { audio: [left, right] } = render({ setup: routed.setup, notes: performanceToStream(compiled.performance, { partOf: routed.partOf, document: score }).notes.filter(n => n.at < seconds - 1), seconds, rate: 48000 });
  return Int16Array.from(left, (v, i) => Math.max(-1, Math.min(1, v + right[i])) * 32000);
};
const original = played(40), wav = Buffer.alloc(44 + original.length * 2), { timeline } = makeTimeline(score, compiled.performance);
wav.write('RIFF', 0); wav.writeUInt32LE(wav.length - 8, 4); wav.write('WAVEfmt ', 8); wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22); wav.writeUInt32LE(48000, 24); wav.writeUInt32LE(96000, 28); wav.writeUInt16LE(2, 32); wav.writeUInt16LE(16, 34); wav.write('data', 36); wav.writeUInt32LE(original.length * 2, 40);
Buffer.from(original.buffer).copy(wav, 44);
manifest.recordings = [{ id: 'the-original', kind: 'audio', source_id: '1', name: 'Original', mime: 'audio/wav', external_id: null, duration_s: 40, file: 'sound', sha256: Buffer.from(await crypto.subtle.digest('SHA-256', wav)).toString('hex'),
  syncpoints: timeline.bars.map((b, i) => [i, b.from * 60 / timeline.bpm]).filter(([, at]) => at < 39) }];
const form = new FormData(); form.set('sound', new Blob([wav]), 'sound.wav'); form.set('manifest', JSON.stringify(manifest)); form.set('score', new Blob([bytes]), 'score.gp');
const stored = await fetch(`${origin}/api/library/ingest`, { method: 'POST', headers: { Authorization: `Bearer ${library.writeToken}`, 'Cf-Access-Jwt-Assertion': session.machine }, body: form });
assert.equal(stored.status, 200);
const id = (await stored.json()).snapshot.piece.id;
const profile = await fs.mkdtemp(`${os.tmpdir()}/mnx-performances-browser-`), out = await fs.mkdtemp(`${os.tmpdir()}/mnx-performances-out-`);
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
  const wait = expression => until(c, expression, { timeoutMs: 25000, describe: STUDIO_STATE });
  const page = "document.querySelector('mnx-studio')?.shadowRoot?.querySelector('mnx-studio-piece')", piece = `${page}?.shadowRoot`;
  const follow = `${piece}?.querySelector('mnx-play-along')`, player = `${piece}?.querySelector('mnx-player')`, panel = `${piece}?.querySelector('mnx-studio-play-panel')`, sheet = `${panel}?.renderRoot.querySelector('mnx-studio-performances')`, slot = `${player}?.renderRoot.querySelector('[data-loaded]')`;
  const within = (host, text) => `[...${host}.renderRoot.querySelectorAll('button')].find(b => (b.getAttribute('aria-label') ?? b.textContent).trim() === ${JSON.stringify(text)})`;
  const shot = async name => { if (!process.env.SHOTS) return; const s = await c.send('Page.captureScreenshot'); await fs.writeFile(`${process.env.SHOTS}/${name}.png`, Buffer.from(s.result.data, 'base64')); };

  // ── the player: the piece's own score, played by the synth ────────────────
  const pcm = played(14);
  await c.send('Page.addScriptToEvaluateOnNewDocument', { source: `
    localStorage.getItem('mnx-studio.play-along') ?? localStorage.setItem('mnx-studio.play-along', '{"mode":"loopback"}');
    localStorage.getItem('mnx-studio.mode') ?? localStorage.setItem('mnx-studio.mode', 'follow');
    let hub, wire;
    navigator.mediaDevices.getUserMedia = async () => {
      window.__opened = (window.__opened ?? 0) + 1;
      if (!hub) { hub = new AudioContext({ sampleRate: 48000 }); wire = hub.createMediaStreamDestination(); }
      await hub.resume();
      return window.__stream = wire.stream.clone();
    };
    window.__play = pcm => {
      const raw = atob(pcm), b = hub.createBuffer(1, raw.length / 2, 48000), out = b.getChannelData(0);
      for (let i = 0; i < out.length; i++) out[i] = ((raw.charCodeAt(2 * i) | raw.charCodeAt(2 * i + 1) << 8) << 16 >> 16) / 32768;
      const source = hub.createBufferSource(); source.buffer = b; source.connect(wire); source.start(); window.__began = performance.now();
    };` });
  await c.send('Page.navigate', { url: `${origin}/studio/#/piece/${id}` });
  await wait(`!!${follow}?.session?.timeline && !!${player}?.performance`);
  // The tests of the follower are not offered, and one left on by an older build is not gone back to.
  assert.equal(await c.evaluate(`${follow}.session.settings.mode`), 'keep-up');
  assert.ok(await c.evaluate(`${piece}.querySelector('mnx-score-frame').coverRows.every(r => r.key !== 'mode')`), 'View offers the follower’s tests');
  const press = text => c.evaluate(`${within(player, text)}.click()`);
  // One button: with the synth loaded it plays, and with a new take loaded it records.
  const open = async () => { await c.evaluate(`${panel} || ${slot}.click()`); await wait(`!!${panel}?.renderRoot.querySelector('[data-source=new]')`); };
  const load = async id => { await open(); await c.evaluate(`${panel}.renderRoot.querySelector('[data-source=${id}]').click()`); await wait(`${page}.loaded === '${id}' && !${panel}`); };
  assert.deepEqual(await c.evaluate(`['Play', 'Stop', 'Record'].filter(l => [...${player}.renderRoot.querySelectorAll('button')].some(b => b.getAttribute('aria-label') === l))`), ['Play']);
  await load('new');
  await wait(`!!${within(player, 'Record')} && !${within(player, 'Play')} && /New take/.test(${slot}.textContent)`);
  // The circle is in the middle of its button.
  const off = await c.evaluate(`(b => { const r = b.getBoundingClientRect(), i = b.querySelector('i').getBoundingClientRect(); return Math.abs(r.x + r.width / 2 - i.x - i.width / 2) + Math.abs(r.y + r.height / 2 - i.y - i.height / 2); })(${within(player, 'Record')})`);
  assert.ok(off < 1, `the circle is ${off} px off`);
  await shot('new-take');
  const take = `${piece}.querySelector('mnx-follow-panel')`;
  /** Play this many seconds, then stop listening. */
  const perform = async seconds => {
    if (await c.evaluate(`${page}.loaded !== 'new'`)) await load('new');
    await wait(`!!${within(player, 'Record')}`);
    await press('Record');
    await wait(`!${panel}`);
    await wait(`/Listening. Start/.test(${page}.follow.status)`);
    await c.evaluate(`window.__play(${JSON.stringify(Buffer.from(pcm.buffer, 0, seconds * 96000).toString('base64'))})`);
    await wait(`performance.now() - window.__began > ${seconds * 1000 + 500}`);
    const reached = await c.evaluate(`${follow}.session.following.cursor.beat`);
    await press('Stop recording');
    await wait(`!${within(player, 'Stop recording')}`);
    return reached;
  };

  // ── too short to keep, then one that is kept ──────────────────────────────
  await perform(3);
  await wait(`/under ten seconds/.test(${take}.renderRoot.textContent)`);
  await c.evaluate(`${player}.goTo(0)`);
  const reached = await perform(13);
  // From the press of Stop it says that it is being assessed, and then how it went, without anything being opened.
  const result = `${take}.querySelector('mnx-studio-take-result')`;
  assert.match(await c.evaluate(`${result}?.renderRoot.textContent ?? ''`), /Assessing your take/);
  await shot('assessing');
  await wait(`/0:1\\d.*Saved/s.test(${take}.renderRoot.textContent)`);
  await until(c, `!!${result}?.renderRoot.querySelector('.stars')`, { timeoutMs: 90000, describe: STUDIO_STATE });
  assert.ok(await c.evaluate(`!${panel}`));
  await shot('take-over');
  // It has loaded itself: the button plays it, and the cursor goes where it went. Then it is thrown away, and had back.
  const itself = `/^Take, /.test(${slot}.querySelector('b').textContent) && ${player}.playsTake`;
  await until(c, `${itself} && !!${within(player, 'Play')} && ${player}.scorePosition?.ordinal === 0`, { timeoutMs: 25000, describe: `JSON.stringify([${page}.loaded, ${slot}.textContent, ${player}.playsTake, ${player}.scorePosition?.ordinal, ${page}.takeSources.map(t => t.syncpoints?.slice(0, 4)), ${page}.followSettings.mode, ${player}.playback?.state])` });
  assert.equal(await c.evaluate(`${within(take, 'Play back') }?.textContent ?? null`), null, 'the strip plays the take as well as the button');
  await press('Play');
  await wait(`${player}.playback.state === 'playing' && ${player}.scorePosition?.ordinal >= 2`);
  const along = JSON.parse(await c.evaluate(`JSON.stringify([${player}.playback.mediaTime, ${player}.scorePosition.ordinal])`));
  console.log(`take: bar ${along[1] + 1} at ${along[0].toFixed(1)} s`);
  await shot('take-playing');
  // Its last bar plays too, which a FLAC as it stands does not in Chrome.
  await c.evaluate(`${player}.seek(${player}.recordingBackend.syncMap.positionAt(${player}.recordingBackend.syncMap.bounds.endSeconds - 0.3).value.position.ordinal)`);
  await wait(`${player}.playback.mediaTime > 12 && !${player}.playback.error && ${player}.playback.state === 'playing'`);
  await press('Pause');
  await c.evaluate(`${within(player, 'Back to the start')}.click()`);
  await wait(`${player}.scorePosition?.ordinal === 0 && !${within(player, 'Back to the start')}`);
  const count = n => wait(`fetch('/api/library/pieces/${id}/performances').then(r => r.json()).then(r => r.performances.length === ${n})`);
  await c.evaluate(`${within(take, 'Delete')}.click()`);
  await count(0);
  await wait(`${page}.loaded === 'new' && !!${within(player, 'Record')}`);
  // Play pressed the moment there is a take to play, which is before it has finished loading, still plays it from its beginning.
  await c.evaluate(`void (window.__pressed = new Promise(done => { const look = () => { const play = ${itself} && ${within(player, 'Play')}; if (play) { play.click(); done(true); } else requestAnimationFrame(look); }; look(); }))`);
  await c.evaluate(`${within(take, 'Undo')}.click()`);
  await count(1);
  await wait(`${itself} && ${player}.playback.state === 'playing' && ${player}.scorePosition?.ordinal === 1`);
  await press('Pause');
  await open();
  await wait(`${sheet}?.renderRoot.querySelectorAll('li').length === 1 && !!${follow}`);
  // Judged by the original, which the page listens to first and the library then remembers. The synth is the original's equal.
  const how = `${sheet}.renderRoot.querySelector('mnx-studio-take-result').renderRoot`, labels = `[...${how}.querySelectorAll('.stars svg')].map(s => s.getAttribute('aria-label')).join('; ')`;
  // That can take a while on a busy machine, and the stars must be the same on one.
  await until(c, `${labels} !== ''`, { timeoutMs: 90000, describe: STUDIO_STATE });
  // The one loaded says how it went, and has its level.
  assert.ok(await c.evaluate(`!!${sheet}.renderRoot.querySelector('input[type=range]')`));
  assert.equal(await c.evaluate(labels), 'Flow: 5 out of 5 stars; Notes: 5 out of 5 stars', await c.evaluate(`${how}.querySelector('dl')?.textContent.replace(/\\s+/g, ' ')`));
  assert.match(await c.evaluate(`${how}.querySelector('.headline').textContent.replace(/\\s+/g, ' ')`), /^100% of the bars in time, without stopping\. Longest clean run: \d+ bars/);
  await c.evaluate(`${how}.querySelector('summary').click()`);
  assert.match(await c.evaluate(`${how}.querySelector('dl').textContent`), /In the original, \d+%/);
  const known = await c.evaluate(`fetch('/api/library/recordings/the-original/notes').then(r => r.json()).then(r => JSON.stringify([r.heard.ears, r.heard.notes.length > 60]))`);
  assert.equal(known, '["1",true]');
  await shot('performances');
  await c.evaluate(`${within(sheet, 'Pin')}.click()`);
  await wait(`/Kept until you delete it/.test(${sheet}.renderRoot.textContent) && !!${within(sheet, 'Pinned')}`);

  // ── what Claude reads ─────────────────────────────────────────────────────
  const credentials = `${out}/session.json`;
  await fs.writeFile(credentials, JSON.stringify(session), { mode: 0o600 });
  const { stdout } = await promisify(execFile)(process.execPath, ['tools/performances.mjs', '--latest', '--piece', 'sun did', '--out', out, '--endpoint', origin, '--local-session-file', credentials], { env: { ...process.env, LIBRARY_WRITE_TOKEN: library.writeToken } });
  const name = (await fs.readdir(out)).find(f => f.endsWith('.flac')), log = JSON.parse(await fs.readFile(`${out}/${name.replace('.flac', '.json')}`, 'utf8'));
  assert.match(stdout, /^Sun did glide, played/);
  assert.equal(log.where.piece, id); assert.equal(log.where.rendition, 'played-gp'); assert.equal(log.where.edited, false);
  const notes = log.starts[0].steps.reduce((n, step) => n + (step.length - 1) / 2, 0), size = (await fs.stat(`${out}/${name}`)).size;
  assert.ok(notes > 10, `the log has ${notes} notes`);
  assert.ok(Math.abs(log.shown.at(-1)[1] - reached) < 1, `the log ends at beat ${log.shown.at(-1)[1]}, the page was at ${reached}`);
  // The sound and the log agree: the first note is heard in the file where the log says.
  const { readSamples } = await import('../../src/audio/flac.ts'), { inFile } = await import('../../src/follow/performanceLog.ts'), samples = readSamples(new Uint8Array(await fs.readFile(`${out}/${name}`)));
  const loud = samples.findIndex(v => Math.abs(v) > 600) / 48000, first = inFile(log, log.starts[0].zero + log.starts[0].steps.find(s => s.length > 1)[2]);
  assert.ok(Math.abs(loud - first) < 0.12, `sound starts at ${loud} s of the file, and its first note at ${first} s by the log`);
  console.log(`${(samples.length / 48000).toFixed(1)} s, ${notes} notes, ${size} bytes with a log of ${JSON.stringify(log).length}`);

  // ── the page: Record there, the score locked, and the same take in either view ──
  const viewer = `${piece}.querySelector('mnx-document-viewer')`, session_ = `${page}.follow`, record = within(player, 'Record'), stop = within(player, 'Stop recording'), status = `${page}.follow.status`, strip = `${piece}.querySelector('mnx-follow-panel').renderRoot.textContent.trim()`;
  await load('new');
  const view = word => c.evaluate(`[...${piece}.querySelectorAll('.mode button')].find(b => b.textContent.trim() === '${word}').click()`);
  const lit = `[...${viewer}.renderRoot.querySelectorAll('.playback-ink:not(.playback-maybe)')]`;
  await view('Page');
  await wait(`!${follow} && !!${record} && !!${viewer}.selection.cursor`);
  await c.evaluate(`${within(take, 'Close')}?.click()`);
  // One press of Record, from the bar the cursor is at.
  await c.evaluate(`${page}.editor.handleIntent({ type: 'goToPerformed', ordinal: 0, onset: [0, 1] })`);
  const opened = await c.evaluate(`window.__opened`);
  await c.evaluate(`${record}.click()`);
  await wait(`/Listening. Start/.test(${status}) && ${session_}.bar === 0`);
  await c.evaluate(`void (window.__score = ${page}.editor.document, ${viewer}.focus())`);
  await c.send('Input.dispatchKeyEvent', { type: 'keyDown', key: '7', code: 'Digit7', text: '7', windowsVirtualKeyCode: 55 });
  await c.send('Input.dispatchKeyEvent', { type: 'keyUp', key: '7', code: 'Digit7', windowsVirtualKeyCode: 55 });
  await wait(`/stop recording/.test(${piece}.querySelector('.toast')?.textContent ?? '')`);
  await new Promise(r => setTimeout(r, 600));
  assert.ok(await c.evaluate(`${page}.editor.document === window.__score && !${viewer}.selection.cursor`), 'the score was edited while Record was on');
  await c.evaluate(`window.__play(${JSON.stringify(Buffer.from(pcm.buffer, 0, 8 * 96000).toString('base64'))})`);
  /** The page's lights are the notes under the cursor, wherever that has got to. */
  const together = `(() => { const s = ${session_}, beat = s.following.cursor.beat, state = ${viewer}.playbackState, at = s.performance.written.filter(w => w.ordinal === state.ordinal && state.highlight.some(h => h.noteKey === w.noteKey)).map(w => Number(w.position.num) / Number(w.position.den) * 4);
    return state.ordinal === s.bar && at.length > 0 && Math.min(...at.map(b => Math.abs(b - beat))) < 1.5; })()`;
  await wait(`${session_}.following.cursor.beat > 2 && ${together}`);
  const begun = await c.evaluate(`JSON.stringify(${viewer}.playbackState.highlight)`);
  await wait(`JSON.stringify(${viewer}.playbackState.highlight) !== ${JSON.stringify(begun)} && ${lit}.length > 0 && ${together}`);
  await shot('record-page');
  await c.evaluate(`void (window.__microphone = ${session_}.microphone)`);
  await view('Scroll');
  await wait(`!!${follow}?.session && !!${stop}`);
  const before = await c.evaluate(`${session_}.following.cursor.beat`);
  await wait(`${session_}.following.cursor.beat > ${before} + 1`);
  await shot('record-scroll');
  await view('Page');
  await wait(`!${follow} && ${together}`);
  assert.ok(await c.evaluate(`!!window.__microphone && ${session_}.microphone === window.__microphone && window.__opened === ${opened + 1}`), 'changing the view ended the take');
  // A press on the page is a new start there, as on the bars in the footer.
  await wait(`/waiting for you/.test(${status}) && ${session_}.bar > 0`);
  const note = `[...${viewer}.renderRoot.querySelectorAll('.fret-number[data-source-id]')].find(n => n.getAttribute('data-source-id') === ${session_}.performance.written.find(w => w.ordinal === 0).noteKey)`;
  await c.evaluate(`${note}.scrollIntoView({ block: 'center' })`);
  await new Promise(r => setTimeout(r, 200));
  const target = JSON.parse(await c.evaluate(`JSON.stringify((r => ({ x: r.x + r.width / 2, y: r.y + r.height / 2 }))(${note}.getBoundingClientRect()))`));
  for (const type of ['mousePressed', 'mouseReleased']) await c.send('Input.dispatchMouseEvent', { type, ...target, button: 'left', clickCount: 1 });
  await wait(`${session_}.bar === 0 && ${session_}.following.cursor.waiting`);
  assert.ok(await c.evaluate(`${session_}.microphone === window.__microphone`), 'a press on the page closed the microphone');
  await c.evaluate(`${player}.goTo(2)`);
  await wait(`${viewer}.playbackState.ordinal === 2`);
  await c.evaluate(`${stop}.click()`);
  await wait(`window.__stream.getTracks().every(t => t.readyState === 'ended') && ${page}.editor.session.performedOrdinal === 2 && !!${viewer}.selection.cursor && ${player}.follow === null`);
  // Stopped, it is the take's to be played, if it was long enough to keep. A new one is loaded for the next press.
  await wait(`!${page}.finishing && !${page}.follow.over?.finishing`);
  await load('new');
  //  That one is thrown away by Restart, and can be had back.
  await c.evaluate(`${record}.click()`);
  await wait(`/Listening. Start/.test(${status})`);
  await c.evaluate(`window.__play(${JSON.stringify(Buffer.from(pcm.buffer, 0, 12 * 96000).toString('base64'))})`);
  await wait(`performance.now() - window.__began > 12500`);
  await shot('recording');
  await c.evaluate(`${within(player, 'Restart')}.click()`);
  await wait(`!!${within(take, 'Undo')} && /Count|Listen/.test(${status}) && ${session_}.bar === 2`);
  await shot('restarted');
  await wait(`/Listening. Start/.test(${status})`);
  await c.evaluate(`${stop}.click()`);
  await wait(`${player}.follow === null && !!${viewer}.selection.cursor`);
  await view('Scroll');
  await wait(`!!${follow}?.session?.timeline`);

  // ── the library cannot be reached: it waits here, and goes the next time ──
  await c.send('Network.setBlockedURLs', { urls: ['*/performances/*'] });
  await c.evaluate(`${player}.goTo(0)`);
  await perform(12);
  await wait(`/Kept in this browser/.test(${take}.renderRoot.textContent)`);
  await c.send('Network.setBlockedURLs', { urls: [] });
  c.logs.length = 0;
  await c.send('Page.reload');
  await wait(`!!${follow}?.session?.timeline`);
  await wait(`fetch('/api/library/pieces/${id}/performances').then(r => r.json()).then(r => r.performances.length === 2)`);
  await open();
  await wait(`${sheet}?.renderRoot.querySelectorAll('li').length === 2`);
  // One from the library, which this page did not play: it is fetched, and the cursor has its way too.
  await c.evaluate(`${sheet}.renderRoot.querySelector('li .load').click()`);
  await wait(`!${panel} && ${itself} && ${player}.scorePosition?.ordinal === 0`);
  await open();
  await wait(`/Goes in 30 days/.test(${sheet}?.renderRoot.textContent)`);

  // What it says to practise, its button sets up: the synth, round those bars, at that tempo.
  await until(c, `!!${how}?.querySelector('.next-up button')`, { timeoutMs: 90000, describe: STUDIO_STATE });
  await c.evaluate(`(r => { r.scored = { ...r.scored, assessment: { ...r.scored.assessment, advice: { bars: { from: r.bars[2].from, to: r.bars[3].from }, why: 'slow', bpm: r.bars[0].marked * 0.4, played: 60 } } }; })(${how}.host)`);
  await wait(`/loop bars 3 to 4 at 0\\.40×/.test(${how}.querySelector('.next-up').textContent)`);
  await c.evaluate(`${how}.querySelector('.next-up button').click()`);
  await wait(`!${panel} && ${page}.loaded === 'synth' && ${player}.loop?.first === 2 && ${player}.loop?.last === 3 && Math.abs(${player}.playback.rate - 0.4) < 1e-6 && ${player}.scorePosition?.ordinal === 2`);
  await open();
  await wait(`!!${sheet}?.renderRoot.querySelector('li .load')`);
  await c.evaluate(`${sheet}.renderRoot.querySelector('li .load').click()`);
  await wait(`!${panel} && ${itself}`);
  await open();
  await wait(`${sheet}?.renderRoot.querySelectorAll('li').length === 2`);

  // ── deleted, after asking; and a phone ────────────────────────────────────
  await c.evaluate(`${sheet}.renderRoot.querySelector('li button[aria-label^="Delete take"]').click()`);
  await wait(`/Delete it for good/.test(${sheet}.renderRoot.textContent)`);
  await c.evaluate(`${within(sheet, 'Delete')}.click()`);
  await wait(`${sheet}.renderRoot.querySelectorAll('li').length === 1 && ${page}.loaded === 'new'`);
  await c.evaluate(`${within(panel, 'Close')}.click()`);
  await c.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 780, deviceScaleFactor: 2, mobile: true });
  await c.send('Emulation.setTouchEmulationEnabled', { enabled: true });
  await c.send('Page.reload');
  await wait(`${page}?.playOnly === true && !!${follow}?.session?.timeline`);
  await shot('performances-phone');
  const reachable = `(b => { const r = b.getBoundingClientRect(); return r.width > 0 && r.left >= 0 && r.right <= innerWidth; })(${slot})`;
  assert.ok(await c.evaluate(reachable), 'what is loaded is off the side of a phone');
  assert.equal(await c.evaluate('document.documentElement.scrollWidth > innerWidth'), false, 'the page overflows a phone sideways');
  await open();
  await wait(`${sheet}?.renderRoot.querySelectorAll('li').length === 1`);
  assert.ok(await c.evaluate(`(r => r.left >= 0 && r.right <= innerWidth && r.width >= 380)(${panel}.getBoundingClientRect())`), 'the panel does not fill a phone');
  await shot('performances-phone-list');
  await load('new');
  await wait(`!!${within(player, 'Record')}`);
  await press('Record');
  await wait(`/Counting in/.test(${page}.follow.status)`);
  await shot('recording-phone');
  assert.ok(await c.evaluate(`['Stop recording', 'Restart'].every(l => { const r = ${player}.renderRoot.querySelector('button[aria-label="' + l + '"]').getBoundingClientRect(); return r.width > 24 && r.left >= 0 && r.right <= innerWidth; }) && document.documentElement.scrollWidth <= innerWidth`), 'the take’s buttons do not fit a phone');
  await press('Stop recording');

  console.log('Performances smoke passed: a short try was not kept; a performance was saved, played back, pinned, read by the operator’s tool and deleted; one waited in the browser while the library was away; a take is one press, played back, deleted and had back, or thrown away by Restart; it lit the notes heard on the page, locked the score only while it went on, and was one take in both views.');
  if (c.logs.length) throw new Error('Browser console errors: ' + c.logs.join('\n'));
} finally { ws?.close(); await stopChrome(chrome); for (const dir of [profile, out]) await fs.rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); await library.close(); }
