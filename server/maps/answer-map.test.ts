import type { TestContext } from "node:test";
import { VectorTile } from "@mapbox/vector-tile";
import assert from "node:assert/strict";
import { copyFile, cp, mkdtemp, readFile, rename, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { PbfReader } from "pbf";

import type { MapPlace } from "./map-setting.ts";
import { createMapAnswers, mapFileName } from "./answer-map.ts";
import { openArea, tileAt } from "./area-file.ts";
import { readMapSetting } from "./map-setting.ts";

const tiny = fileURLToPath(new URL("tiny/", import.meta.url));
const publicUrl = "https://questing.test";
const afton = tileAt(-110.931, 42.725, 15);
const aftonTile = ["15", afton.x, afton.y].join("/") + ".mvt";

function setUp(place: MapPlace = { folder: tiny }) {
  const logged: string[] = [];
  const answer = createMapAnswers(place, publicUrl, (line) => logged.push(line));
  const ask = (path: string, headers: Record<string, string> = {}) =>
    answer(new Request("http://localhost/map", { headers }), path);
  return { ask, logged };
}

async function copyTiny(t: TestContext): Promise<string> {
  const folder = await mkdtemp(join(tmpdir(), "map-"));
  t.after(() => rm(folder, { recursive: true }));
  await cp(tiny, folder, { recursive: true });
  return folder;
}

const bytesOf = async (answer: Response) => Buffer.from(await answer.arrayBuffer());

test("the area says its edges, zoom levels, tile address and credit", async () => {
  const answer = await setUp().ask("area.json");
  assert.equal(answer.headers.get("cache-control"), "public, max-age=300");
  assert.deepEqual(await answer.json(), {
    tilejson: "2.2.0",
    bounds: [-110.96, 42.71, -110.9, 42.74],
    minzoom: 0,
    maxzoom: 15,
    tiles: ["https://questing.test/map/{z}/{x}/{y}.mvt"],
    attribution: "© OpenStreetMap contributors · Protomaps",
  });
});

test("a tile in Afton has a road", async () => {
  const answer = await setUp().ask(aftonTile);
  assert.equal(answer.headers.get("content-type"), "application/x-protobuf");
  assert.equal(answer.headers.get("cache-control"), "public, max-age=86400");
  assert.equal(answer.headers.get("set-cookie"), null);
  const { roads } = new VectorTile(new PbfReader(await bytesOf(answer))).layers;
  assert.ok((roads?.length ?? 0) > 0);
});

test("something the phone already has isn't sent again", async () => {
  const { ask } = setUp();
  for (const path of ["area.json", aftonTile, "sprites/light.png"]) {
    const tag = (await ask(path)).headers.get("etag") ?? "";
    const again = await ask(path, { "If-None-Match": `"another", ${tag}` });
    assert.equal(again.status, 304, path);
    assert.equal(again.headers.get("etag"), tag);
    assert.equal((await ask(path, { "If-None-Match": '"another"' })).status, 200);
  }
});

test("a tile with nothing in it is empty, not missing", async () => {
  const answer = await setUp().ask("15/0/0.mvt");
  assert.equal(answer.status, 204);
  assert.equal(answer.headers.get("cache-control"), "public, max-age=86400");
});

test("unknown names, bad numbers and ways out of the folder are not found", async () => {
  const { ask, logged } = setUp();
  const paths = [
    "",
    "16/0/0.mvt",
    "99/0/0.mvt",
    "1/2/0.mvt",
    "1/0/2.mvt",
    "1/-1/0.mvt",
    "1/0.5/0.mvt",
    "1/a/0.mvt",
    "1/0/0.png",
    "1/0/0",
    "area.pmtiles",
    "area.build.json",
    "README.md",
    "../area-file.ts",
    "fonts/../area.build.json",
    "fonts/../../0-255.pbf",
    "fonts/Noto Sans Regular/../0-255.pbf",
    "fonts/Noto Sans Regular/9999-9999.pbf",
    "fonts/No Such Font/0-255.pbf",
    "fonts/OFL.txt",
    "sprites/../sprites/light.json",
    "sprites/sage.json",
    "sprites/LICENSE.md",
    "styles/sage.json",
    "styles/light",
  ];
  for (const path of paths) assert.equal((await ask(path)).status, 404, path);
  assert.deepEqual(logged, []);
});

test("letters and icons come as they are in the folder", async () => {
  const { ask } = setUp();
  const types = {
    "fonts/Noto Sans Regular/0-255.pbf": "application/x-protobuf",
    "fonts/Noto Sans Italic/8192-8447.pbf": "application/x-protobuf",
    "sprites/light.json": "application/json",
    "sprites/dark@2x.png": "image/png",
  };
  for (const [path, type] of Object.entries(types)) {
    const answer = await ask(path);
    assert.equal(answer.headers.get("content-type"), type);
    assert.equal(answer.headers.get("cache-control"), "public, max-age=86400");
    assert.deepEqual(await bytesOf(answer), await readFile(join(tiny, path)));
  }
});

test("without the setting there is no map", async () => {
  assert.equal(readMapSetting(undefined), undefined);
  assert.equal(readMapSetting(""), undefined);
  assert.throws(() => readMapSetting("http://maps.test"), /a folder or an https address/);
  const answer = await createMapAnswers(undefined, publicUrl)(new Request(publicUrl), "area.json");
  assert.equal(answer.status, 404);
});

test("changing the map while people look gives only whole tiles", async (t) => {
  const folder = await copyTiny(t);
  const live = join(folder, mapFileName);
  const next = join(folder, "next");
  const tile = await openArea(live).getZxy(15, afton.x, afton.y);
  const oldTile = Buffer.from(tile?.data ?? new ArrayBuffer());
  // The other map keeps its tiles in another place, so an old index reads the wrong bytes from it.
  await writeFile(next, moveTiles(await readFile(live)));

  const { ask, logged } = setUp({ folder });
  const answers = Array.from({ length: 100 }, async (_, index) => {
    if (index === 50) {
      await ask(aftonTile);
      await rename(next, live);
    }
    const answer = await ask(aftonTile);
    assert.equal(answer.status, 200);
    assert.deepEqual(await bytesOf(answer), oldTile);
  });
  await Promise.all(answers);
  assert.equal((await ask(aftonTile)).status, 200);
  assert.deepEqual(logged, []);
});

test("storage that comes back is used again, and no tile is named in the log", async (t) => {
  const folder = await copyTiny(t);
  const live = join(folder, mapFileName);
  const away = join(folder, "away");
  const { ask, logged } = setUp({ folder });

  await rename(live, away);
  for (const path of ["area.json", aftonTile]) {
    const answer = await ask(path);
    assert.equal(answer.status, 503);
    assert.equal(answer.headers.get("cache-control"), "no-store");
  }
  assert.equal(logged.length, 2);
  for (const line of logged) assert.doesNotMatch(line, new RegExp([afton.x, afton.y].join("|")));

  await copyFile(away, live);
  assert.equal((await ask(aftonTile)).status, 200);
});

test("a storage bucket gives the same map", async (t) => {
  const bucket = "https://bucket.test/maps/";
  let version = '"1"';
  const asked: string[] = [];
  let answerWith: (() => Promise<Response>) | undefined;
  t.mock.method(globalThis, "fetch", async (address: string, { headers }: RequestInit) => {
    asked.push(address);
    if (answerWith) return answerWith();
    const file = await readFile(join(tiny, decodeURIComponent(address.slice(bucket.length)))).catch(
      () => undefined,
    );
    if (!file) return new Response("no such file", { status: 404 });
    const range = /^bytes=(\d+)-(\d+)$/.exec(new Headers(headers).get("range") ?? "");
    if (!range) return new Response(file);
    const part = file.subarray(Number(range[1]), Number(range[2]) + 1);
    return new Response(part, { status: 206, headers: { ETag: version } });
  });

  const { ask, logged } = setUp(readMapSetting(bucket));
  const fromFolder = await bytesOf(await setUp().ask(aftonTile));
  assert.deepEqual(await bytesOf(await ask(aftonTile)), fromFolder);
  version = '"2"';
  assert.deepEqual(await bytesOf(await ask(aftonTile)), fromFolder);

  const font = "fonts/Noto Sans Regular/0-255.pbf";
  assert.deepEqual(await bytesOf(await ask(font)), await readFile(join(tiny, font)));
  assert.equal(asked.at(-1), "https://bucket.test/maps/fonts/Noto%20Sans%20Regular/0-255.pbf");
  assert.equal((await ask("fonts/No Such Font/0-255.pbf")).status, 404);
  assert.deepEqual(logged, []);

  const failures = {
    "it is out of order": () => Promise.resolve(new Response("", { status: 500 })),
    "it can't be reached": () => Promise.reject(new TypeError("fetch failed")),
    "it sends the whole map": () => Promise.resolve(new Response("", { headers: { ETag: "1" } })),
    "it has no version": () => Promise.resolve(new Response("", { status: 206 })),
  };
  for (const [name, failure] of Object.entries(failures)) {
    answerWith = failure;
    assert.equal((await ask(aftonTile)).status, 503, name);
  }
  answerWith = failures["it is out of order"];
  assert.equal((await ask(font)).status, 503);
  answerWith = undefined;
  assert.equal((await ask(aftonTile)).status, 200);
});

/** The same map with 1,000 empty bytes before its tiles. */
function moveTiles(map: Buffer): Buffer {
  const tilesStart = 56;
  const start = Number(map.readBigUInt64LE(tilesStart));
  const moved = Buffer.concat([map.subarray(0, start), Buffer.alloc(1000), map.subarray(start)]);
  moved.writeBigUInt64LE(BigInt(start + 1000), tilesStart);
  return moved;
}
