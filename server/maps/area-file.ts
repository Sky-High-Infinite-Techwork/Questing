import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import { basename, dirname } from "node:path";
import { pipeline } from "node:stream/promises";
import { PMTiles } from "pmtiles";

import { folderFiles, mapSource } from "./map-files.ts";

/** The middle of town. Every map file has a tile with roads here. */
export const afton = { lon: -110.932, lat: 42.725 };

/** Opens a map file on this computer, for the `pmtiles` package to read. */
export function openArea(path: string): PMTiles {
  return new PMTiles(mapSource(folderFiles(dirname(path)), basename(path)));
}

/** The file's length in bytes. */
export async function sizeOf(path: string): Promise<number> {
  return (await stat(path)).size;
}

export async function sha256Of(path: string): Promise<string> {
  const hash = createHash("sha256");
  await pipeline(createReadStream(path), hash);
  return hash.digest("hex");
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
