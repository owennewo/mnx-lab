/** The play-along view's settings as rows of the settings card, so the shells' one View button serves both renderers. */
import type { PlayAlongMode, PlayAlongSettings } from './playAlongSettings.ts';
import type { PadRow, PadRowChange } from './SettingsPad.ts';

const MODES: readonly (readonly [PlayAlongMode, string])[] = [['keep-up', 'Keep up'], ['microphone', 'Microphone'], ['loopback', 'Loopback'], ['simulated', 'Simulated']];
const SHOWS = [['colour', 'Finger colours'], ['right', 'Right fingers'], ['tracks', 'Finger tracks'], ['boxes', 'Chord boxes']] as const;
/** The row that is something to do: `FollowSession.calibrate`, not a setting. */
export const CALIBRATE = 'calibrate';
const SHOW_HIDE = [{ value: 'show', word: 'Show' }, { value: 'hide', word: 'Hide' }];

/** Who plays, which both renderers show; and while something listens, how late it hears, to be measured. */
export function followRows(settings: PlayAlongSettings): PadRow[] {
  const listens = settings.mode === 'microphone' || settings.mode === 'loopback', lag = settings.mode === 'microphone' ? settings.micLag : settings.lag;
  return [
    { key: 'mode', label: 'Follow', choices: MODES.map(([value, word]) => ({ value, word })), value: settings.mode },
    ...(listens ? [{ key: CALIBRATE, label: 'Mic delay', choices: [{ value: 'start', word: lag === null ? 'Calibrate' : 'Recalibrate' }], value: 'start', action: true }] : []),
  ];
}
export function playAlongRows(settings: PlayAlongSettings): PadRow[] {
  return [
    ...followRows(settings),
    ...SHOWS.map(([key, label]) => ({ key, label, choices: SHOW_HIDE, value: settings[key] ? 'show' : 'hide', changed: !settings[key] })),
  ];
}
/** The settings with a row's new value in them. */
export function withPlayAlongRow(settings: PlayAlongSettings, { key, value }: PadRowChange): PlayAlongSettings {
  const mode = MODES.find(([m]) => m === value)?.[0], show = SHOWS.find(([k]) => k === key)?.[0];
  return key === 'mode' && mode ? { ...settings, mode } : show ? { ...settings, [show]: value === 'show' } : settings;
}
