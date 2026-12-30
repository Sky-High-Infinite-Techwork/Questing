// Checks the rules in the search contracts.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";

import type { ActionInput } from "../action.ts";
import { roughly } from "../fields.ts";
import { questCard, searchQuests } from "./search.ts";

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

test("a search from an app that still had the ID-verified filter runs without it", () => {
  const old = { ...list, filters: { ...list.filters, verifiedPostersOnly: true } };
  assert.deepEqual(searchQuests.input.parse(old), searchQuests.input.parse(list));
});

test("the map on screen must have its corners the right way round", () => {
  const upsideDown = { southWest: { ...afton, latitude: 43 }, northEast: map.northEast };
  const backwards = { southWest: { ...afton, longitude: -110.7 }, northEast: map.northEast };
  assert.equal(accepts({ ...map, ...upsideDown }), false);
  assert.equal(accepts({ ...map, ...backwards }), false);
});

const exact = { latitude: 42.72518, longitude: -110.93274 };
const card = {
  questId: randomUUID(),
  roughSpot: roughly(exact),
  kind: "paid",
  status: "open",
  title: "Stack firewood",
  jobType: "firewood",
  pay: { cents: 4000, unit: "job" },
  startsAt: "2027-01-04T19:00:00Z",
  endsAt: "2027-01-04T21:00:00Z",
  town: "Afton",
  distanceMiles: 2.4,
  hiringMode: "apply",
  posterId: randomUUID(),
  posterFirstName: "Dana",
  saved: false,
};

test("a job's exact spot can't be sent to people searching", () => {
  assert.deepEqual(card.roughSpot, { latitude: 42.73, longitude: -110.93 });
  assert.equal(questCard.safeParse(card).success, true);
  for (const roughSpot of [
    exact,
    { ...card.roughSpot, latitude: exact.latitude },
    { ...card.roughSpot, longitude: exact.longitude },
    { ...card.roughSpot, latitude: card.roughSpot.latitude + 0.0000001 },
  ]) {
    assert.equal(questCard.safeParse({ ...card, roughSpot }).success, false);
  }
});

test("an exact spot or an address added to a card is dropped", () => {
  const sent = questCard.parse({ ...card, ...exact, address: "1 Main St" });
  assert.deepEqual(sent, card);
});

test("every rough spot is one the card accepts", () => {
  for (let step = 0; step <= 2000; step += 1) {
    const spot = roughly({ latitude: -90 + step * 0.09, longitude: -180 + step * 0.17999 });
    assert.equal(questCard.safeParse({ ...card, roughSpot: spot }).success, true);
  }
});
