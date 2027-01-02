import { GpBinaryReader } from './binary.js';
import { readBinaryBend } from './bend.js';

export function readBinaryBeatEffects(
  reader: GpBinaryReader, major: number, label: string, warn: (message: string) => void
): { vibrato: boolean; harmonicType: string | null; brush: 'Up' | 'Down' | null } {
  const first = reader.readUint8(`${label} beat effects 1`);
  const second = major >= 4 ? reader.readUint8(`${label} beat effects 2`) : 0;
  let brush: 'Up' | 'Down' | null = null;
  if (first & 0x20) {
    reader.readUint8(`${label} slap/tap kind`);
    if (major === 3) reader.skip(4, `${label} legacy effect value`);
    warn(`${label}: slap/tap or legacy tremolo-bar effect is not represented.`);
  }
  if (second & 0x04) {
    readBinaryBend(reader, `${label} tremolo bar`, warn);
    warn(`${label}: tremolo bar is not represented.`);
  }
  if (first & 0x40) {
    // A speed for each way, and the one that is not 0 is the stroke. Guitar Pro 5 swapped them.
    const speeds = [reader.readUint8(`${label} brush speed 1`), reader.readUint8(`${label} brush speed 2`)];
    const [up, down] = major >= 5 ? speeds : [speeds[1], speeds[0]];
    brush = up > 0 ? 'Up' : down > 0 ? 'Down' : null;
  }
  if (second & 0x02) {
    reader.readUint8(`${label} pick direction`);
    warn(`${label}: pick stroke is not represented.`);
  }
  if (first & 0x10) warn(`${label}: fade-in is not represented.`);
  if (second & 0x01) warn(`${label}: rasgueado is not represented.`);
  if (first & 0x02) warn(`${label}: wide beat vibrato is not represented.`);
  return {
    brush,
    vibrato: major === 3 && Boolean(first & 0x01),
    harmonicType: major === 3 ? (first & 0x04 ? 'Natural' : first & 0x08 ? 'Artificial' : null) : null
  };
}
