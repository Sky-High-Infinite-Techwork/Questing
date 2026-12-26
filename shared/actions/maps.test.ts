// Checks the rules in the offline map contracts.
import assert from "node:assert/strict";
import { test } from "node:test";

import { downloadArea } from "./maps.ts";

test("an area needs a name and a box with its corners the right way round", () => {
  const southWest = { latitude: 42, longitude: -111 };
  const northEast = { latitude: 43, longitude: -110 };
  const accepts = (area: object) => downloadArea.input.safeParse(area).success;
  assert.equal(accepts({ name: "Afton and nearby", southWest, northEast }), true);
  assert.equal(accepts({ name: "", southWest, northEast }), false);
  assert.equal(accepts({ name: "Afton", southWest: northEast, northEast: southWest }), false);
});
