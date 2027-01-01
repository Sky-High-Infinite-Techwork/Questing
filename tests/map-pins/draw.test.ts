import assert from "node:assert/strict";
import { readdirSync } from "node:fs";
import { test } from "node:test";
import sharp, { type Sharp } from "sharp";

import { drawings, folder } from "./draw.ts";

const pixels = (picture: Sharp) => picture.ensureAlpha().raw().toBuffer();

test("every pin picture is the one the theme's colors and the design's shape give", async () => {
  const made = drawings();
  assert.deepEqual(readdirSync(folder).sort(), [...made.keys()].sort());
  for (const [name, drawing] of made) {
    const [now, kept] = await Promise.all([pixels(drawing), pixels(sharp(folder + name))]);
    assert.equal(now.length, kept.length, `${name} has another size.`);
    // Another computer may round a color by one or two.
    const isSame = now.every((value, at) => Math.abs(value - (kept[at] ?? 0)) <= 3);
    assert.ok(isSame, `${name} is out of date. Run \`npm run draw-pins --workspace tests\`.`);
  }
});
