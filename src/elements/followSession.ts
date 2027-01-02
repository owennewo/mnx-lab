/**
 * A reader playing along with a score: who plays, who listens, and where they are (docs/play-along.md).
 *
 * It draws nothing. A host makes one for a page and hands it to whichever views are showing: the few bars that
 * scroll (`<mnx-play-along>`), the page (`followOnPage`), and the words and controls about whoever plays
 * (`<mnx-follow-panel>`). It outlives a switch between them, so a performance is one performance. There are four
 * ways to drive it:
 *
 *   - **Keep up**: the playback tray plays at your tempo and you follow it.
 *   - **Microphone**: you play, and the follower (src/follow/) finds you by ear
 *     (src/elements/microphoneFollower.ts). It is told the score, the bar and the tempo when it starts.
 *     A beat at that tempo leads, and waits for whoever loses it (src/playalong/targetBeat.ts); the follower is not told of it.
 *     Another bar is a new start. This is a take: choosing it starts one, counted in, and when the take stops, by
 *     whatever means, it asks the host for the way of following there was before.
 *   - **Simulated player** (src/playalong/simulation.ts): someone else plays, badly, and the
 *     follower chases them — to judge it, and how doubt, stops and jumps feel.
 *   - **Loopback**: the tray plays through the speakers and the follower chases it through the
 *     microphone — to test the listening, since the page knows
 *     where the sound truly is. The follower is never told.
 *
 * The transport is the host's `<mnx-player>`: there is one place, one tempo, one loop and one mix whichever
 * view is showing. This tells it who is playing (`Player.follow`) and reads where the music is back from it.
 *
 * The cursor is given estimates and nothing else. The arrow keys, the tray's bars, dragging the
 * music and pressing the page all move whoever plays, never the follower. With the microphone, where that is you,
 * it is a new start.
 */
import { compilePerformance } from '../audio/performance.ts';
import { Plucker } from '../audio/native/pluck.ts';
import type { Performance } from '../audio/performanceTypes.ts';
import type { ScorePosition } from '../audio/scorePosition.ts';
import { documentMeter, leadInRegion } from '../audio/practice.ts';
import { Ticker } from '../audio/native/ticker.ts';
import { add, rational } from '../audio/time.ts';
import type { MnxStructure } from '../model/mnx.ts';
import { barAt, barsOnly, tempoScaleAt, type Beat, type Estimate, type FollowScore, type HeardNote, type Start } from '../follow/contract.ts';
import { Ending } from '../follow/ending.ts';
import { FollowerLink } from '../follow/followerLink.ts';
import type { Whereabouts } from '../follow/performanceLog.ts';
import { PlayingTempo, pace, type TempoSpread } from '../follow/playingTempo.ts';
import { Following } from '../playalong/following.ts';
import { playerEstimate } from '../playalong/keepUp.ts';
import { clamp, lastFrom } from '../playalong/layout.ts';
import { Rehearsal, type PlayerAction } from '../playalong/simulation.ts';
import { TargetBeat, type Mood } from '../playalong/targetBeat.ts';
import { makeTimeline, type PlayBar, type Timeline } from '../playalong/timeline.ts';
import { Calibration, TapCalibration } from './calibration.ts';
import { keyIsOurs } from './keyScope.ts';
import type { FollowTray, Player } from './Player.ts';
import { MicrophoneFollower } from './microphoneFollower.ts';
import { DEFAULT_PLAY_ALONG, type PlayAlongSettings } from './playAlongSettings.ts';
import { screenWakeLock } from './screenWakeLock.ts';

/** `performance-played`: what was played in a take, once it stops, and the `keep` it began with. */
export interface PlayedPerformance { readonly id: string; readonly file: Blob; readonly seconds: number; readonly playedAt: string; readonly where: Whereabouts }
/** A take being recorded. */
interface Taking { discard: boolean }
/** The take that has just stopped. */
export interface TakeOver {
  /** The bar it began at, for another. */
  readonly from: number;
  /** Why it stopped, or was not kept, where that wants saying. */
  readonly why: string;
  /** How fast it was on average, in words. */
  readonly pace: string;
  /** Its sound is still on its way from the listener. */
  readonly finishing: boolean;
  readonly performance: PlayedPerformance | null;
  /** What the host made of it (`takeKept`). */
  readonly state: 'saving' | 'saved' | 'waiting' | 'lost';
}
/** What the host gives it. */
export interface FollowInputs {
  document: MnxStructure | null;
  settings: PlayAlongSettings;
  /** What plays the score, and where it is in it: the host's playback tray, which has the same document. */
  player: Player | null;
  /** Keep what is played with the microphone, and write this in its file; null keeps nothing. */
  keep: Whereabouts | null;
  /** Somebody is playing along. False: the tray is as it is without any of this, and the music goes on. */
  active: boolean;
}
/** Something that draws where they are, a frame at a time. */
export interface FollowView {
  frame(dt: number): void;
  /** It has not finished moving, so another frame is worth drawing. */
  readonly moving: boolean;
}

/** What can be a tap while the microphone is calibrated, and the end of one. */
const TAPPED = ['keydown', 'keyup', 'pointerdown'] as const;
const lower = (label: string) => label[0]!.toLowerCase() + label.slice(1);
/** Seconds the last frames of a fade are drawn for after everything has stopped. */
const LINGER = 2;
/** Quieter than this (dB), the microphone is hearing nothing. */
const UNHEARD = -65;
/** Seconds either side of a tick that what is struck may be the tick, as the microphone hears it. */
const TICKED = { before: 0.04, after: 0.12 };
/** Seconds of playing before saying so, or that no notes are recognised. */
const HEARING_TAKES = 3;
/** Seconds without a sound before saying so of somebody at the microphone, who may only be getting ready. */
const SILENCE_TAKES = 5;
/** Seconds before the end of the count that listening begins, for who comes in early; never more than half a beat, so the last tick is over. */
const EARLY = 0.3;
/** Seconds a take thrown away can be had back. */
const UNDO = 10;

/**
 * Events: `change`, when what it says or shows in words has changed; `settings-change` (`PlayAlongSettings`), when
 * calibration or its own controls changed them, or a take has stopped; `performance-played` (`PlayedPerformance`), for
 * the host to keep and say so (`takeKept`); `performance-deleted` (its id); and `record-again` (the bar).
 */
export class FollowSession extends EventTarget implements Readonly<FollowInputs> {
  document: MnxStructure | null = null;
  settings: PlayAlongSettings = { ...DEFAULT_PLAY_ALONG };
  player: Player | null = null;
  keep: Whereabouts | null = null;
  active = false;
  /** Where whoever plays is, for a view to draw. */
  readonly following = new Following();
  /** The tempo aimed for. */
  get bpm() { return this.following.bpm; }
  /** A take: how they are keeping the beat aimed for, and how far behind it they are, in beats; null when there is none. */
  get beat(): { readonly mood: Mood; readonly gap: number; readonly pace: number | null } | null { return this.playing && !this.counting ? this.following.target?.picture ?? null : null; }
  /** How fast they have been playing, since listening began. */
  played: TempoSpread | null = null;
  problem = '';
  playing = false;
  loading = false;
  counting: { beat: number; of: number } | null = null;
  status = '';
  /** The status says more than which bar it is. */
  remark = false;
  /** Simulated: the player has been told to stop, and does things by themselves. */
  halted = false;
  auto = true;
  /** How loud the microphone is, in dB, while it is listening. */
  level: number | null = null;
  /** Listening, and there has been no sound to speak of for a while: the wrong microphone, or a muted one. */
  silent = false;
  /** When it last heard something, on the page's clock. */
  private soundAt = 0;
  /** Why it is not listening, or a caution about it. */
  notice = '';
  /** Measuring how late the synth, or the microphone, is heard. */
  calibration: Calibration | TapCalibration | null = null;
  /** Microphone: taps heard of the calibration's, or null before it is ready for them. */
  private taps: number | null = null;
  /** The bar a hand that is dragging the music would let go in. */
  private aim: { label: string; resume: boolean } | null = null;
  /** What `player.follow` was last set to say. */
  private offered = '';
  /** The loop as last heard of, so that only another one is news. */
  private looped = '';
  /** What was last announced. */
  private said = '';
  /** The take being recorded, and the bar it began at. */
  private taking: Taking | null = null;
  private first = 0;
  /** How they were following before it. */
  private home: PlayAlongSettings['mode'] = 'keep-up';
  /** The take that has just stopped, until there is another or it is put away. */
  over: TakeOver | null = null;
  private overOf: Taking | null = null;
  /** One thrown away, which can still be had back. */
  dropped: PlayedPerformance | null = null;
  private forgetting: ReturnType<typeof setTimeout> | undefined;
  private ticker: Ticker | null = null;
  /** The count before a take: when it began, on the page's clock, the seconds of a beat, and how many. */
  private count: { start: number; beat: number; of: number } | null = null;
  private releasing: ReturnType<typeof setTimeout> | undefined;
  /** Microphone: where the next start is from. */
  private from = 0;
  timeline: Timeline | null = null;
  performance: Performance | null = null;
  private rehearsal: Rehearsal | null = null;
  private follower: FollowerLink | null = null;
  private microphone: MicrophoneFollower | null = null;
  /** Microphone: listens for the piece to be over. Null in a loop, which has no end. */
  private ending: Ending | null = null;
  /** Counts the times listening was started or stopped, so a late start knows it is not wanted. */
  private listening = 0;
  private measured = new PlayingTempo();
  /** Where each note of the score is, made when first wanted. */
  private beats: Map<string, Beat> | null = null;
  /** The microphone and the listener are being got ready. */
  opening = false;
  /** Loopback: seconds the synth has played since listening began, the loudest it has been heard, and how far off the cursor is, in seconds, eased. */
  private hearing = { played: 0, loudest: -Infinity, off: 0 };
  /** The simulated player's own time, which stands still while it is paused. */
  private clock = 0;
  private plucker = new Plucker();
  private wakeLock: ReturnType<typeof screenWakeLock> | null = null;
  private views = new Set<FollowView>();
  private request = 0;
  private last = 0;
  private drawUntil = 0;

  /** Everything the host has for it, whenever any of it may have changed. */
  update(next: FollowInputs) {
    const before = { document: this.document, player: this.player, settings: this.settings, active: this.active, bar: this.active ? this.bar : 0 }, waiting = this.taking !== null && (this.opening || this.counting !== null);
    if (this.active && (!next.active || next.player !== before.player)) this.leave();
    Object.assign(this, next);
    if (!next.active) { if (before.active) { this.said = ''; this.say(); } return; }
    if (!before.active || next.player !== before.player) this.join();
    if (!before.active || next.document !== before.document || next.player !== before.player) this.read();
    // The tray is ahead of the cursor by up to a frame, and it is the one the keys move.
    else if (before.settings.mode !== next.settings.mode) this.build(before.settings.mode === 'keep-up' ? this.player?.scorePosition?.ordinal : before.bar);
    else if (before.settings !== next.settings) this.wake();
    if (next.settings.mode !== 'microphone' || this.taking) return;
    if (!before.active || before.settings.mode !== 'microphone' || waiting) {
      if (!before.active) this.home = 'keep-up';
      else if (before.settings.mode !== 'microphone') this.home = before.settings.mode;
      void this.begin(this.bar);
    } else this.goHome();
  }
  /** Another piece: what was played on the last one is not to be shown here. */
  forget() { this.over = this.overOf = this.dropped = null; this.dispatchEvent(new Event('change')); }
  dispose() { if (this.active) this.leave(); this.active = false; }
  /** Draw where they are in this too, until the function returned is called. */
  show(view: FollowView): () => void {
    this.views.add(view);
    this.wake();
    return () => { this.views.delete(view); };
  }
  /** Tell the views in words, if there is news. */
  private say() {
    const { timeline, bpm, played, problem, playing, loading, counting, status, halted, auto, silent, opening, notice, settings, over, dropped } = this;
    const said = JSON.stringify([!!timeline, timeline?.title, timeline?.bars.length, bpm, played, problem, playing, loading, counting, status, halted, auto, silent, opening, notice, !!this.calibration, !!this.aim, settings, over, dropped?.id, this.beat?.mood, this.beat?.mood === 'off' && this.beat.gap > 0, this.beat?.pace && this.beat.pace > 1]);
    if (said === this.said) return;
    this.said = said;
    this.dispatchEvent(new Event('change'));
  }

  // ── the tray ────────────────────────────────────────────────────────────
  private join() {
    this.wakeLock = screenWakeLock();
    this.plucker = new Plucker();
    document.addEventListener('visibilitychange', this.onVisibility);
    window.addEventListener('keydown', this.onKey);
    for (const type of TAPPED) window.addEventListener(type, this.onTap, { capture: true });
    this.player?.addEventListener('playback-position', this.onPlayer);
    this.player?.addEventListener('performance-changed', this.onScore);
    this.player?.addEventListener('loop-changed', this.onLoop);
    this.looped = this.loopKey;
    this.offered = '';
  }
  private leave() {
    cancelAnimationFrame(this.request);
    this.request = 0;
    document.removeEventListener('visibilitychange', this.onVisibility);
    window.removeEventListener('keydown', this.onKey);
    for (const type of TAPPED) window.removeEventListener(type, this.onTap, { capture: true });
    this.drop();
    this.player?.removeEventListener('playback-position', this.onPlayer);
    this.player?.removeEventListener('performance-changed', this.onScore);
    this.player?.removeEventListener('loop-changed', this.onLoop);
    // Keeping up, the music goes on into whatever the host shows next.
    if (this.settings.mode !== 'keep-up') this.player?.pause();
    if (this.player) this.player.follow = null;
    this.plucker.dispose();
    this.wakeLock?.dispose();
    this.wakeLock = null;
    this.say();
  }
  /** The tray has the score, or an edit of it, a moment after this has. */
  private readonly onScore = () => { if (!this.playing && !this.taking) this.build(); };
  private get loopKey(): string { const loop = this.player?.loop; return loop ? `${loop.first}-${loop.last}` : ''; }
  private readonly onLoop = () => {
    if (this.loopKey === this.looped) return;
    this.looped = this.loopKey;
    // Other bars to listen for are a new start, from the first of them, as a take is.
    if (this.settings.mode === 'microphone' && !this.calibration) this.startFrom(this.heardLoop?.first ?? this.bar);
  };
  private readonly onPlayer = () => {
    if (!this.timeline) return;
    const bpm = this.tempo;
    if (bpm !== this.bpm) {
      this.following.bpm = bpm;
      // The tempo is told to a follower at the start and never after, so a new one is a new start.
      if (this.settings.mode === 'microphone') this.startFrom(this.bar);
      else if (this.settings.mode === 'simulated') { this.pause(); this.build(this.bar); }
    }
    this.follow();
  };
  /** The tempo the tray's rate makes. */
  private get tempo() { return Math.round((this.timeline?.bpm ?? 0) * (this.player?.playback?.rate ?? 1)); }
  /** The tray plays the music, rather than somebody else. */
  private get tray() { return this.settings.mode === 'keep-up' || this.settings.mode === 'loopback'; }
  /** Say to the tray who is playing, when that has changed. */
  private offer() {
    const { player, timeline } = this;
    if (!player) return;
    const busy = this.calibration !== null, { mode } = this.settings, place = this.tray ? null : this.place;
    const said = JSON.stringify([!!timeline, mode, busy, timeline?.bpm, this.playing, this.opening, this.counting, this.settings.tick, place?.ordinal, String(place?.metricOffset.num), String(place?.metricOffset.den)]);
    if (said === this.offered) return;
    this.offered = said;
    const follow: FollowTray | null = timeline && {
      countIn: mode === 'keep-up' ? 'bar' : 'never', bpm: timeline.bpm, busy,
      ...(mode === 'loopback' ? { ready: async () => !!this.microphone || (!this.opening && await this.listen(this.playFrom, this.settings.lag)) } : {}),
      ...(this.tray ? {} : { lead: {
        playing: this.playing, place, synth: mode === 'simulated',
        take: mode === 'microphone' ? { counting: this.counting, tick: this.settings.tick, setTick: (tick: boolean) => this.change({ tick }), restart: () => this.restart() } : null,
        fixed: mode === 'microphone' ? 'Fixed while you record. Stop to change it.' : null,
        loop: mode === 'microphone' ? 'Only these bars are listened for: play them again and the cursor goes back to the first.' : 'They start from the first of these bars.',
        toggle: () => { if (this.playing || mode === 'microphone') this.pause(); else void this.play(); },
        stop: () => { this.pause(); if (mode !== 'microphone') this.build(0); },
        goTo: (bar: number) => { if (mode === 'microphone') this.startFrom(bar); else { this.rehearsal?.goTo(bar); this.follow(); } },
      } }),
    };
    player.follow = follow;
  }
  /** The beat of the bar the cursor is on, as the tray says places. */
  get place(): ScorePosition | null {
    const { timeline, performance, following } = this;
    if (!timeline || !performance) return null;
    const ordinal = this.bar, bar = timeline.bars[ordinal]!, measure = performance.measures[ordinal]!;
    const pulse = timeline.pulses[lastFrom(timeline.pulses, following.cursor.beat + 0.03)];
    const into = Math.max(0, (pulse?.from ?? bar.from) - bar.from);
    return { ordinal, metricOffset: add(measure.from, rational(BigInt(Math.round(into * 5760)), 23040n)) };
  }
  /** Where Play would start: the first bar of a loop, or the bar the tray is in. */
  private get playFrom(): Beat {
    const { player, timeline } = this;
    return timeline?.bars[player?.loop?.first ?? player?.scorePosition?.ordinal ?? 0]?.from ?? 0;
  }

  // ── the score ───────────────────────────────────────────────────────────
  private read() {
    this.problem = this.said = '';
    this.timeline = this.performance = this.beats = null;
    if (this.document) {
      const compiled = compilePerformance(this.document);
      const made = compiled.ok ? makeTimeline(this.document, compiled.performance)
        : { ok: false as const, message: `This score's timing could not be worked out: ${compiled.diagnostics[0]?.message ?? 'unknown reason'}` };
      if (compiled.ok && made.ok) {
        this.performance = compiled.performance;
        this.timeline = made.timeline;
        this.following.bpm = this.tempo;
      } else if (!made.ok) this.problem = made.message;
    }
    this.build(this.player?.scorePosition?.ordinal ?? 0);
  }
  private drop() {
    this.aim = null;
    this.taking = null;
    this.stopListening();
    this.notice = '';
    this.rehearsal = null;
    this.follower?.dispose();
    this.follower = null;
    this.plucker.hush();
    this.playing = this.loading = false;
    this.counting = null;
    this.wakeLock?.want(false);
  }
  /** Make what drives the cursor in this mode, standing at a bar: the one it is in, unless told. */
  private build(bar = this.bar) {
    this.drop();
    const bars = this.timeline?.bars ?? [];
    bar = clamp(bar, 0, Math.max(0, bars.length - 1));
    this.following.place(this.from = bars[bar]?.from ?? 0);
    this.following.truth = null;
    this.following.prompt = 'Start again here';
    this.status = '';
    if (!this.timeline || !this.performance || !this.document) { this.offer(); this.say(); return; }
    this.problem = '';
    if (this.settings.mode !== 'keep-up') this.player?.pause();
    // One place, whoever plays from it.
    if (!this.player?.playback?.wantsPlayback && this.player?.scorePosition && this.player.scorePosition.ordinal !== bar) this.player.seek(bar);
    if (this.settings.mode === 'simulated') this.rehearse(this.from);
    this.follow();
  }
  /** Open the microphone and start following from the bar about to be played. False: it could not, or is no longer wanted. */
  private async listen(from: Beat, lag: number | null, taking: Taking | null = null): Promise<boolean> {
    const turn = ++this.listening, mine = () => this.listening === turn, where = taking ? this.keep : null;
    this.notice = '';
    this.unmeasure();
    this.opening = this.loading = true;
    this.wake();
    try {
      const microphone = await MicrophoneFollower.open({ score: this.listened, from, bpm: this.bpm }, lag ?? 0, {
        estimate: (estimate, heard, plucks) => { if (mine()) { this.receive(estimate, heard, plucks); if (this.ending?.over(estimate, heard.length)) this.end('You reached the end.', 0); this.wake(); } },
        level: db => { if (mine()) { this.level = db; this.hearing.loudest = Math.max(db, this.hearing.loudest); if (db > UNHEARD) this.soundAt = performance.now() / 1000; } },
        stopped: reason => { if (!mine()) return; if (taking) this.end(reason); else { this.stopListening(); this.pause(); this.notice = reason; } },
        kept: kept => { if (taking && where) this.settle(taking, typeof kept === 'string' ? kept : { id: crypto.randomUUID(), file: new Blob([kept.file], { type: 'audio/flac' }), seconds: kept.seconds, playedAt: kept.playedAt, where }); },
      }, where, taking !== null);
      if (!mine()) { microphone.close(); return false; }
      this.microphone = microphone;
      this.expectEnd();
      this.opening = false;
      this.soundAt = performance.now() / 1000;
      if (microphone.cancelsEcho && this.settings.mode === 'loopback') this.notice = 'This browser is taking the speakers’ sound out of the microphone, so the follower may hear little.';
      this.hearing = { played: 0, loudest: -Infinity, off: 0 };
      this.following.place(from);
      return true;
    } catch (error) {
      if (mine()) { this.opening = this.loading = false; this.notice = error instanceof Error ? error.message : String(error); this.wake(); }
      return false;
    }
  }
  async calibrate() {
    this.pause();
    this.stopListening();
    this.notice = '';
    const level = (db: number) => { if (this.calibration === calibration) this.level = db; }, alone = this.settings.mode !== 'loopback';
    this.taps = null;
    const calibration: Calibration | TapCalibration = this.calibration = alone ? new TapCalibration(level, taps => { this.taps = taps; this.wake(); }) : new Calibration(level);
    this.follow();
    try {
      const lag = await calibration.run();
      if (lag === null || this.calibration !== calibration) return;
      this.change({ [alone ? 'micLag' : 'lag']: Math.round(lag * 1000) / 1000 });
      this.notice = `Calibrated. ${alone ? 'The microphone' : 'The synth'} is heard ${Math.abs(lag).toFixed(2)} s ${lag < 0 ? 'early' : 'late'}, which is now allowed for. Do it again after changing ${alone ? 'microphone' : 'speakers or microphone'}.`;
    } catch (error) { if (this.calibration === calibration) this.notice = error instanceof Error ? error.message : String(error); }
    finally { if (this.calibration === calibration) { this.stopListening(); this.follow(); } }
  }
  stopListening() {
    clearTimeout(this.releasing);
    this.ticker?.close();
    this.ticker = this.count = null;
    if (!this.tray) this.counting = null;
    this.calibration?.cancel();
    this.calibration = null;
    this.listening++;
    this.opening = false;
    this.microphone?.close();
    this.microphone = null;
    this.level = null;
    this.silent = false;
  }
  private unmeasure() { this.measured = new PlayingTempo(); this.played = null; }
  /** What a follower says: to the picture, and the notes it heard to the measure of their tempo. */
  private receive(estimate: Estimate, sounds: readonly HeardNote[] = [], plucks?: readonly number[]) {
    // Without headphones the tick is struck too, and it is not them.
    const ticks = plucks?.length && this.settings.tick ? this.following.target?.ticks(Math.min(...plucks) - TICKED.after, Math.max(...plucks) + TICKED.before) ?? [] : [];
    this.following.receive(estimate, sounds, ticks.length ? plucks!.filter(at => !ticks.some(t => at > t - TICKED.before && at < t + TICKED.after)) : plucks);
    const heard = estimate.notes.filter(n => n.at !== undefined);
    if (!heard.length || !this.timeline) return;
    const beats = this.beats ??= new Map(this.timeline.notes.map(n => [n.id, n.beat]));
    for (const { id, at } of heard.sort((a, b) => a.at! - b.at!)) { const beat = beats.get(id); if (beat !== undefined) this.measured.add(beat, at!, tempoScaleAt(this.timeline, beat)); }
    this.played = this.measured.spread;
  }
  private rehearse(from: Beat) {
    this.clock = 0;
    this.unmeasure();
    this.follower?.dispose();
    const start: Start = { score: this.timeline!, from, bpm: this.bpm };
    this.follower = new FollowerLink(start, estimate => this.receive(estimate), message => { this.pause(); this.problem = `The follower stopped: ${message}`; });
    this.rehearsal = new Rehearsal(start, this.follower);
    this.auto = true;
    this.halted = false;
  }

  // ── playing ─────────────────────────────────────────────────────────────
  async play() {
    // A take is begun by being chosen.
    if (this.playing || this.calibration || !this.timeline || this.settings.mode === 'microphone') return;
    if (this.tray) { await this.player?.play(); return; }
    if (this.rehearsal?.over) { this.rehearse(0); this.following.place(0); }
    this.playing = true;
    this.wake();
    // A page that may not make a sound still shows the player.
    if (this.player?.layers?.synth ?? true) await this.plucker.unlock().catch(() => {});
  }
  pause() {
    if (this.tray) this.player?.pause();
    else if (this.settings.mode === 'microphone') { this.end(); return; }
    else { this.playing = false; this.plucker.hush(); }
    this.follow();
  }

  // ── a take ──────────────────────────────────────────────────────────────
  /** Open the microphone, count them in, and listen. From a bar, or a loop's first. */
  private async begin(bar: number) {
    const taking: Taking = this.taking = { discard: false };
    this.over = this.overOf = null;
    if (!this.timeline) { this.end(this.problem || 'There is nothing to play.'); return; }
    this.startFrom(this.heardLoop?.first ?? bar);
    this.first = barAt(this.timeline.bars, this.from + 0.03);
    const open = await this.listen(this.from, this.settings.micLag, taking);
    if (this.taking !== taking) return;
    if (!open) { this.end(this.notice); return; }
    this.playing = true;
    this.loading = false;
    await this.countIn(taking);
  }
  /** One bar at the tempo chosen, or, before a pickup, the part of it the pickup leaves out. What the microphone hears meanwhile is dropped. */
  private async countIn(taking: Taking) {
    const timeline = this.timeline!, visit = leadInRegion(this.performance!, this.first, documentMeter(this.performance!, this.document ?? undefined)).visits!(0)!;
    const beats = (r: { num: bigint; den: bigint }) => 4 * Number(r.num) / Number(r.den), of = Math.round(beats(visit.countIn) / beats(visit.beat));
    const beat = beats(visit.beat) * 60 / (this.bpm * tempoScaleAt(timeline, this.from)), ticker = this.ticker = new Ticker(this.player?.masterVolume ?? 1);
    this.counting = { beat: 1, of };
    this.follow();
    const start = await ticker.start(of, beat, visit.perBar, (from, to) => (this.settings.tick && this.following.target?.ticks(from, to)) || []);
    if (this.taking !== taking) return;
    this.count = { start, beat, of };
    this.following.place(this.from, this.makeTarget());
    const from = start + of * beat - Math.min(EARLY, beat / 2);
    this.soundAt = from;
    this.releasing = setTimeout(() => this.microphone?.go(), 1000 * (from - performance.now() / 1000));
    this.wake();
  }
  /** The beat a take is played to, from where it starts: straight after the count, or, begun again from another bar, once they are playing at the tempo. */
  private makeTarget(): TargetBeat | null {
    if (!this.taking || !this.playing) return null;
    const { count } = this, target = new TargetBeat(this.listened, this.timeline!.pulses, this.from, this.bpm, this.heardLoop !== null);
    if (count) target.begin(count.start + count.of * count.beat);
    return target;
  }
  /** Stop the take, leaving the cursor where it got to, or at a bar. What was played is kept if it is long enough. */
  private end(why = '', bar = this.bar) {
    const { taking } = this;
    if (!taking) return;
    // Nothing was listened to until the count was over.
    const finishing = this.microphone !== null && this.keep !== null && this.counting === null;
    this.taking = null;
    this.stopListening();
    this.playing = this.loading = false;
    this.startFrom(bar);
    this.overOf = taking;
    this.over = why || finishing ? { from: this.first, why, pace: this.played ? pace(this.played.mean, this.bpm) : '', finishing, performance: null, state: 'saving' } : null;
    this.follow();
    this.goHome();
  }
  /** Ask the host for the way of following there was before the take. */
  private goHome() { this.dispatchEvent(new CustomEvent<PlayAlongSettings>('settings-change', { detail: { ...this.settings, mode: this.home } })); }
  /** Throw this take away and begin it again, from where it began. */
  restart() {
    if (!this.taking) return;
    this.taking.discard = true;
    this.stopListening();
    this.playing = false;
    void this.begin(this.first);
  }
  /** What came of a take that has stopped. */
  private settle(taking: Taking, came: PlayedPerformance | 'short' | 'lost') {
    const over = this.overOf === taking ? this.over : null;
    if (typeof came === 'string') {
      if (over?.finishing) this.over = { ...over, finishing: false, why: `${over.why} ${came === 'short' ? 'That was under ten seconds, so it was not kept.' : 'It could not be finished in time, so it was not kept.'}`.trim() };
    } else if (taking.discard) this.throwAway(came);
    else {
      if (over) this.over = { ...over, finishing: false, performance: came };
      this.dispatchEvent(new CustomEvent<PlayedPerformance>('performance-played', { detail: came }));
    }
    this.dispatchEvent(new Event('change'));
  }
  private throwAway(performance: PlayedPerformance) {
    clearTimeout(this.forgetting);
    this.dropped = performance;
    this.forgetting = setTimeout(() => { this.dropped = null; this.dispatchEvent(new Event('change')); }, UNDO * 1000);
  }
  /** The host's word on a take it was given. */
  takeKept(id: string, state: TakeOver['state']) {
    if (this.over?.performance?.id !== id) return;
    this.over = { ...this.over, state };
    this.dispatchEvent(new Event('change'));
  }
  /** Delete the take that has just stopped; it can be had back for a while. */
  deleteTake() {
    const performance = this.over?.performance;
    if (!performance) return;
    this.over = { ...this.over!, performance: null, why: 'Take deleted.', pace: '' };
    this.throwAway({ ...performance, id: crypto.randomUUID() });
    this.dispatchEvent(new CustomEvent<string>('performance-deleted', { detail: performance.id }));
    this.dispatchEvent(new Event('change'));
  }
  /** Keep the take that was thrown away after all. */
  undo() {
    const { dropped } = this;
    if (!dropped) return;
    clearTimeout(this.forgetting);
    this.dropped = null;
    if (this.over && !this.over.performance) this.over = { ...this.over, performance: dropped, state: 'saving', why: '' };
    this.dispatchEvent(new CustomEvent<PlayedPerformance>('performance-played', { detail: dropped }));
    this.dispatchEvent(new Event('change'));
  }
  /** Put away what is said of the last take. */
  putAway() { this.over = this.overOf = null; this.dispatchEvent(new Event('change')); }
  private expectEnd() { this.ending = this.settings.mode === 'microphone' && !this.heardLoop ? new Ending(this.timeline!.end) : null; }
  /** To the bar before or after (← →). */
  step(bars: 1 | -1) {
    if (this.calibration || !this.timeline) return;
    if (this.rehearsal) { this.rehearsal.step(bars); this.follow(); return; }
    this.goTo((this.tray ? this.player?.scorePosition?.ordinal ?? 0 : this.bar) + bars);
  }
  /** Whoever plays goes to a bar, playing or not as before. A follower listening to them is not told; with the microphone it is a new start. */
  goTo(bar: number) {
    if (this.calibration || !this.timeline) return;
    this.player?.goTo(clamp(bar, 0, this.timeline.bars.length - 1));
    this.follow();
  }

  // ── a hand on the music ─────────────────────────────────────────────────
  /** Someone has begun to drag the music. The tray stops while its place is being chosen; someone at the microphone plays on. */
  take() {
    const resume = this.tray && this.playing;
    if (resume) this.player!.pause();
    this.aim = { label: '', resume };
  }
  /** The bar it would be let go in; its label, as the end of a sentence. */
  aimAt(beat: Beat): string {
    const label = lower(this.barUnder(beat).label);
    if (this.aim) this.aim.label = label;
    this.wake();
    return label;
  }
  barUnder(beat: Beat): PlayBar { return this.timeline!.bars[barAt(this.timeline!.bars, beat + 0.03)]!; }
  /** The music is under someone's hand. */
  get aiming() { return this.aim !== null; }
  /** Let go: to the start of a bar, or, null, back to where it was. */
  letGo(bar: number | null) {
    const { aim } = this;
    if (!aim) return;
    this.aim = null;
    if (bar !== null) this.goTo(bar);
    if (aim.resume && !document.hidden) void this.player?.play();
    this.wake();
  }

  /** The bar the cursor is in, by its place in the performance. */
  get bar(): number {
    if (!this.timeline) return 0;
    // Keeping up, the cursor is the tray's place, a frame behind it at most.
    const tray = this.settings.mode === 'keep-up' ? this.player?.scorePosition?.ordinal : undefined;
    return tray === undefined ? barAt(this.timeline.bars, this.barStart) : Math.min(tray, this.timeline.bars.length - 1);
  }
  /** The start of the bar the cursor is in. */
  private get barStart(): Beat {
    const { timeline, following } = this;
    return timeline ? timeline.bars[barAt(timeline.bars, following.cursor.beat + 0.03)]!.from : 0;
  }
  /** The loop, when there is one to listen for. */
  private get heardLoop() {
    const loop = this.settings.mode === 'microphone' ? this.player?.loop : null;
    return loop && loop.last < this.timeline!.bars.length ? loop : null;
  }
  /** What there is to listen for: with the microphone, a loop's bars and no others. */
  private get listened(): FollowScore {
    const loop = this.heardLoop;
    return loop ? barsOnly(this.timeline!, loop.first, loop.last) : this.timeline!;
  }
  /** Microphone: a new start from a bar, or from a loop's first if it is outside it. Listening goes on if it was: the follower begins again there, and waits for the first note. */
  private startFrom(bar: number) {
    if (!this.timeline) return;
    const { bars } = this.timeline, loop = this.heardLoop;
    if (loop && (bar < loop.first || bar > loop.last)) bar = loop.first;
    this.from = bars[clamp(bar, 0, bars.length - 1)]!.from;
    this.following.place(this.from, this.makeTarget());
    // The place is shared: the score, and the synth, are there too.
    if (this.player?.scorePosition?.ordinal !== barAt(bars, this.from + 0.03)) this.player?.seek(barAt(bars, this.from + 0.03));
    this.microphone?.restart({ score: this.listened, from: this.from, bpm: this.bpm });
    this.expectEnd();
    this.wake();
  }
  act(action: PlayerAction) {
    this.rehearsal?.act(action);
    void this.play();
    this.follow();
  }
  /** The simulated player does things by themselves, or, asked again, plays steadily. */
  demo() {
    if (this.auto) { this.act('steady'); return; }
    this.rehearsal?.demo(this.clock);
    void this.play();
  }
  /** Stop, and let the microphone go; or call calibration off. */
  hush() {
    if (!this.calibration) this.pause();
    this.stopListening();
    this.follow();
  }
  change(settings: Partial<PlayAlongSettings>) {
    this.settings = { ...this.settings, ...settings };
    this.dispatchEvent(new CustomEvent<PlayAlongSettings>('settings-change', { detail: this.settings }));
    this.say();
  }

  /** What the controls and the words about it say. */
  private follow() {
    const playback = this.player?.playback;
    if (this.tray && playback) {
      const ended = this.playing && !playback.wantsPlayback && playback.state === 'stopped';
      this.playing = playback.wantsPlayback;
      this.loading = this.opening || playback.loading;
      if (ended && this.microphone) { this.stopListening(); this.following.place(0); }
      const counting = playback.transport?.loop?.counting ?? null;
      if (counting?.beat !== this.counting?.beat || counting?.of !== this.counting?.of) this.counting = counting;
    }
    this.wakeLock?.want(this.playing || this.calibration !== null);
    this.offer();
    this.say();
    this.wake();
  }
  private readonly onVisibility = () => {
    if (!document.hidden) return;
    this.letGo(null);
    if (this.rehearsal && this.playing) this.pause();
    // Out of sight, it would go on listening with nothing to show for it.
    if (this.taking) this.end('Recording stopped, because studio was out of sight.');
    else if (this.settings.mode === 'loopback' || this.calibration) { this.pause(); this.stopListening(); this.follow(); }
  };
  /** While it is calibrated by tapping, any key is a tap and does nothing else; so is a finger on the page. */
  private readonly onTap = (event: Event) => {
    if (!(this.calibration instanceof TapCalibration)) return;
    if (event instanceof KeyboardEvent) {
      if (event.key === 'Tab' || event.ctrlKey || event.metaKey || event.altKey) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      if (event.type === 'keyup' || event.repeat) return;
      if (event.key === 'Escape') { this.stopListening(); this.follow(); return; }
    } else if ((event as PointerEvent).pointerType === 'mouse') return;
    this.calibration.tap(event.timeStamp / 1000);
  };
  private readonly onKey = (event: KeyboardEvent) => {
    if (!this.timeline || !keyIsOurs(event, null) || event.ctrlKey || event.metaKey || event.altKey) return;
    if (this.aim) return;
    const onButton = event.composedPath()[0] instanceof HTMLButtonElement;
    if (event.key === ' ' && !onButton) { if (!event.repeat) this.player?.toggle(); }
    else if (event.key === 'ArrowLeft') this.step(-1);
    else if (event.key === 'ArrowRight') this.step(1);
    else if (event.key === 'Home') this.goTo(0);
    else return;
    event.preventDefault();
  };

  /** Draw while something moves, and not otherwise. */
  private wake() {
    this.drawUntil = performance.now() / 1000 + LINGER;
    if (!this.request && this.active) { this.last = performance.now(); this.request = requestAnimationFrame(this.onFrame); }
  }
  private readonly onFrame = (stamp: number) => {
    this.request = 0;
    const { following, timeline } = this;
    if (!timeline) return;
    const now = stamp / 1000, dt = clamp((stamp - this.last) / 1000, 0, 0.05);
    this.last = stamp;
    let time = now;
    if (this.tray) {
      const { playback } = this.player ?? {}, own = playback && this.performance ? playerEstimate(timeline, this.performance, playback, now) : null;
      // While something listens, the cursor is the listener's: where the synth is goes only to the marker and the words.
      if (!this.microphone && own) following.receive(own);
      following.prompt = this.playing && !this.microphone ? null : 'Start again here';
      following.truth = this.microphone && this.settings.truth && own ? own.places[0]!.beat : null;
      if (this.microphone && this.playing && !this.loading && own) {
        this.hearing.played += dt;
        const off = (following.cursor.beat - own.places[0]!.beat) / own.places[0]!.beatsPerSecond;
        this.hearing.off += (off - this.hearing.off) * (Math.abs(off - this.hearing.off) > 1 ? 1 : Math.min(1, dt / 0.5));
      }
    } else if (this.rehearsal) {
      if (this.playing) this.clock += dt;
      time = this.clock;
      const { player } = this.rehearsal, loud = this.player?.masterVolume ?? 1;
      if (this.playing) this.rehearsal.tick(time, 0.06 + this.plucker.latency, pluck => {
        if (this.player?.layers?.synth ?? true) for (const n of pluck.notes) this.plucker.pluck(n.midi, pluck.time - time, n.seconds, n.loud * loud);
      });
      following.truth = this.settings.truth ? player.at(time) : null;
      following.prompt = 'Start again here';
      if (this.rehearsal.over) this.playing = false;
      if (this.halted !== player.halted) this.halted = player.halted;
      if (this.auto !== this.rehearsal.auto) this.auto = this.rehearsal.auto;
    }
    if (this.count) {
      const at = Math.max(0, Math.floor((now - this.count.start) / this.count.beat)) + 1, { of } = this.count;
      if (at > of) this.count = this.counting = null;
      else if (at !== this.counting?.beat) this.counting = { beat: at, of };
    }
    // A paused simulation stands still, cursor and all.
    if (this.tray || (this.playing && !this.opening)) following.frame(timeline, time, dt);
    if (this.playing && !this.opening) this.microphone?.show(now, following.cursor.beat);
    this.silent = this.microphone !== null && now - this.soundAt > SILENCE_TAKES;
    this.status = this.describe();
    this.remark = !/^(Bar|Counting) /.test(this.status);
    this.offer();
    let moving = following.moving;
    for (const view of this.views) { view.frame(dt); moving ||= view.moving; }
    this.say();
    if (this.playing || this.microphone || moving || now < this.drawUntil) this.request = requestAnimationFrame(this.onFrame);
  };
  private describe(): string {
    const timeline = this.timeline!, { cursor } = this.following;
    if (this.aim?.label) return `Let go to start from ${this.aim.label}`;
    const bar = timeline.bars[barAt(timeline.bars, cursor.beat + 0.03)]!.label;
    if (this.calibration instanceof TapCalibration) return this.taps === null ? 'Getting the microphone ready…'
      : this.taps < TapCalibration.taps ? `Tap any key ${TapCalibration.taps} times, about once a second, so the microphone hears it. ${this.taps} so far.` : 'Working it out…';
    if (this.settings.mode === 'loopback') return this.describeLoopback(bar);
    if (this.settings.mode === 'microphone') return this.describeMicrophone(bar);
    if (this.settings.mode === 'keep-up' && this.player?.sourceId !== 'synth' && !this.player?.scorePosition)
      return this.player?.playsTake ? 'The cursor does not follow this part of your take'
        : this.player?.playback?.mediaPhase === 'unmapped' ? 'This recording is not synced to the score, so the cursor cannot follow it. The synth can play instead.' : 'The recording has music here that is not in the score';
    if (this.settings.mode === 'keep-up') return this.loading ? 'Getting the sound ready…' : this.counting ? `Counting in to ${lower(bar)}` : bar;
    const { player } = this.rehearsal!;
    if (!this.playing) return player.finished ? 'Finished' : player.heading !== null ? `The player will start from ${lower(timeline.bars[player.heading]!.label)}` : this.clock ? 'Paused' : 'Press Play to watch a simulated player';
    return `Player: ${player.doing}. Cursor: ${this.sureness()}.`;
  }
  private sureness(): string {
    const { cursor } = this.following;
    return cursor.waiting ? 'waiting for the first note' : cursor.stoppedFor > 0 ? 'waiting for you' : cursor.doubt > 0.5 ? 'not sure'
      : cursor.ghosts.some(g => g.alpha > 0.2) ? 'two possible places' : cursor.doubt > 0.22 ? 'less sure' : 'following';
  }

  private describeMicrophone(bar: string): string {
    if (this.opening) return 'Getting the microphone ready…';
    if (!this.playing) return bar;
    if (this.counting) return `Counting in to ${lower(bar)}`;
    const leads = this.following.target?.leads;
    return this.following.cursor.waiting ? `Listening. Start from ${lower(bar)}${leads ? '' : ' when you are ready'}.` : `${bar}. ${leads ? this.beat!.mood === 'on' ? 'You are on the beat' : `You are ${this.beat!.gap > 0 ? 'behind' : 'ahead of'} the beat` : `The cursor is ${this.sureness()}`}.`;
  }

  private describeLoopback(bar: string): string {
    if (this.calibration) return this.level === null ? 'Getting ready to calibrate…' : 'Calibrating: a short passage plays for about ten seconds. Keep the room quiet.';
    if (this.loading) return this.microphone ? 'Getting the sound ready…' : 'Getting the microphone ready…';
    if (!this.microphone) return `${bar}. Press Play. Use speakers, not headphones.`;
    if (!this.playing) return `${bar}. Paused, and still listening.`;
    const { played, loudest, off } = this.hearing;
    if (played < HEARING_TAKES && this.following.cursor.waiting) return 'Listening for the first note…';
    if (loudest < UNHEARD) return 'The microphone hears nothing. Turn the speakers up, and do not use headphones.';
    if (this.following.cursor.waiting) return 'The microphone hears something, but no notes yet. Turn the speakers up, or move the microphone closer.';
    const away = Math.abs(off);
    return `${bar}. The follower is ${away < 0.05 ? 'with the synth' : `${away.toFixed(1)} s ${off < 0 ? 'behind' : 'ahead of'} the synth`}.`;
  }

}
