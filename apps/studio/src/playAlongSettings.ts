// How the play-along view was left, on this device: one choice for the piece page and #/play.
import { DEFAULT_PLAY_ALONG, LAG_RANGE, type PlayAlongSettings } from '../../../src/elements/playAlongSettings.ts';
import { read, write } from './scorePreferences.ts';

const SETTINGS_KEY = 'mnx-studio.play-along';
/** `on` offers Loopback and the simulated player in View. Nothing in studio sets it: the browser smokes do, or whoever is debugging the follower. */
const TESTS_KEY = 'mnx-studio.follow-tests';

/** The remembered settings, one by one: a stored value this build does not know is dropped. */
export function readPlayAlongSettings(raw: string | null = read(SETTINGS_KEY), tests = read(TESTS_KEY) === 'on'): PlayAlongSettings {
  const settings = { ...DEFAULT_PLAY_ALONG, tests };
  let stored: Partial<Record<keyof PlayAlongSettings, unknown>> | null = null;
  try { stored = JSON.parse(raw ?? 'null'); } catch { /* not ours: the defaults */ }
  if (!stored || typeof stored !== 'object') return settings;
  if (tests && (stored.mode === 'simulated' || stored.mode === 'loopback')) settings.mode = stored.mode;
  for (const key of ['tick', 'truth', 'colour', 'right', 'tracks', 'boxes', 'lyrics'] as const) if (typeof stored[key] === 'boolean') settings[key] = stored[key];
  for (const key of ['lag', 'micLag'] as const) { const lag = stored[key]; if (typeof lag === 'number' && lag >= LAG_RANGE.least && lag <= LAG_RANGE.most) settings[key] = lag; }
  return settings;
}
/** A take is not a way of following to come back to. */
export const writePlayAlongSettings = (settings: PlayAlongSettings) => { if (settings.mode !== 'microphone') write(SETTINGS_KEY, JSON.stringify(settings)); };
