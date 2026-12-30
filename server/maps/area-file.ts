import type { Source } from "pmtiles";
import { open, stat } from "node:fs/promises";
import { PMTiles } from "pmtiles";

/** Opens a map file on this computer, for the `pmtiles` package to read. */
export function openArea(path: string): PMTiles {
  const source: Source = {
    getKey: () => path,
    async getBytes(offset, length) {
      const file = await open(path);
      try {
        const bytes = new Uint8Array(length);
        const { bytesRead } = await file.read(bytes, 0, length, offset);
        return { data: bytes.buffer.slice(0, bytesRead) };
      } finally {
        await file.close();
      }
    },
  };
  return new PMTiles(source);
}

/** The file's length in bytes. */
export async function sizeOf(path: string): Promise<number> {
  return (await stat(path)).size;
}

/** The tile that holds a place at one zoom level. */
export function tileAt(lon: number, lat: number, zoom: number): { x: number; y: number } {
  const across = 2 ** zoom;
  const radians = (lat * Math.PI) / 180;
  return {
    x: Math.floor(((lon + 180) / 360) * across),
    y: Math.floor(((1 - Math.asinh(Math.tan(radians)) / Math.PI) / 2) * across),
  };
}
