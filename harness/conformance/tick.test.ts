// The tick a take is counted in with is not heard as a note (docs/play-along.md, Microphone): mnx-lab's synth plays, rendered in
// Node, with the tick over it, and the microphone's ears hear the same notes as without.
import { expect, it } from 'vitest';
import { performanceToStream } from '../../src/audio/contractStream.ts';
import { hostSetup } from '../../src/audio/hostSetup.ts';
import { compilePerformance } from '../../src/audio/performance.ts';
import { tickSamples } from '../../src/audio/tick.ts';
import { hearSound } from '../../src/follow/hearSound.ts';
import { pace } from '../../src/follow/playingTempo.ts';
import { PASSAGES } from '../../src/playalong/passages.ts';
import { render } from '../../synth/web/host/node.js';

const RATE = 48000, SECONDS = 14;
it('a tick as loud as the music adds no note and hides none', async () => {
  const document = await PASSAGES.find(p => p.id === 'ukulele-picking')!.load(), compiled = compilePerformance(document);
  if (!compiled.ok) throw new Error('no performance');
  const routed = hostSetup(compiled.performance, document);
  const { audio: [left, right] } = render({ setup: routed.setup, notes: performanceToStream(compiled.performance, { partOf: routed.partOf, document }).notes.filter(n => n.at < SECONDS - 1), seconds: SECONDS, rate: RATE });
  const music = Float32Array.from(left, (v, i) => v + right[i]!), peak = music.reduce((most, v) => Math.max(most, Math.abs(v)), 0);
  const both = Float32Array.from(music), tick = tickSamples(RATE), top = tick.reduce((most, v) => Math.max(most, Math.abs(v)), 0);
  // At another tempo than the music's, so that they fall everywhere in it.
  for (let at = 0.3; at < SECONDS - 0.5; at += 0.95) tick.forEach((v, i) => { both[Math.round(at * RATE) + i]! += v * peak / top; });
  const alone = await hearSound(music, RATE), together = await hearSound(both, RATE);
  const missing = (these: typeof alone, those: typeof alone) => these.filter(a => !those.some(b => a.midi === b.midi && Math.abs(a.time - b.time) < 0.06));
  expect(alone.length).toBeGreaterThan(25);
  expect(missing(together, alone), 'notes that are only the tick').toEqual([]);
  expect(missing(alone, together), 'notes the tick hid').toEqual([]);
}, 60_000);

it('says a tempo against the one aimed for', () => {
  expect([pace(44, 50), pace(56, 50), pace(51, 50), pace(50, 50)]).toEqual(['12% slow', '12% fast', 'On tempo', 'On tempo']);
});
