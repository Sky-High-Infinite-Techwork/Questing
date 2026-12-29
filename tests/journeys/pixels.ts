// Reads the pixels of a phone's screenshot, so a check can leave part of the screen out.
import { inflateSync } from "node:zlib";

/** How many numbers each kind of PNG keeps for one pixel. */
const channels: Readonly<Record<number, number>> = { 0: 1, 2: 3, 4: 2, 6: 4 };

export interface Pixels {
  readonly height: number;
  /** The size and the kind of color. Two pictures with a different one can't be compared. */
  readonly format: Buffer;
  readonly rowBytes: number;
  readonly bytes: Buffer;
}

/** Undoes the PNG's packing. Each row is saved as its difference from its neighbors. */
export function readPng(png: Buffer): Pixels {
  if (png.toString("latin1", 1, 4) !== "PNG") throw new Error("This picture isn't a PNG.");
  const parts: Buffer[] = [];
  for (let at = 8; at < png.length; at += png.readUInt32BE(at) + 12)
    if (png.toString("latin1", at + 4, at + 8) === "IDAT")
      parts.push(png.subarray(at + 8, at + 8 + png.readUInt32BE(at)));
  const format = png.subarray(16, 29);
  const [width, height] = [format.readUInt32BE(0), format.readUInt32BE(4)];
  const [depth, kind, isInterlaced] = [format.readUInt8(8), format.readUInt8(9), format[12] !== 0];
  const pixelBytes = ((channels[kind] ?? 0) * depth) / 8;
  if (pixelBytes < 1 || isInterlaced)
    throw new Error(
      `This kind of PNG can't be read: color ${String(kind)}, ${String(depth)} bits.`,
    );

  const rowBytes = width * pixelBytes;
  const packed = inflateSync(Buffer.concat(parts));
  if (packed.length !== height * (rowBytes + 1)) throw new Error("This PNG isn't complete.");
  const bytes = Buffer.alloc(height * rowBytes);
  for (let row = 0; row < height; row += 1) {
    const from = row * (rowBytes + 1);
    const filter = packed[from] ?? 0;
    const to = row * rowBytes;
    for (let i = 0; i < rowBytes; i += 1) {
      const left = i < pixelBytes ? 0 : (bytes[to + i - pixelBytes] ?? 0);
      const up = row === 0 ? 0 : (bytes[to + i - rowBytes] ?? 0);
      const corner = row === 0 || i < pixelBytes ? 0 : (bytes[to + i - rowBytes - pixelBytes] ?? 0);
      const base = guess(filter, left, up, corner);
      bytes[to + i] = ((packed[from + 1 + i] ?? 0) + base) & 255;
    }
  }
  return { height, format, rowBytes, bytes };
}

/** What a PNG expects a byte to be, from the ones before it. The file holds only the difference. */
function guess(filter: number, left: number, up: number, corner: number): number {
  if (filter === 0) return 0;
  if (filter === 1) return left;
  if (filter === 2) return up;
  if (filter === 3) return (left + up) >> 1;
  if (filter !== 4) throw new Error(`This PNG has an unknown filter: ${String(filter)}.`);
  const [toLeft, toUp] = [Math.abs(up - corner), Math.abs(left - corner)];
  const toCorner = Math.abs(left + up - 2 * corner);
  if (toLeft <= toUp && toLeft <= toCorner) return left;
  return toUp <= toCorner ? up : corner;
}

/** True when any pixel differs under the top `skipped` share of the screen. */
export function differsBelow(skipped: number, first: Pixels, second: Pixels): boolean {
  if (!first.format.equals(second.format)) return true;
  const start = Math.ceil(first.height * skipped) * first.rowBytes;
  return !first.bytes.subarray(start).equals(second.bytes.subarray(start));
}
