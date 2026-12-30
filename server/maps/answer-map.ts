// Answers everything the app's map asks for. It is public map data, so nobody has to be signed in.
// A tile's address shows where someone is looking, so it is never logged.
import { createHash } from "node:crypto";
import { EtagMismatch, PMTiles, ResolvedValueCache } from "pmtiles";

import type { MapFiles } from "./map-files.ts";
import type { MapPlace } from "./map-setting.ts";
import { describeSafely } from "../src/actions/describe-safely.ts";
import { mapSource, openMapFiles } from "./map-files.ts";
import { mapStyle } from "./style/map-style.ts";

const minutes = 60;
const day = 24 * 60 * minutes;

export const mapFileName = "area.pmtiles";
const credit = "© OpenStreetMap contributors · Protomaps";

const tilePath = /^(\d{1,2})\/(\d{1,8})\/(\d{1,8})\.mvt$/;
/**
 * Tiles and letters go out unpacked, because Next drops the header that says an answer is packed. The
 * host in front of the server packs this type on the way to the phone.
 */
const protobuf = "application/x-protobuf";
// The only names that are looked up, so no address can lead out of the map's folder.
const fontPath = /^fonts\/[A-Za-z]+(?: [A-Za-z]+)*\/\d{1,5}-\d{1,5}\.pbf$/;
const iconPath = /^sprites\/(?:light|dark)(?:@2x)?\.(json|png)$/;
const stylePath = /^styles\/(light|dark)\.json$/;

interface MapAnswer {
  readonly bytes: Uint8Array<ArrayBuffer>;
  readonly type: string;
  readonly keepFor: number;
}

type Found = MapAnswer | "empty" | undefined;

/** `publicUrl` is where phones reach this server. Without it, the address they asked is used. */
export function createMapAnswers(
  place: MapPlace | undefined,
  publicUrl: string | undefined,
  log: (line: string) => void = console.error,
): (request: Request, path: string) => Promise<Response> {
  if (!place) return () => Promise.resolve(empty(404));

  const files = openMapFiles(place);
  // This cache keeps only what was read whole. The package's own default also keeps a failure, so one
  // moment without storage would break the map until the server restarts.
  const map = new PMTiles(mapSource(files, mapFileName), new ResolvedValueCache());
  return async (request, path) => {
    try {
      const found = await find(files, map, path, publicUrl ?? new URL(request.url).origin);
      if (!found) return empty(404);
      if (found === "empty") return empty(204, { "Cache-Control": keep(day) });
      return give(request, found);
    } catch (error) {
      log(`The map storage didn't answer: ${describeSafely(error)}`);
      return empty(503);
    }
  };
}

async function find(files: MapFiles, map: PMTiles, path: string, server: string): Promise<Found> {
  if (path === "area.json") return describeArea(map, server);

  const tile = tilePath.exec(path);
  if (tile) return findTile(map, Number(tile[1]), Number(tile[2]), Number(tile[3]));

  const look = stylePath.exec(path)?.[1];
  if (look === "light" || look === "dark") return asJson(mapStyle(look, server));

  const type = fontPath.test(path) ? protobuf : iconType(path);
  const bytes = type && (await files.read(path));
  return bytes ? { bytes, type, keepFor: day } : undefined;
}

function iconType(path: string): string | undefined {
  const ending = iconPath.exec(path)?.[1];
  return ending && (ending === "png" ? "image/png" : "application/json");
}

/** The area's edges, its zoom levels and where its tiles are, in the common TileJSON form. */
async function describeArea(map: PMTiles, server: string): Promise<MapAnswer> {
  const { minLon, minLat, maxLon, maxLat, minZoom, maxZoom } = await map.getHeader();
  const area = {
    tilejson: "2.2.0",
    bounds: [minLon, minLat, maxLon, maxLat],
    minzoom: minZoom,
    maxzoom: maxZoom,
    tiles: [new URL("/map/", server).href + "{z}/{x}/{y}.mvt"],
    attribution: credit,
  };
  return asJson(area);
}

function asJson(value: object): MapAnswer {
  const bytes = new TextEncoder().encode(JSON.stringify(value));
  return { bytes, type: "application/json", keepFor: 5 * minutes };
}

async function findTile(map: PMTiles, zoom: number, x: number, y: number): Promise<Found> {
  const { minZoom, maxZoom } = await map.getHeader();
  const across = 2 ** zoom;
  if (zoom < minZoom || zoom > maxZoom || x >= across || y >= across) return undefined;

  // The package reads a changed file's index again once. A request that started before the change can
  // still put the old index back, so it gets one more try.
  const tile = await map.getZxy(zoom, x, y).catch((error: unknown) => {
    if (error instanceof EtagMismatch) return map.getZxy(zoom, x, y);
    throw error;
  });
  if (!tile) return "empty";
  return { bytes: new Uint8Array(tile.data), type: protobuf, keepFor: day };
}

function give(request: Request, { bytes, type, keepFor }: MapAnswer): Response {
  // Weak, because the host may pack an answer on its way.
  const tag = `W/"${createHash("sha256").update(bytes).digest("base64url")}"`;
  const headers = { "Cache-Control": keep(keepFor), ETag: tag };
  const known = request.headers.get("if-none-match")?.split(/, */) ?? [];
  if (known.includes(tag)) return new Response(null, { status: 304, headers });
  return new Response(bytes, { headers: { ...headers, "Content-Type": type } });
}

function keep(seconds: number): string {
  return `public, max-age=${String(seconds)}`;
}

function empty(status: number, headers: Record<string, string> = {}): Response {
  return new Response(null, { status, headers: { "Cache-Control": "no-store", ...headers } });
}
