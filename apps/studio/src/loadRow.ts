// The row that loads something for the footer's button, the same for a recording, a take and the synth (PlayPanel.ts).
import { css } from 'lit';

/** Red is for recording alone: what is loaded to be heard is marked in ink. */
export const rowStyles = css`
  .load { box-sizing: border-box; flex: 1; width: 100%; min-width: 0; min-height: 44px; display: flex; align-items: center; gap: 12px; padding: 0 18px; border: 0; border-radius: 0; background: transparent; color: var(--ink); font: inherit; font-size: 14px; text-align: left; cursor: pointer; }
  .load:hover { background: var(--frame-press, var(--hover)); }
  .load:focus-visible { outline: 2px solid var(--accent); outline-offset: -2px; }
  .load[aria-pressed='true'] { background: light-dark(oklch(0.91 0.012 75), oklch(0.31 0.01 70)); font-weight: 600; }
  .load .called { flex: 1; min-width: 0; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
  .load small { flex: none; font-size: 12px; font-weight: 400; color: var(--ink-3, var(--ink-dim)); }
  .load .dot { width: 12px; height: 12px; flex: none; box-sizing: border-box; border-radius: 50%; border: 1.5px solid currentColor; }
  .load[aria-pressed='true'] .dot { background: currentColor; }
  .choice { display: flex; align-items: stretch; }
  /* What is loaded has more to it, under its row. */
  .under { display: grid; gap: 10px; padding: 8px 18px 12px 42px; background: light-dark(oklch(0.945 0.01 75), oklch(0.255 0.008 70)); font-size: 13px; }
  .at { display: flex; align-items: center; justify-content: space-between; gap: 12px; color: var(--ink-3, var(--ink-dim)); }
  .at input[type='range'] { flex: none; width: 160px; margin: 0; accent-color: var(--ink); }
`;
