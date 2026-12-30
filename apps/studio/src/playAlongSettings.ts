// How the play-along view was left, on this device: one choice for the piece page's Follow and #/play.
// It brings the view's element with it, so the piece page loads it only when Follow is first shown.
import { DEFAULT_PLAY_ALONG, LAG_RANGE, type PlayAlongSettings } from '../../../src/elements/PlayAlong.ts';
import { read, write } from './scorePreferences.ts';

const SETTINGS_KEY = 'mnx-studio.play-along';

/** The remembered settings, one by one: a stored value this build does not know is dropped. */
export function readPlayAlongSettings(raw: string | null = read(SETTINGS_KEY)): PlayAlongSettings {
  const settings = { ...DEFAULT_PLAY_ALONG };
  let stored: Partial<Record<keyof PlayAlongSettings, unknown>> | null = null;
  try { stored = JSON.parse(raw ?? 'null'); } catch { /* not ours: the defaults */ }
  if (!stored || typeof stored !== 'object') return settings;
  if (stored.mode === 'simulated' || stored.mode === 'microphone' || stored.mode === 'loopback') settings.mode = stored.mode;
  for (const key of ['sound', 'click', 'truth', 'colour', 'right', 'tracks', 'boxes'] as const) if (typeof stored[key] === 'boolean') settings[key] = stored[key];
  for (const key of ['lag', 'micLag'] as const) { const lag = stored[key]; if (typeof lag === 'number' && lag >= LAG_RANGE.least && lag <= LAG_RANGE.most) settings[key] = lag; }
  return settings;
}
export const writePlayAlongSettings = (settings: PlayAlongSettings) => write(SETTINGS_KEY, JSON.stringify(settings));
