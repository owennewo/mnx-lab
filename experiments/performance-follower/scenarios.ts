/** Real recordings as fake microphone input: heard notes, and where the player truly was, cut and rejoined to make stops and replays. */
import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import type { FollowerScore, HeardNote } from '../../src/follow/follower.ts';

export const CACHE = join(homedir(), '.cache/mnx-lab-runs/follower');
export const PIECES = ['jansch', 'little-drummer-boy', 'imagine', 'with-or-without-you', 'blackwaterside', 'wmggw'] as const;
export const LISTENERS = ['jit-mpe', 'muscriptor'] as const;

/** A stretch of the recording as performed: audio from `source`, `at` on the performance's clock; null source is silence. */
interface Cut { at: number; length: number; source: number | null }
export interface Event { kind: 'stop' | 'restart'; /** When playing stopped, and began again. */ from: number; to: number; /** Beats: where it stopped, where it began again. */ left: number; again: number }
export interface Take { heard: HeardNote[]; end: number; events: Event[]; /** Beats at a time, and whether sounding. */ truth(time: number): { beat: number; playing: boolean } | null }
export interface Piece { name: string; score: FollowerScore; marked: number; /** [seconds, beat] at every bar line the recording plays. */ lines: [number, number][]; played: number }

export function loadPiece(name: string): Piece {
  const read = (f: string) => JSON.parse(readFileSync(join(CACHE, name, f), 'utf8'));
  const s = read('score.json');
  let sync: (number | null)[] = s.existingSync;
  if (!sync && existsSync(join(CACHE, name, 'structure.json'))) { const { rows } = read('structure.json'); sync = [...rows.map((r: { start: number }) => r.start), rows[rows.length - 1].end]; }
  const bars: number[] = s.measures.map((m: { position: number }) => m.position * 4), last = s.measures[s.measures.length - 1];
  bars.push((last.position + last.duration) * 4);
  const seen = new Set<string>(), notes = [];
  for (const n of s.sounding) { const key = `${n.position}:${n.midi}`; if (!seen.has(key)) { seen.add(key); notes.push({ beat: n.position * 4, midi: n.midi }); } }
  const lines = bars.map((b, i) => [sync[i], b] as [number | null, number]).filter((x): x is [number, number] => x[0] !== null && x[0] !== undefined);
  const tempi = lines.slice(1).map((l, i) => 60 * (l[1] - lines[i]![1]) / (l[0] - lines[i]![0])).sort((a, b) => a - b);
  return { name, score: { notes, bars }, marked: s.tempo[0].bpm, lines, played: tempi[tempi.length >> 1]! };
}
export const loadHeard = (piece: string, listener: string): HeardNote[] =>
  JSON.parse(readFileSync(join(CACHE, piece, `notes.${listener}.json`), 'utf8')).map((n: { start: number; pitch: number }) => ({ time: n.start, midi: n.pitch }));

export function random(seed: number): () => number {
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
const beatAt = (lines: [number, number][], t: number): number | null => {
  if (t < lines[0]![0] || t >= lines[lines.length - 1]![0]) return null;
  let i = 0; while (lines[i + 1]![0] <= t) i++;
  const [a, b] = [lines[i]!, lines[i + 1]!]; return a[1] + (b[1] - a[1]) * (t - a[0]) / (b[0] - a[0]);
};

function perform(piece: Piece, heard: HeardNote[], cuts: Cut[], events: Event[], seed: number): Take {
  const rand = random(seed), out: HeardNote[] = [], pitches = heard.map(n => n.midi);
  for (const c of cuts) {
    if (c.source !== null) { for (const n of heard) if (n.time >= c.source && n.time < c.source + c.length) out.push({ time: n.time - c.source + c.at, midi: n.midi }); }
    // A silence is not perfectly silent: a stray note every five seconds or so.
    else for (let t = c.at - Math.log(1 - rand()) * 5; t < c.at + c.length; t += -Math.log(1 - rand()) * 5) out.push({ time: t, midi: pitches[Math.floor(rand() * pitches.length)]! });
  }
  const last = cuts[cuts.length - 1]!;
  return { heard: out.sort((a, b) => a.time - b.time), end: last.at + last.length, events, truth: time => {
    const i = cuts.findIndex(c => time >= c.at && time < c.at + c.length); if (i < 0) return null;
    const c = cuts[i]!;
    if (c.source !== null) { const beat = beatAt(piece.lines, time - c.at + c.source); return beat === null ? null : { beat, playing: true }; }
    const e = events.find(x => time >= x.from && time < x.to); return e ? { beat: e.left, playing: false } : null;
  } };
}

export function straight(p: Piece, heard: HeardNote[]): Take {
  const end = p.lines[p.lines.length - 1]![0]; return perform(p, heard, [{ at: 0, length: end, source: 0 }], [], 1);
}
/** Interruptions about every 20 s. `back` null: stop and carry on. Otherwise go back to the start of the bar `back` bars earlier. */
export function interrupted(p: Piece, heard: HeardNote[], back: number | null, pause: number, seed: number, atBar = false): Take {
  const rand = random(seed), end = p.lines[p.lines.length - 1]![0], cuts: Cut[] = [], events: Event[] = [];
  let at = 0, source = 0;
  for (;;) {
    let upto = Math.max(source, p.lines[0]![0]) + 14 + rand() * 12;
    if (atBar) upto = (p.lines.find(l => l[0] >= upto) ?? p.lines[p.lines.length - 1]!)[0] - 0.04;
    if (upto > end - 12) { cuts.push({ at, length: end - source, source }); break; }
    cuts.push({ at, length: upto - source, source }); at += upto - source;
    const left = beatAt(p.lines, upto)!; let next = upto;
    if (back !== null) { let bar = 0; while (bar + 1 < p.lines.length && p.lines[bar + 1]![0] <= upto) bar++; next = p.lines[Math.max(0, bar - back)]![0] - 0.04; }
    if (pause) { cuts.push({ at, length: pause, source: null }); }
    events.push({ kind: back === null ? 'stop' : 'restart', from: at, to: at + pause, left, again: beatAt(p.lines, Math.max(next, p.lines[0]![0]))! });
    at += pause;
    // Move on past the place it stopped, so a restart never loops for ever.
    if (back !== null) { const replay = upto - next + 3; cuts.push({ at, length: replay, source: next }); at += replay; source = next + replay; } else source = next;
  }
  return perform(p, heard, cuts, events, seed + 100);
}
/** A weaker player: some notes left out, some played a semitone or two wrong. */
export function sloppy(heard: HeardNote[], missed: number, wrong: number, seed: number): HeardNote[] {
  const rand = random(seed);
  return heard.filter(() => rand() >= missed).map(n => rand() < wrong ? { time: n.time, midi: n.midi + [-2, -1, 1, 2][Math.floor(rand() * 4)]! } : n);
}
