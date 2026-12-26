// Checks the rules in the search contracts.
import assert from "node:assert/strict";
import { test } from "node:test";

import type { ActionInput } from "../action.ts";
import { searchQuests } from "./search.ts";

const afton = { latitude: 42.7, longitude: -110.9 };
const everything = { jobTypes: null, withinMiles: null, hiringMode: null };
const map: ActionInput<typeof searchQuests> = {
  mode: "map",
  query: "",
  filters: { ...everything, pay: null },
  southWest: afton,
  northEast: { latitude: 42.9, longitude: -110.8 },
};
const list: ActionInput<typeof searchQuests> = {
  mode: "list",
  query: "",
  filters: {
    ...everything,
    matchesMySkills: false,
    matchesMyTools: false,
    startsFrom: null,
    startsBefore: null,
    minimumPayCents: null,
    minimumHours: null,
    maximumHours: null,
    verifiedPostersOnly: false,
    topRatedOnly: false,
    favoritesOnly: false,
  },
  sort: "recommended",
  near: afton,
  cursor: null,
};

const accepts = (input: unknown) => searchQuests.input.safeParse(input).success;

test("the map and the list can each be searched with no words and no filters", () => {
  assert.equal(accepts(map), true);
  assert.equal(accepts(list), true);
});

test("the map and the list keep their own filters", () => {
  assert.equal(accepts({ ...map, filters: { ...map.filters, pay: "help" } }), true);
  assert.equal(accepts({ ...list, filters: map.filters }), false);
  assert.equal(accepts({ ...list, sort: "best_fit" }), false);
});

test("the map on screen must have its corners the right way round", () => {
  const upsideDown = { southWest: { ...afton, latitude: 43 }, northEast: map.northEast };
  const backwards = { southWest: { ...afton, longitude: -110.7 }, northEast: map.northEast };
  assert.equal(accepts({ ...map, ...upsideDown }), false);
  assert.equal(accepts({ ...map, ...backwards }), false);
});
