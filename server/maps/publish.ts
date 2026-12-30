// Puts a new map file live, or goes back to the one before it. Nothing here builds a map; see build-area.ts.
//
//   node server/maps/publish.ts publish --from <folder> --to <place> --address https://<server>
//   node server/maps/publish.ts go-back --to <place>
//
// `--from` is what build-area.ts made, with its fonts and icons. `--to` is a folder, or `s3://<bucket>`
// for a bucket. A bucket needs the `aws` tool, with its address and key in that tool's own settings.
import { readdir, readFile } from "node:fs/promises";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

import type { Shelf } from "./shelf.ts";
import { mapFileName } from "./answer-map.ts";
import { afton, openArea, sha256Of, tileAt } from "./area-file.ts";
import { bucketShelf, folderShelf } from "./shelf.ts";

const nextName = "area-next.pmtiles";
const previousName = "area-previous.pmtiles";

type Log = (line: string) => void;

interface Publishing {
  /** The folder with the new map. */
  readonly from: string;
  readonly shelf: Shelf;
  /** Where phones reach the server that reads the shelf. */
  readonly address: string;
  readonly log: Log;
}

/** Every step leaves a whole map live, so a stop at any point is safe, and so is starting again. */
export async function publish({ from, shelf, address, log }: Publishing): Promise<void> {
  const file = join(from, mapFileName);
  const hash = await sha256Of(file);
  const about = JSON.parse(await readFile(join(from, "area.build.json"), "utf8")) as {
    sha256?: string;
  };
  if (about.sha256 !== hash) throw new Error("The map isn't the file its build notes describe.");

  if ((await hashIfThere(shelf, mapFileName)) === hash) {
    // Going on would make this map its own "previous", and lose the real one.
    log("This map is already live.");
  } else {
    for (const name of await lettersAndIcons(from)) await shelf.put(join(from, name), name);
    await shelf.put(file, nextName);
    if ((await shelf.hash(nextName)) !== hash) throw new Error("The map changed on its way up.");

    if (await shelf.has(mapFileName)) await copyWhole(shelf, mapFileName, previousName);
    else log("There is no map live yet, so there is none to go back to.");
    await copyWhole(shelf, nextName, mapFileName);
    log(`Live: ${hash}`);
  }
  await checkTile(file, address);
  log("A tile of the new map came through the real address.");
}

/** Puts the map before this one back. Without one it stops and changes nothing. */
export async function goBack(shelf: Shelf, log: Log): Promise<void> {
  if (!(await shelf.has(previousName))) throw new Error("There is no map to go back to.");
  log(`Live again: ${await copyWhole(shelf, previousName, mapFileName)}`);
}

async function hashIfThere(shelf: Shelf, name: string): Promise<string | undefined> {
  return (await shelf.has(name)) ? shelf.hash(name) : undefined;
}

async function copyWhole(shelf: Shelf, from: string, to: string): Promise<string> {
  await shelf.copy(from, to);
  const hash = await shelf.hash(to);
  if (hash !== (await shelf.hash(from))) throw new Error(`${to} isn't a whole copy of ${from}.`);
  return hash;
}

async function lettersAndIcons(folder: string): Promise<string[]> {
  const names: string[] = [];
  for (const part of ["fonts", "sprites"]) {
    const entries = await readdir(join(folder, part), { recursive: true, withFileTypes: true });
    for (const entry of entries) {
      if (entry.isFile()) names.push(relative(folder, join(entry.parentPath, entry.name)));
    }
  }
  return names;
}

/** Asks the server for the middle of Afton, and compares it with the new file. */
async function checkTile(file: string, address: string): Promise<void> {
  const map = openArea(file);
  const { maxZoom } = await map.getHeader();
  const { x, y } = tileAt(afton.lon, afton.lat, maxZoom);
  const expected = await map.getZxy(maxZoom, x, y);
  const url = new URL(`/map/${[maxZoom, x, y].join("/")}.mvt`, address);
  // A new address each time, so a copy the host kept from the old map can't answer.
  url.searchParams.set("check", String(Date.now()));
  const answer = await fetch(url, { signal: AbortSignal.timeout(30_000) });
  const got = Buffer.from(await answer.arrayBuffer());
  if (answer.status !== 200 || !expected || !got.equals(Buffer.from(expected.data))) {
    throw new Error(
      `The new map is live, but the server doesn't give its tiles (${String(answer.status)}). Look now, or run go-back.`,
    );
  }
}

async function main(): Promise<void> {
  const { positionals, values } = parseArgs({
    allowPositionals: true,
    options: { from: { type: "string" }, to: { type: "string" }, address: { type: "string" } },
  });
  const [command] = positionals;
  const { from, to, address } = values;
  const shelf = to?.startsWith("s3://") ? bucketShelf(to) : to && folderShelf(to);
  if (command === "publish" && shelf && from && address) {
    await publish({ from, shelf, address, log: console.log });
  } else if (command === "go-back" && shelf) {
    await goBack(shelf, console.log);
  } else {
    throw new Error("See the top of server/maps/publish.ts for how to run it.");
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await main();
