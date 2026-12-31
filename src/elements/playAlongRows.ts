/** The play-along view's settings as rows of the settings card, so the shells' one View button serves both renderers. */
import type { PlayAlongMode, PlayAlongSettings } from './playAlongSettings.ts';
import type { PadRow, PadRowChange } from './SettingsPad.ts';

const MODES: readonly (readonly [PlayAlongMode, string])[] = [['keep-up', 'Keep up'], ['microphone', 'Microphone'], ['loopback', 'Loopback'], ['simulated', 'Simulated']];
const SHOWS = [['colour', 'Finger colours'], ['right', 'Right fingers'], ['tracks', 'Finger tracks'], ['boxes', 'Chord boxes']] as const;
const SHOW_HIDE = [{ value: 'show', word: 'Show' }, { value: 'hide', word: 'Hide' }];

export function playAlongRows(settings: PlayAlongSettings): PadRow[] {
  return [
    { key: 'mode', label: 'Follow', choices: MODES.map(([value, word]) => ({ value, word })), value: settings.mode },
    ...SHOWS.map(([key, label]) => ({ key, label, choices: SHOW_HIDE, value: settings[key] ? 'show' : 'hide', changed: !settings[key] })),
  ];
}
/** The settings with a row's new value in them. */
export function withPlayAlongRow(settings: PlayAlongSettings, { key, value }: PadRowChange): PlayAlongSettings {
  const mode = MODES.find(([m]) => m === value)?.[0], show = SHOWS.find(([k]) => k === key)?.[0];
  return key === 'mode' && mode ? { ...settings, mode } : show ? { ...settings, [show]: value === 'show' } : settings;
}
