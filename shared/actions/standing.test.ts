// Checks what a paused person is refused, what still works on a closed account, and what they send.
import assert from "node:assert/strict";
import { readdirSync } from "node:fs";
import { test } from "node:test";

import type { Action } from "../action.ts";
import { worksWhenClosed } from "../standing.ts";
import * as safety from "./safety.ts";
import { appealClosing, loadMyStanding, tellYourSide } from "./standing.ts";

/** Everything that posts, offers, claims or books. Nothing else may ever refuse a paused person. */
const refusedWhenPaused = [
  "answerVisit",
  "applyToQuest",
  "counterOffer",
  "hire",
  "hireAgain",
  "makeRegular",
  "markOnMyWay",
  "offerToHelp",
  "postQuest",
  "renewHold",
  "startQuest",
];

const noon = "2027-01-04T19:00:00.000Z";
const why = { reason: "abusing_disputes", why: "Several disputes were opened to avoid paying." };

async function allActions() {
  const actions = new Map<string, readonly string[]>();
  for (const file of readdirSync(import.meta.dirname)) {
    if (file.endsWith(".test.ts")) continue;
    const contracts = (await import(`./${file}`)) as Record<string, Partial<Action>>;
    for (const [name, { failures }] of Object.entries(contracts)) {
      if (failures !== undefined) actions.set(name, failures);
    }
  }
  return actions;
}

test("only posting, offering, claiming and booking can answer account_paused", async () => {
  const refusing = [...(await allActions())]
    .filter(([, failures]) => failures.includes("account_paused"))
    .map(([name]) => name);
  assert.deepEqual(refusing.sort(), refusedWhenPaused);
});

test("a closed account keeps real actions only, and none that a paused person is refused", async () => {
  const actions = await allActions();
  for (const name of worksWhenClosed) assert.ok(actions.has(name), name);
  assert.equal(new Set(worksWhenClosed).size, worksWhenClosed.length);
  const kept = new Set<string>(worksWhenClosed);
  assert.deepEqual(
    refusedWhenPaused.filter((name) => kept.has(name)),
    [],
  );
});

test("a closed account keeps these actions and no others", () => {
  assert.deepEqual([...worksWhenClosed].sort(), [
    "appealClosing",
    "checkIn",
    "confirmEmail",
    "deleteAccount",
    "endAlert",
    "loadFlags",
    "loadMyAccount",
    "loadMyNumberAndEmail",
    "loadMyPhones",
    "loadMyStanding",
    "loadSafety",
    "removeEmail",
    "reportAccident",
    "requestDataExport",
    "sendSilentPanic",
    "sendTripPlace",
    "setEmail",
    "signOut",
    "signOutPhone",
    "startTripShare",
    "stopTripShare",
    "takeBack",
  ]);
});

test("a closed account keeps every safety action", () => {
  const kept = new Set<string>(worksWhenClosed);
  for (const name of Object.keys(safety)) assert.ok(kept.has(name), name);
});

test("a side and an appeal need at least ten letters after trimming, and at most 1000", () => {
  for (const { input } of [tellYourSide, appealClosing]) {
    assert.equal(input.safeParse({ words: "  too short  " }).success, false);
    assert.equal(input.parse({ words: "  ten letters  " }).words, "ten letters");
    assert.equal(input.safeParse({ words: "a".repeat(1000) }).success, true);
    assert.equal(input.safeParse({ words: "a".repeat(1001) }).success, false);
  }
});

test("a paused account shows its side, and a closed one its appeal", () => {
  const { output } = loadMyStanding;
  const sent = { words: "I paid for every job.", sentAt: noon };
  const paused = { standing: "paused", ...why, pausedAt: noon, side: sent };
  const closed = { standing: "closed", ...why, closedAt: noon, appeal: null };
  const appealed = { ...closed, appeal: { ...sent, decidedAt: null } };
  const final = { ...closed, appeal: { ...sent, decidedAt: noon } };
  for (const standing of [{ standing: "fine" }, paused, closed, appealed, final]) {
    assert.deepEqual(output.parse(standing), standing);
  }
  assert.equal(output.safeParse({ standing: "paused" }).success, false);
  assert.equal(output.safeParse({ ...closed, reason: "under_18" }).success, false);
});
