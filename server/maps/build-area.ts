// Cuts our map area out of a Protomaps daily build and checks it.
//
//   node server/maps/build-area.ts sizes
//   node server/maps/build-area.ts tiny --out <folder>
//   node server/maps/build-area.ts full --out <folder> --live-bytes <size of the live file, or none>
//
// `--date 20261229` picks a build, else the newest. `--allow-size-change` skips the 20% check, once a person has looked.
import { execFile } from "node:child_process";
import { copyFile, mkdir, readdir, rename, rm, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { parseArgs, promisify } from "node:util";
import { VectorTile } from "@mapbox/vector-tile";
import { PbfReader } from "pbf";
import { afton, openArea, sha256Of, sizeOf, tileAt } from "./area-file.ts";
import { checkLetters } from "./letters.ts";

/** The version of the `pmtiles` command line tool. The workflow installs this one. */
export const toolVersion = "1.31.2";

const builds = "https://build.protomaps.com";
const megabyte = 1_000_000;
/** The deepest level Protomaps has. The default download was 286 MB there on 2026-12-29, under its limit. */
const deepest = 15;

/** The default download: 150 miles around Afton, as the box the phone saves. */
const defaultDownload: Edges = [-113.884, 40.553, -107.98, 44.897];

/** West, south, east, north. */
type Edges = [number, number, number, number];

export interface Area {
  edges: Edges;
  maxZoom: number;
  /** For `full`, the default download's limit. For `tiny`, its whole folder's, with fonts and icons. */
  maxBytes: number;
}

export const areas = {
  full: { edges: [-114.3, 39.3, -106.7, 45.6], maxZoom: deepest, maxBytes: 480 * megabyte },
  tiny: { edges: [-110.96, 42.71, -110.9, 42.74], maxZoom: deepest, maxBytes: 2 * megabyte },
} satisfies Record<string, Area>;

/** What the script needs from outside. Tests hand in their own. */
export interface Tools {
  /** Runs the `pmtiles` tool and gives back all it printed. */
  pmtiles: (...args: string[]) => Promise<string>;
  /** Whether Protomaps has a build with this date. */
  hasBuild: (date: string) => Promise<boolean>;
  log: (line: string) => void;
}

export interface BuildChoices {
  name: keyof typeof areas;
  area: Area;
  /** The folder that gets the finished file. A file already there stays until every check has passed. */
  out: string;
  date?: string | undefined;
  /** For `full`: the live file's size, or "none" when nothing is live yet. */
  liveBytes?: number | "none" | undefined;
  allowSizeChange?: boolean | undefined;
}

/** Builds one area. Any failed check throws and leaves what was in the folder alone. */
export async function buildArea(choices: BuildChoices, tools: Tools): Promise<void> {
  const { name, area, out } = choices;
  checkLiveBytes(choices);
  const date = await chooseBuild(tools, choices.date);
  await mkdir(out, { recursive: true });
  const fresh = join(out, "area.new.pmtiles");
  const freshNote = join(out, "area.build.new.json");
  try {
    const cut = [`--bbox=${area.edges.join(",")}`, `--maxzoom=${String(area.maxZoom)}`];
    tools.log(await tools.pmtiles("extract", `${builds}/${date}.pmtiles`, fresh, ...cut));
    tools.log(await tools.pmtiles("verify", fresh));
    await checkMap(fresh, area);
    await checkLetters(openArea(fresh));
    const bytes = await sizeOf(fresh);
    if (name === "full") {
      await checkDownload(fresh, area, tools);
      checkChange(bytes, choices, tools);
    } else {
      const whole = bytes + (await sizeOfRest(out));
      checkLimit("The folder", whole, area.maxBytes);
      tools.log(`Not compared with a live file: ${name} has only its own limit.`);
    }
    const about = {
      area: name,
      build: date,
      tool: toolVersion,
      bytes,
      sha256: await sha256Of(fresh),
    };
    await writeFile(freshNote, `${JSON.stringify(about, null, 2)}\n`);
    await putInPlace(out, fresh, freshNote);
    tools.log(`Built ${name}: ${JSON.stringify(about)}`);
  } finally {
    await rm(fresh, { force: true });
    await rm(freshNote, { force: true });
  }
}

/**
 * The new map and its note go in together. If either can't, the old two stay. A run killed between the two
 * renames leaves the old map with the new note, so whoever reads them compares the note's SHA-256 first.
 */
async function putInPlace(out: string, fresh: string, freshNote: string): Promise<void> {
  const note = join(out, "area.build.json");
  const oldNote = join(out, "area.build.old.json");
  const hadNote = (await readdir(out)).includes("area.build.json");
  try {
    if (hadNote) await copyFile(note, oldNote);
    await rename(freshNote, note);
    try {
      await rename(fresh, join(out, "area.pmtiles"));
    } catch (error) {
      await (hadNote ? rename(oldNote, note) : rm(note));
      throw error;
    }
  } finally {
    await rm(oldNote, { force: true });
  }
}

/** A size that can't be a file's would let any change through, so it stops the build before it starts. */
function checkLiveBytes({ name, liveBytes }: BuildChoices): void {
  if (liveBytes === "none" || (liveBytes === undefined && name === "tiny")) return;
  if (Number.isSafeInteger(liveBytes) && Number(liveBytes) > 0) return;
  throw new Error("Say how big the live file is, in whole bytes, or that there is none.");
}

/** Prints the default download's size at every zoom level, without downloading the map. */
export async function printSizes(tools: Tools, date?: string): Promise<void> {
  const build = await chooseBuild(tools, date);
  tools.log(`The default download from the ${build} build:`);
  for (let zoom = 0; zoom <= deepest; zoom++) {
    const bytes = await dryRunSize(`${builds}/${build}.pmtiles`, zoom, tools);
    tools.log(`zoom 0 to ${String(zoom)}: ${inMegabytes(bytes)}`);
  }
}

/** The date goes into an address and into the map's note, so it must look like one. */
async function chooseBuild(tools: Tools, date?: string): Promise<string> {
  if (date === undefined) return newestBuild(tools);
  if (!/^\d{8}$/.test(date)) throw new Error("Give the date as eight digits, like 20261229.");
  return date;
}

/** Protomaps keeps about a week of builds, and today's may not be ready. */
async function newestBuild(tools: Tools): Promise<string> {
  for (let daysAgo = 0; daysAgo < 8; daysAgo++) {
    const day = new Date(Date.now() - daysAgo * 24 * 60 * 60 * 1000);
    const date = day.toISOString().slice(0, 10).replaceAll("-", "");
    if (await tools.hasBuild(date)) return date;
  }
  throw new Error("Protomaps has no build from the last week.");
}

/** The edges, the zoom levels, and a road and the town's name in the middle of Afton. */
async function checkMap(path: string, area: Area): Promise<void> {
  const map = openArea(path);
  const header = await map.getHeader();
  const whole = header.tileDataOffset + (header.tileDataLength ?? 0);
  if ((await sizeOf(path)) !== whole) throw new Error("The map file is cut off.");

  const edges = [header.minLon, header.minLat, header.maxLon, header.maxLat];
  // The file format rounds edges.
  if (area.edges.some((edge, side) => Math.abs(edge - (edges[side] ?? NaN)) > 0.001)) {
    throw new Error(`The map's edges are ${edges.join(", ")}, not ${area.edges.join(", ")}.`);
  }
  if (header.minZoom !== 0 || header.maxZoom !== area.maxZoom) {
    throw new Error(
      `The map has zoom ${String(header.minZoom)} to ${String(header.maxZoom)}, not 0 to ${String(area.maxZoom)}.`,
    );
  }

  let deepestTile: VectorTile | undefined;
  for (let zoom = 0; zoom <= area.maxZoom; zoom++) {
    const { x, y } = tileAt(afton.lon, afton.lat, zoom);
    const tile = await map.getZxy(zoom, x, y);
    if (!tile) throw new Error(`Afton has no tile at zoom ${String(zoom)}.`);
    deepestTile = new VectorTile(new PbfReader(tile.data));
  }
  if (!deepestTile?.layers.roads?.length) throw new Error("Afton has no road in its middle tile.");
  if (!namesIn(deepestTile, "places").includes("Afton")) {
    throw new Error("Afton's middle tile doesn't have the town's name.");
  }
}

function namesIn(tile: VectorTile, layerName: string): unknown[] {
  const layer = tile.layers[layerName];
  return Array.from({ length: layer?.length ?? 0 }, (_, at) => layer?.feature(at).properties.name);
}

/** The default download, cut from the new file, stays under its limit. Every time, not only the first. */
async function checkDownload(path: string, area: Area, tools: Tools): Promise<void> {
  const bytes = await dryRunSize(path, area.maxZoom, tools);
  tools.log(`The default download is ${inMegabytes(bytes)}.`);
  checkLimit("The default download", bytes, area.maxBytes);
}

function checkLimit(what: string, bytes: number, limit: number): void {
  if (bytes <= limit) return;
  throw new Error(`${what} is ${inMegabytes(bytes)}. Its limit is ${inMegabytes(limit)}.`);
}

/** A big change from the live file is likely a broken build, so a person looks first. */
function checkChange(bytes: number, choices: BuildChoices, tools: Tools): void {
  const { liveBytes } = choices;
  if (typeof liveBytes !== "number") {
    tools.log("Not compared with a live file: there is none yet.");
    return;
  }
  const change = Math.abs(bytes - liveBytes) / liveBytes;
  if (change <= 0.2) return;
  const says = `The file went from ${inMegabytes(liveBytes)} to ${inMegabytes(bytes)}, more than 20%.`;
  if (!choices.allowSizeChange) throw new Error(says);
  tools.log(`${says} A person allowed it.`);
}

/** The size `pmtiles extract --dry-run` gives for the default download. It prints a rounded number. */
async function dryRunSize(from: string, zoom: number, tools: Tools): Promise<number> {
  const printed = await tools.pmtiles(
    "extract",
    from,
    "unused.pmtiles",
    `--bbox=${defaultDownload.join(",")}`,
    `--maxzoom=${String(zoom)}`,
    "--dry-run",
  );
  const size = /archive size of ([\d.]+) ([kMGT]?)B/.exec(printed);
  if (!size) throw new Error(`The pmtiles tool gave no size: ${printed}`);
  return Number(size[1]) * 1000 ** " kMGT".indexOf(size[2] || " ");
}

/** The fonts, icons and notes beside the map file. */
async function sizeOfRest(folder: string): Promise<number> {
  let bytes = 0;
  for (const entry of await readdir(folder, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile() || entry.name.startsWith("area.")) continue;
    bytes += (await stat(join(entry.parentPath, entry.name))).size;
  }
  return bytes;
}

function inMegabytes(bytes: number): string {
  return `${(bytes / megabyte).toFixed(2)} MB`;
}

const realTools: Tools = {
  async pmtiles(...args) {
    const { stdout, stderr } = await promisify(execFile)("pmtiles", args, { maxBuffer: 2 ** 26 });
    return stdout + stderr;
  },
  async hasBuild(date) {
    return (await fetch(`${builds}/${date}.pmtiles`, { method: "HEAD" })).ok;
  },
  log(line) {
    console.log(line);
  },
};

async function main(): Promise<void> {
  const { positionals, values } = parseArgs({
    allowPositionals: true,
    options: {
      out: { type: "string" },
      date: { type: "string" },
      "live-bytes": { type: "string" },
      "allow-size-change": { type: "boolean" },
    },
  });
  const [name] = positionals;
  if (name === "sizes") {
    await printSizes(realTools, values.date);
    return;
  }
  const live = values["live-bytes"];
  const liveBytes =
    live === undefined || live === "none" ? live : /^\d+$/.test(live) ? Number(live) : NaN;
  if ((name !== "full" && name !== "tiny") || !values.out) {
    throw new Error("See the top of server/maps/build-area.ts for how to run it.");
  }
  await buildArea(
    {
      name,
      area: areas[name],
      out: values.out,
      date: values.date,
      liveBytes,
      allowSizeChange: values["allow-size-change"],
    },
    realTools,
  );
}

if (import.meta.main) await main();
