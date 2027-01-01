// The app carries a copy of the map's letters and icons. Each must be the same as the one our server gives.
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";

const server = new URL("../../server/maps/tiny/", import.meta.url);
const app = new URL("../../app/assets/map/", import.meta.url);

/** Where each of the app's copies comes from. Its names fit what Metro takes. */
const copies = new Map([
  ["letters-license.txt", "fonts/OFL.txt"],
  ["icons-license.md", "sprites/LICENSE.md"],
]);
for (const style of ["Regular", "Medium", "Italic"])
  for (const file of readdirSync(new URL(`fonts/Noto Sans ${style}/`, server)))
    copies.set(`${style.toLowerCase()}-${file}`, `fonts/Noto Sans ${style}/${file}`);
for (const file of readdirSync(new URL("sprites/", server)))
  if (file !== "LICENSE.md") copies.set(file.replace("@", "-"), `sprites/${file}`);

test("the app carries every letter and icon the server has, and nothing else", () => {
  assert.deepEqual(readdirSync(app).sort(), [...copies.keys()].sort());
});

test("each copy is the same as the server's", () => {
  for (const [copy, from] of copies)
    assert.ok(
      readFileSync(new URL(copy, app)).equals(readFileSync(new URL(from, server))),
      `Copy server/maps/tiny/${from} to app/assets/map/${copy} again.`,
    );
});
