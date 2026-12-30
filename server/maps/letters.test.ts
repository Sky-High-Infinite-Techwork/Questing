import type { PMTiles } from "pmtiles";
import assert from "node:assert/strict";
import { readdir } from "node:fs/promises";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { PbfWriter } from "pbf";

import { openArea } from "./area-file.ts";
import { checkLetters, letterRanges } from "./letters.ts";

const tiny = fileURLToPath(new URL("tiny/", import.meta.url));

/** A map of one tile, with one place in it. */
function mapWith(properties: Record<string, string>, layer = "places"): PMTiles {
  const words = Object.entries(properties).flat();
  const tile = new PbfWriter();
  tile.writeMessage(
    3,
    (_, pbf) => {
      pbf.writeStringField(1, layer);
      pbf.writeMessage(
        2,
        (__, feature) => {
          feature.writePackedVarint(
            2,
            words.map((___, at) => Math.floor(at / 2)),
          );
          feature.writeVarintField(3, 1);
          feature.writePackedVarint(4, [9, 0, 0]);
        },
        null,
      );
      for (const [key, value] of Object.entries(properties)) {
        pbf.writeStringField(3, key);
        pbf.writeMessage(
          4,
          (__, held) => {
            held.writeStringField(1, value);
          },
          null,
        );
      }
      pbf.writeVarintField(15, 2);
    },
    null,
  );
  const data = tile.finish();
  const header = { minLon: -111, minLat: 42, maxLon: -110, maxLat: 43, minZoom: 0, maxZoom: 0 };
  return {
    getHeader: () => Promise.resolve(header),
    getZxy: () => Promise.resolve({ data }),
  } as unknown as PMTiles;
}

test("every name on the tiny map can be written, and its folder has just those letters", async () => {
  await checkLetters(openArea(`${tiny}area.pmtiles`));
  for (const font of ["Regular", "Medium", "Italic"]) {
    const files = await readdir(`${tiny}fonts/Noto Sans ${font}`);
    assert.deepEqual(files.sort(), letterRanges.map((range) => `${range}.pbf`).sort());
  }
});

test("a name we have the letters for passes", async () => {
  await checkLetters(mapWith({ name: "Cañon Peak – “Tłchǫ”" }));
});

test("a name with a letter we don't carry stops the build and says where", async () => {
  await assert.rejects(
    checkLetters(mapWith({ name: "Ḥaltso" })),
    /"Ḥaltso" in tile 0\/0\/0 needs the letters 7680-7935/,
  );
  await assert.rejects(checkLetters(mapWith({ shield_text: "Ж" }, "roads")), /1024-1279/);
});

test("a name the map doesn't show can have any letters", async () => {
  await checkLetters(mapWith({ name: "Афтон", script: "Cyrillic" }));
  await checkLetters(mapWith({ name: "Афтон", "name:en": "Afton" }));
  await checkLetters(mapWith({ name: "Афтон" }, "pois"));
});
