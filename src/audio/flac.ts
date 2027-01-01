/**
 * Mono 16-bit FLAC, written as the sound arrives, and read back (docs/play-along.md). Pure.
 *
 * Browsers play FLAC and do not write it. This writes the simple half of the format: each block is the
 * difference from one of its five fixed predictors, Rice coded. Any player opens the file. The reader is for
 * these files only, so that one can be studied outside a browser; it is not a general decoder.
 *
 * A file can carry a note about itself, in a block of its own that players pass over.
 * Format: https://www.rfc-editor.org/rfc/rfc9639
 */
const BLOCK = 4096, PARTITION = 256, MOST = 14;
/** Marks the note as ours. */
const NOTE = 'mnxL';

/** Sound as a file holds it: what is heard from these is exactly what is heard from the file. */
export function toSixteen(samples: Float32Array): Int16Array {
  return Int16Array.from(samples, v => Math.max(-32768, Math.min(32767, Math.round(v * 32768))));
}
export function fromSixteen(samples: Int16Array): Float32Array<ArrayBuffer> { return Float32Array.from(samples, v => v / 32768); }

const table = (bits: 8 | 16, polynomial: number) => Uint16Array.from({ length: 256 }, (_, i) => {
  let v = i << (bits - 8);
  for (let b = 0; b < 8; b++) v = v & (1 << (bits - 1)) ? (v << 1) ^ polynomial : v << 1;
  return v & ((1 << bits) - 1);
});
const CRC8 = table(8, 0x07), CRC16 = table(16, 0x8005);
const crc8 = (bytes: Uint8Array, end: number) => { let c = 0; for (let i = 0; i < end; i++) c = CRC8[c ^ bytes[i]!]!; return c; };
const crc16 = (bytes: Uint8Array, end: number) => { let c = 0; for (let i = 0; i < end; i++) c = ((c << 8) & 0xffff) ^ CRC16[(c >> 8) ^ bytes[i]!]!; return c; };

class Bits {
  readonly bytes = new Uint8Array(BLOCK * 2 + 64);
  private at = 0;
  /** Up to 24 bits. */
  put(value: number, bits: number) {
    for (let left = bits; left > 0;) {
      const free = 8 - (this.at & 7), take = Math.min(free, left);
      this.bytes[this.at >> 3]! |= ((value >>> (left - take)) & ((1 << take) - 1)) << (free - take);
      this.at += take;
      left -= take;
    }
  }
  skip(bits: number) { this.at += bits; }
  /** To the next whole byte; returns how many there are. */
  close() { this.at = (this.at + 7) & ~7; return this.at >> 3; }
}
/** A frame's number, spelled as UTF-8 spells a character. */
function numbered(n: number): number[] {
  if (n < 0x80) return [n];
  const tail: number[] = [];
  let first = 0x3f;
  while (n > first) { tail.unshift(0x80 | (n & 0x3f)); n >>>= 6; first >>= 1; }
  return [(~(first * 2 + 1) & 0xff) | n, ...tail];
}
/** What is left of a block after a predictor: each is the difference of the one before. */
function difference(from: Int32Array): Int32Array<ArrayBuffer> {
  const to = new Int32Array(from.length);
  for (let i = 1; i < from.length; i++) to[i] = from[i]! - from[i - 1]!;
  return to;
}

export class FlacWriter {
  private readonly frames: Uint8Array<ArrayBuffer>[] = [];
  private readonly block = new Int16Array(BLOCK);
  private used = 0;
  samples = 0;
  /** So far, in bytes. */
  size = 0;
  private readonly sampleRate: number;
  constructor(sampleRate: number) { this.sampleRate = sampleRate; }

  push(samples: Int16Array) {
    this.samples += samples.length;
    for (let i = 0; i < samples.length;) {
      const take = Math.min(BLOCK - this.used, samples.length - i);
      this.block.set(samples.subarray(i, i + take), this.used);
      this.used += take;
      i += take;
      if (this.used === BLOCK) this.flush();
    }
  }
  private flush() {
    const n = this.used, out = new Bits();
    this.used = 0;
    // Mono, 16 bits, its length said in full and the rate as at the top of the file.
    for (const byte of [0xff, 0xf8, 0x70, 0x08, ...numbered(this.frames.length), (n - 1) >> 8, (n - 1) & 0xff]) out.put(byte, 8);
    out.put(crc8(out.bytes, out.close()), 8);
    // Partitions need a whole block; the last one, usually shorter, does without.
    const parts = n === BLOCK ? BLOCK / PARTITION : 1, each = n / parts;
    let rest = Int32Array.from(this.block.subarray(0, n)), best = { order: -1, cost: 16 * n, rest, rice: [] as number[] };
    for (let order = 0; order <= 4 && order < each; order++) {
      if (order) rest = difference(rest);
      const rice: number[] = [];
      let cost = 16 * order + 6;
      for (let p = 0; p < parts; p++) {
        const from = p ? p * each : order, to = (p + 1) * each;
        let sum = 0;
        for (let i = from; i < to; i++) { const v = rest[i]!; sum += v < 0 ? -2 * v - 1 : 2 * v; }
        let k = 0;
        while (k < MOST && (to - from) * 2 ** (k + 1) < sum) k++;
        let bits = 4 + (to - from) * (k + 1);
        for (let i = from; i < to; i++) { const v = rest[i]!; bits += (v < 0 ? -2 * v - 1 : 2 * v) >>> k; }
        cost += bits;
        rice.push(k);
      }
      if (cost < best.cost) best = { order, cost, rest, rice };
    }
    if (best.order < 0) { out.put(0b00000010, 8); for (let i = 0; i < n; i++) out.put(this.block[i]! & 0xffff, 16); }
    else {
      out.put((0b001000 | best.order) << 1, 8);
      for (let i = 0; i < best.order; i++) out.put(this.block[i]! & 0xffff, 16);
      out.put(Math.log2(parts), 6);
      best.rice.forEach((k, p) => {
        out.put(k, 4);
        for (let i = p ? p * each : best.order; i < (p + 1) * each; i++) {
          const v = best.rest[i]!, folded = v < 0 ? -2 * v - 1 : 2 * v;
          out.skip(folded >>> k);
          out.put((1 << k) | (folded & ((1 << k) - 1)), k + 1);
        }
      });
    }
    const end = out.close();
    out.put(crc16(out.bytes, end), 16);
    const frame = out.bytes.slice(0, end + 2);
    this.frames.push(frame);
    this.size += frame.length;
  }

  /** The whole file, with a note about itself. */
  finish(note: string): Uint8Array<ArrayBuffer> {
    if (this.used) this.flush();
    const said = new TextEncoder().encode(NOTE + note), head = new Uint8Array(4 + 4 + 34 + 4 + said.length), view = new DataView(head.buffer);
    if (said.length >= 2 ** 24) throw new Error('The note is too long for a FLAC file.');
    head.set([0x66, 0x4c, 0x61, 0x43, 0, 0, 0, 34]);
    view.setUint16(8, BLOCK); view.setUint16(10, BLOCK);
    // 20 bits of rate, 3 of channels less one, 5 of bits less one, 36 of samples. The sizes and the checksum may be left unsaid.
    view.setUint32(18, this.sampleRate * 2 ** 12 + (15 << 4) + Math.floor(this.samples / 2 ** 32));
    view.setUint32(22, this.samples >>> 0);
    view.setUint32(42, 0x82000000 + said.length);
    head.set(said, 46);
    const file = new Uint8Array(head.length + this.size);
    file.set(head);
    let at = head.length;
    for (const frame of this.frames) { file.set(frame, at); at += frame.length; }
    return file;
  }
}

/** From the first 46 bytes of a file this wrote: how many it takes to have its note. */
export const noteSize = (start: Uint8Array) => 46 + (new DataView(start.buffer, start.byteOffset, start.byteLength).getUint32(42) & 0xffffff);
/** The note in a file this wrote, and where its sound starts. */
export function readNote(file: Uint8Array): { note: string; sampleRate: number; samples: number; frames: number } {
  const view = new DataView(file.buffer, file.byteOffset, file.byteLength), text = new TextDecoder();
  if (file.length < 46 || text.decode(file.subarray(0, 4)) !== 'fLaC') throw new Error('Not a FLAC file.');
  const high = view.getUint32(18);
  let note: string | null = null, at = 4;
  for (let last = false; !last;) {
    const head = view.getUint32(at), size = head & 0xffffff;
    last = head >>> 31 === 1;
    if (((head >>> 24) & 0x7f) === 2 && text.decode(file.subarray(at + 4, at + 8)) === NOTE) note = text.decode(file.subarray(at + 8, at + 4 + size));
    at += 4 + size;
  }
  if (note === null) throw new Error('This FLAC file was not written by mnx-lab.');
  return { note, sampleRate: high >>> 12, samples: (high & 15) * 2 ** 32 + view.getUint32(22), frames: at };
}
/** The samples of a file this wrote. */
export function readSamples(file: Uint8Array): Int16Array {
  const { samples, frames } = readNote(file), out = new Int16Array(samples);
  let at = frames * 8, done = 0;
  const bit = () => { if (at >> 3 >= file.length) throw new Error('The sound is cut short.'); const b = (file[at >> 3]! >> (7 - (at & 7))) & 1; at++; return b; };
  const take = (n: number) => { let v = 0; while (n--) v = v * 2 + bit(); return v; };
  const signed = () => (take(16) << 16) >> 16;
  while (done < samples) {
    const start = at / 8;
    if (take(16) !== 0xfff8 || take(16) !== 0x7008) throw new Error('Not a frame this wrote.');
    const first = take(8);
    for (let more = first & 0x80 ? first << 1 : 0; more & 0x80; more <<= 1) take(8);
    const n = take(16) + 1;
    take(8);
    const kind = take(8) >> 1, order = kind & 7, block = new Int32Array(n);
    if (kind === 1) for (let i = 0; i < n; i++) block[i] = signed();
    else {
      for (let i = 0; i < order; i++) block[i] = signed();
      const parts = 2 ** take(6);
      for (let p = 0; p < parts; p++) {
        const k = take(4);
        for (let i = p ? p * n / parts : order; i < (p + 1) * n / parts; i++) {
          let high = 0;
          while (!bit()) high++;
          const v = high * 2 ** k + take(k), a = block[i - 1]!, b = block[i - 2]!, c = block[i - 3]!, d = block[i - 4]!;
          block[i] = (v & 1 ? -(v + 1) / 2 : v / 2) + [0, a, 2 * a - b, 3 * a - 3 * b + c, 4 * a - 6 * b + 4 * c - d][order]!;
        }
      }
    }
    at = (at + 7) & ~7;
    const end = at / 8;
    if (take(16) !== crc16(file.subarray(start, end), end - start)) throw new Error('The sound is damaged.');
    out.set(block, done);
    done += n;
  }
  return out;
}
