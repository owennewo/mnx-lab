/** The play-along view's settings as rows of the settings card, so the shells' one View button serves both renderers. */
import type { PlayAlongMode, PlayAlongSettings } from './playAlongSettings.ts';
import type { PadRow, PadRowChange } from './SettingsPad.ts';

/** The two that are not keeping up are tests of the follower, offered only where `settings.tests` says so. */
const MODES: readonly (readonly [PlayAlongMode, string])[] = [['keep-up', 'Keep up'], ['loopback', 'Loopback'], ['simulated', 'Simulated']];
const SHOWS = [['colour', 'Finger colours'], ['right', 'Right fingers'], ['tracks', 'Finger tracks'], ['boxes', 'Chord boxes']] as const;
/** The row that is something to do: `FollowSession.calibrate`, not a setting. */
export const CALIBRATE = 'calibrate';
const ON_OFF = [{ value: 'off', word: 'Off' }, { value: 'on', word: 'On' }];
const SHOW_HIDE = [{ value: 'show', word: 'Show' }, { value: 'hide', word: 'Hide' }];

/** Said as the score's own row says it; every verse at once is for the page. */
const LYRICS = [{ value: 'current', word: 'Current verse' }, { value: 'hide', word: 'Hide' }];

/** The tick for a take, which both renderers show, and for a test who plays. `delay`: how late the microphone hears, to be measured, where there is something to measure it. Nothing of it while a take is recorded. */
export function followRows(settings: PlayAlongSettings, delay = settings.mode !== 'keep-up'): PadRow[] {
  const lag = settings.mode === 'loopback' ? settings.lag : settings.micLag;
  if (settings.mode === 'microphone') return [];
  return [
    ...(settings.tests ? [{ key: 'mode', label: 'Follow', choices: MODES.map(([value, word]) => ({ value, word })), value: settings.mode }] : []),
    { key: 'tick', label: 'Tick while recording', choices: ON_OFF, value: settings.tick ? 'on' : 'off', changed: settings.tick },
    ...(delay && settings.mode !== 'simulated' ? [{ key: CALIBRATE, label: 'Mic delay', choices: [{ value: 'start', word: lag === null ? 'Calibrate' : 'Recalibrate' }], value: 'start', action: true }] : []),
  ];
}
export function playAlongRows(settings: PlayAlongSettings): PadRow[] {
  return [
    ...followRows(settings, true),
    ...SHOWS.map(([key, label]) => ({ key, label, choices: SHOW_HIDE, value: settings[key] ? 'show' : 'hide', changed: !settings[key] })),
    { key: 'lyrics', label: 'Lyrics', choices: LYRICS, value: settings.lyrics ? 'current' : 'hide', changed: !settings.lyrics },
  ];
}
/** The settings with a row's new value in them. */
export function withPlayAlongRow(settings: PlayAlongSettings, { key, value }: PadRowChange): PlayAlongSettings {
  const mode = MODES.find(([m]) => m === value)?.[0], show = SHOWS.find(([k]) => k === key)?.[0];
  if (key === 'tick') return { ...settings, tick: value === 'on' };
  if (key === 'lyrics') return { ...settings, lyrics: value === 'current' };
  return key === 'mode' && mode ? { ...settings, mode } : show ? { ...settings, [show]: value === 'show' } : settings;
}
