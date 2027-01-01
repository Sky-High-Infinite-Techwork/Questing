// Check exact service-town matching separately from the coarse coordinate filter.
import assert from "node:assert/strict";
import { test } from "node:test";

import { isInServiceArea, isServiceTown, serviceTowns } from "./service-area.ts";

test("only exact town names match, even after one character changes", () => {
  // Independent of the public picker, so dropping or adding a town cannot silently change both.
  const towns = new Set([
    "Afton",
    "Alpine",
    "Auburn",
    "Bedford",
    "Cokeville",
    "Diamondville",
    "Etna",
    "Fairview",
    "Freedom",
    "Grover",
    "Kemmerer",
    "La Barge",
    "Opal",
    "Osmond",
    "Smoot",
    "Star Valley Ranch",
    "Thayne",
    "Turnerville",
  ]);
  assert.deepEqual(new Set(serviceTowns), towns);
  const seed = 770;
  for (const town of serviceTowns) {
    assert.ok(isServiceTown(town));
    for (let i = 0; i <= town.length; i++) {
      const before = town.slice(0, i);
      const after = town.slice(i);
      const letter = String.fromCharCode(97 + ((seed + i * 17) % 26));
      for (const change of ["", " ", "-", letter, after.charAt(0).toLowerCase()]) {
        for (const candidate of [before + change + after, before + change + after.slice(1)]) {
          assert.equal(isServiceTown(candidate), towns.has(candidate), JSON.stringify(candidate));
        }
      }
    }
  }
});

test("the coarse box includes all four edges and rejects points past either axis", () => {
  // Walk each edge in thousandths of a degree, including corners and their neighbours.
  const seed = 770;
  for (let i = 0; i < 512; i++) {
    const north = (seed + 137 * i) % 1901;
    const east = (seed + 211 * i) % 1201;
    for (const y of [-1, 0, north, 1900, 1901]) {
      for (const x of [-1, 0, east, 1200, 1201]) {
        const spot = { latitude: (41_500 + y) / 1000, longitude: (-111_100 + x) / 1000 };
        const inside = y >= 0 && y <= 1900 && x >= 0 && x <= 1200;
        assert.equal(isInServiceArea(spot), inside, JSON.stringify(spot));
      }
    }
  }
});
