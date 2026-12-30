import type { TestContext } from "node:test";
import type { BuildChoices, Tools } from "./build-area.ts";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import {
  copyFile,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rm,
  symlink,
  truncate,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { gunzipSync, gzipSync } from "node:zlib";
import { PbfReader, PbfWriter } from "pbf";
import { sha256Of, sizeOf } from "./area-file.ts";
import { areas, buildArea, printSizes } from "./build-area.ts";

const tiny = fileURLToPath(new URL("tiny/", import.meta.url));
const tinyMap = join(tiny, "area.pmtiles");
const live = "the live map";

/** A folder with a live map in it, and a pretend `pmtiles` tool that cuts out our own tiny map. */
async function setUp(t: TestContext, change?: (map: Buffer) => Buffer, download = "300 MB") {
  const out = await mkdtemp(join(tmpdir(), "map-area-"));
  t.after(() => rm(out, { recursive: true }));
  await writeFile(join(out, "area.pmtiles"), live);

  const asked: string[][] = [];
  const logged: string[] = [];
  const tools: Tools = {
    async pmtiles(...args) {
      asked.push(args);
      if (args.includes("--dry-run")) return `for an archive size of ${download}`;
      const [command, , to] = args;
      if (command === "extract" && to) {
        await copyFile(tinyMap, to);
        if (change) await writeFile(to, change(await readFile(to)));
      }
      return "";
    },
    hasBuild: () => Promise.resolve(true),
    log: (line) => logged.push(line),
  };
  const build = (choices: Partial<BuildChoices> = {}) =>
    buildArea({ name: "tiny", area: areas.tiny, out, date: "20261229", ...choices }, tools);
  /** The build stops for this reason, and only the live map is in the folder. */
  const stops = async (reason: RegExp, choices?: Partial<BuildChoices>) => {
    await assert.rejects(build(choices), reason);
    assert.deepEqual(await readdir(out), ["area.pmtiles"]);
    assert.equal(await readFile(join(out, "area.pmtiles"), "utf8"), live);
  };
  return { out, asked, logged, tools, build, stops };
}

/** Changes one number in the file's header. */
function patched(write: (map: Buffer) => void): (map: Buffer) => Buffer {
  return (map) => {
    write(map);
    return map;
  };
}

/** Moves the zoom 8 tile one place along in the file's list, so Afton has none there. */
function withoutZoomEight(map: Buffer): Buffer {
  const at = Number(map.readBigUInt64LE(8));
  const length = Number(map.readBigUInt64LE(16));
  const list = new PbfReader(gunzipSync(map.subarray(at, at + length)));
  const numbers: number[] = [];
  while (list.pos < list.length) numbers.push(list.readVarint());
  // How many tiles, then how far each one's number is from the one before. Afton has one tile a zoom down to 8.
  numbers[9] = (numbers[9] ?? 0) + 1;
  numbers[10] = (numbers[10] ?? 0) - 1;
  const changed = new PbfWriter();
  for (const number of numbers) changed.writeVarint(number);
  const packed = gzipSync(changed.finish());
  map.writeBigUInt64LE(BigInt(packed.length), 16);
  packed.copy(map, at);
  return map;
}

/** The real `full` checks, on the small file. */
const full = { name: "full", area: { ...areas.tiny, maxBytes: areas.full.maxBytes } } as const;

test("the tiny map in the repo is the one its note describes, and passes its own checks", async (t) => {
  const { out, build } = await setUp(t);
  await build();
  const note = JSON.parse(await readFile(join(tiny, "area.build.json"), "utf8")) as Record<
    string,
    unknown
  >;
  const map = await readFile(tinyMap);
  assert.equal(note.bytes, map.length);
  assert.equal(note.sha256, createHash("sha256").update(map).digest("hex"));
  assert.deepEqual(await readFile(join(out, "area.pmtiles")), map);
  assert.deepEqual((await readdir(out)).sort(), ["area.build.json", "area.pmtiles"]);
});

test("the tiny map with its fonts and icons is at most 2 MB", async () => {
  let bytes = 0;
  for (const entry of await readdir(tiny, { recursive: true, withFileTypes: true })) {
    if (entry.isFile()) bytes += await sizeOf(join(entry.parentPath, entry.name));
  }
  assert.ok(bytes <= 2_000_000, `${String(bytes)} bytes`);
});

test("it asks for the area's own edges and zoom, from the newest build", async (t) => {
  const { asked, tools, build } = await setUp(t);
  const days: string[] = [];
  tools.hasBuild = (date) => Promise.resolve(days.push(date) === 3);
  await build({ date: undefined });
  assert.equal(asked[0]?.[1], `https://build.protomaps.com/${days[2] ?? ""}.pmtiles`);
  assert.deepEqual(asked[0].slice(3), ["--bbox=-110.96,42.71,-110.9,42.74", "--maxzoom=15"]);
  assert.equal(asked[1]?.[0], "verify");
  assert.deepEqual(days, [...days].sort().reverse());
});

test("no build in the last week stops it", async (t) => {
  const { tools, stops } = await setUp(t);
  tools.hasBuild = () => Promise.resolve(false);
  await stops(/no build from the last week/, { date: undefined });
});

test("a failed pmtiles verify stops it", async (t) => {
  const { tools, stops } = await setUp(t);
  const { pmtiles } = tools;
  tools.pmtiles = (...args) =>
    args[0] === "verify" ? Promise.reject(new Error("not a map")) : pmtiles(...args);
  await stops(/not a map/);
});

test("a wrong edge stops it", async (t) => {
  const { stops } = await setUp(
    t,
    patched((map) => map.writeInt32LE(-110.958 * 1e7, 102)),
  );
  await stops(/edges are -110.958/);
});

test("a missing zoom level stops it, also when the file claims to have it", async (t) => {
  const lower = await setUp(
    t,
    patched((map) => map.writeUInt8(14, 101)),
  );
  await lower.stops(/zoom 0 to 14, not 0 to 15/);

  const higher = await setUp(
    t,
    patched((map) => map.writeUInt8(1, 100)),
  );
  await higher.stops(/zoom 1 to 15, not 0 to 15/);

  const gap = await setUp(t, withoutZoomEight);
  await gap.stops(/no tile at zoom 8/);

  const claims = await setUp(
    t,
    patched((map) => map.writeUInt8(16, 101)),
  );
  await claims.stops(/no tile at zoom 16/, { area: { ...areas.tiny, maxZoom: 16 } });
});

test("a cut-off file stops it", async (t) => {
  const { stops } = await setUp(t, (map) => map.subarray(0, -1));
  await stops(/cut off/);
});

test("tiny over its limit stops it, and its fonts and icons count", async (t) => {
  const { out, stops, build } = await setUp(t);
  const limit = (await sizeOf(tinyMap)) + 10;
  const area = { ...areas.tiny, maxBytes: limit };
  await stops(/Its limit is/, { area: { ...area, maxBytes: limit - 11 } });
  await writeFile(join(out, "font.pbf"), Buffer.alloc(11));
  await assert.rejects(build({ area }), /The folder is/);
  await truncate(join(out, "font.pbf"), 10);
  await build({ area });
});

test("tiny isn't compared with a live file", async (t) => {
  const { logged, build } = await setUp(t);
  await build({ liveBytes: Math.round((await sizeOf(tinyMap)) / 1.21) });
  assert.match(logged.join("\n"), /Not compared with a live file/);
});

test("full must be told about the live file, and passes when there is none", async (t) => {
  const { logged, build, stops } = await setUp(t);
  await stops(/Say how big the live file is/, full);
  await build({ ...full, liveBytes: "none" });
  assert.match(logged.join("\n"), /there is none yet/);
});

test("a live size that can't be a file's stops it before it asks for a map", async (t) => {
  const { asked, stops } = await setUp(t);
  for (const liveBytes of [-1, 0, 0.5, 1000.5, NaN, Infinity, -Infinity, 2 ** 53]) {
    await stops(/in whole bytes/, { ...full, liveBytes });
  }
  assert.deepEqual(asked, []);
});

test("a date that isn't eight digits stops it before it asks for a map", async (t) => {
  const { asked, tools, stops } = await setUp(t);
  for (const date of ["", "2026-12-29", "2026122", "20261229/../x", "newest"]) {
    await stops(/eight digits/, { date });
    await assert.rejects(printSizes(tools, date), /eight digits/);
  }
  assert.deepEqual(asked, []);
});

test("started through a link to its folder, it still runs and reads what was typed", async (t) => {
  const { out } = await setUp(t);
  const link = join(out, "maps");
  await symlink(fileURLToPath(new URL(".", import.meta.url)), link);
  for (const size of ["0x100000", "1e9", " 5", ""]) {
    const run = promisify(execFile)(process.execPath, [
      join(link, "build-area.ts"),
      "full",
      `--out=${join(out, "new")}`,
      `--live-bytes=${size}`,
    ]);
    await assert.rejects(run, /in whole bytes/);
  }
});

test("a note that can't be replaced leaves the old map alone", async (t) => {
  const { out, build } = await setUp(t);
  await mkdir(join(out, "area.build.json"));
  await assert.rejects(build());
  assert.deepEqual((await readdir(out)).sort(), ["area.build.json", "area.pmtiles"]);
  assert.equal(await readFile(join(out, "area.pmtiles"), "utf8"), live);
});

test("a map that can't be replaced leaves the old note alone", async (t) => {
  const { out, build } = await setUp(t);
  const map = join(out, "area.pmtiles");
  await rm(map);
  await mkdir(map);
  await assert.rejects(build());
  assert.deepEqual(await readdir(out), ["area.pmtiles"]);

  await writeFile(join(out, "area.build.json"), "the old note");
  await assert.rejects(build());
  assert.deepEqual((await readdir(out)).sort(), ["area.build.json", "area.pmtiles"]);
  assert.equal(await readFile(join(out, "area.build.json"), "utf8"), "the old note");
});

test("a new map and its note replace the old two", async (t) => {
  const { out, build } = await setUp(t);
  await writeFile(join(out, "area.build.json"), "the old note");
  await build();
  assert.deepEqual((await readdir(out)).sort(), ["area.build.json", "area.pmtiles"]);
  const note = await readFile(join(out, "area.build.json"), "utf8");
  const { bytes, sha256 } = JSON.parse(note) as { bytes: number; sha256: string };
  assert.equal(bytes, await sizeOf(tinyMap));
  assert.equal(sha256, await sha256Of(tinyMap));
  assert.equal(await sizeOf(join(out, "area.pmtiles")), await sizeOf(tinyMap));
});

test("full that changed more than 20% stops, unless a person allows it", async (t) => {
  const bytes = await sizeOf(tinyMap);
  const { build, stops } = await setUp(t);
  await stops(/more than 20%/, { ...full, liveBytes: Math.round(bytes / 1.21) });
  await stops(/more than 20%/, { ...full, liveBytes: Math.round(bytes / 0.79) });
  await build({ ...full, liveBytes: Math.round(bytes / 1.19) });
  await build({ ...full, liveBytes: Math.round(bytes / 1.21), allowSizeChange: true });
});

test("full over 480 MB stops, also when a person allows the size change", async (t) => {
  const { stops } = await setUp(t, undefined, "481 MB");
  const liveBytes = Math.round((await sizeOf(tinyMap)) / 1.1);
  await stops(/default download is 481.00 MB/, { ...full, liveBytes });
  await stops(/default download is 481.00 MB/, { ...full, liveBytes, allowSizeChange: true });

  const larger = await setUp(t, undefined, "1.2 GB");
  await larger.stops(/1200.00 MB/, { ...full, liveBytes });
});

test("the sizes are asked for without downloading, one line for each zoom level", async (t) => {
  const { asked, logged, tools } = await setUp(t, undefined, "950 kB");
  await printSizes(tools, "20261229");
  assert.equal(logged.length, 17);
  assert.equal(logged.at(-1), "zoom 0 to 15: 0.95 MB");
  assert.ok(asked.every((args) => args.includes("--dry-run")));
});

test("the workflow starts only on a pull request, may only read, and names no secret", async () => {
  const file = await readFile(
    new URL("../../.github/workflows/map-area.yml", import.meta.url),
    "utf8",
  );
  const block = (name: string) => new RegExp(`^${name}:\\n((?:  .*\\n)+)`, "m").exec(file)?.[1];
  assert.deepEqual(block("on")?.match(/^ {2}\S.*/gm), ["  pull_request:"]);
  assert.equal(block("permissions"), "  contents: read\n");
  assert.equal(file.match(/permissions:/g)?.length, 1);
  assert.doesNotMatch(file, /secrets|github\.token|GITHUB_TOKEN/);
});
