// Checks the rules in the safety contracts.
import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { test } from "node:test";

import {
  checkIn,
  endAlert,
  loadSafety,
  reportAccident,
  sendSilentPanic,
  sendTripPlace,
  startTripShare,
  stopTripShare,
} from "./safety.ts";

const noon = "2027-01-04T19:00:00.000Z";
const tap = { ageSeconds: 3, sentAt: noon };
const newTap = { attemptId: randomUUID(), ...tap };
const contactPhone = "+13075550103";

const startInput = {
  ...newTap,
  questId: randomUUID(),
  checkInMinutes: 30,
  viewCode: randomBytes(32).toString("base64url"),
};

const alert = {
  alertId: randomUUID(),
  contact: "sent",
  contactName: "Ana",
  otherTold: null,
  trying: false,
  followUp: null,
  endedAs: null,
};

const starting = {
  tripShareId: randomUUID(),
  state: "starting",
  contact: "waiting",
  contactName: "Ana",
  sendTo: contactPhone,
  checkInDueAt: null,
};
const running = { ...starting, state: "on", contact: "sent", checkInDueAt: noon };
const ended = { ...starting, state: "ended", sendTo: null, endedAs: "stopped" };

test("silent panic and an accident report work with no quest and no location", () => {
  for (const { input } of [sendSilentPanic, reportAccident]) {
    assert.equal(input.safeParse({ ...newTap, questId: null, at: null }).success, true);
  }
});

test("every tap that can reach someone says how old it is", () => {
  const taps = [
    [sendSilentPanic, { ...newTap, questId: null, at: null }],
    [reportAccident, { ...newTap, questId: null, at: null }],
    [startTripShare, startInput],
    [checkIn, { ...tap, tripShareId: randomUUID(), checkInId: randomUUID() }],
  ] as const;
  for (const [action, sent] of taps) {
    assert.equal(action.input.safeParse(sent).success, true);
    assert.equal(action.input.safeParse({ ...sent, ageSeconds: undefined }).success, false);
    assert.equal(action.input.safeParse({ ...sent, ageSeconds: -1 }).success, false);
    assert.equal(action.input.safeParse({ ...sent, sentAt: undefined }).success, false);
    assert.ok(action.failures.includes("too_old"));
    assert.ok(action.failures.includes("time_unclear"));
  }
});

test("an alert ends as canceled or safe, and nothing else", () => {
  const ending = { attemptId: randomUUID(), kind: "silent_panic", ageSeconds: 0 };
  const accepts = (how: string) => endAlert.input.safeParse({ ...ending, how }).success;
  assert.deepEqual(["canceled", "safe", "expired"].map(accepts), [true, true, false]);
  const trip = { ...ending, kind: "trip_share", how: "safe" };
  assert.equal(endAlert.input.safeParse(trip).success, false);
});

test("trip share check-ins are between 5 minutes and 4 hours apart", () => {
  const accepts = (checkInMinutes: number) =>
    startTripShare.input.safeParse({ ...startInput, checkInMinutes }).success;
  assert.deepEqual([4, 5, 15, 240, 241].map(accepts), [false, true, true, true, false]);
});

test("a view code is exactly 32 bytes, written one way", () => {
  const accepts = (viewCode: string) =>
    startTripShare.input.safeParse({ ...startInput, viewCode }).success;
  for (let tries = 0; tries < 200; tries += 1) {
    assert.equal(accepts(randomBytes(32).toString("base64url")), true);
  }
  for (const size of [0, 31, 33])
    assert.equal(accepts(randomBytes(size).toString("base64url")), false);
  const zeros = "A".repeat(43);
  assert.equal(accepts(zeros), true);
  // The same bytes again, in a spelling that no phone makes.
  assert.equal(accepts(`${"A".repeat(42)}B`), false);
  assert.equal(accepts(`${"A".repeat(42)}=`), false);
  assert.equal(accepts(`${zeros}\n`), false);
});

test("only an open share gives the number to send the link to", () => {
  const { output } = startTripShare;
  for (const answer of [starting, running, ended, { ...ended, contactName: null }]) {
    assert.deepEqual(output.parse(answer), answer);
  }
  assert.equal(output.safeParse({ ...ended, sendTo: contactPhone }).success, false);
  assert.equal(output.safeParse({ ...running, sendTo: null }).success, false);
});

test("only a share that is on has a next check-in, and only an ended one says why", () => {
  const { output } = startTripShare;
  assert.equal(output.safeParse({ ...starting, checkInDueAt: noon }).success, false);
  assert.equal(output.safeParse({ ...running, checkInDueAt: null }).success, false);
  assert.equal(output.safeParse({ ...ended, endedAs: undefined }).success, false);
});

test("a stop always answers that the share ended", () => {
  const answer = { state: "ended", endedAt: noon, contact: null, contactName: null };
  assert.deepEqual(stopTripShare.output.parse(answer), answer);
  assert.equal(stopTripShare.output.safeParse({ ...answer, state: "on" }).success, false);
});

test("a locked place is base64url and at most 400 letters", () => {
  const place = { tripShareId: randomUUID(), boxNumber: 1, box: "A".repeat(400) };
  const accepts = (change: object) =>
    sendTripPlace.input.safeParse({ ...place, ...change }).success;
  assert.equal(accepts({}), true);
  for (const box of ["", "A".repeat(401), "42.7, -110.9"]) assert.equal(accepts({ box }), false);
  for (const boxNumber of [0, 1.5, 2 ** 31]) assert.equal(accepts({ boxNumber }), false);
});

test("the Safety screen loads with nothing set up, and with everything on", () => {
  const { output } = loadSafety;
  const nothing = { contact: null, trip: null, tripJob: null, alerts: [], other: null };
  assert.deepEqual(output.parse(nothing), nothing);
  const texts = { state: "failing", failedAt: noon, laterUnclear: true };
  const { tripShareId, state, contactName, sendTo, checkInDueAt } = running;
  const everything = {
    contact: { name: "Ana", lastDigits: "03", texts, isOnJob: true },
    trip: {
      ...{ tripShareId, state, contactName, sendTo, checkInDueAt },
      ...{ attemptId: randomUUID(), questId: null, checkInMinutes: 30, round: 1 },
      ...{ missedAt: null, linkOpenedAt: null, placeReceivedAt: noon },
      texts: { state: "stopped" },
      newestText: { purpose: "trip_on", round: 0, result: "sent" },
    },
    tripJob: { questId: randomUUID(), title: "Mow the lawn" },
    alerts: [{ ...alert, attemptId: randomUUID(), kind: "silent_panic", madeAt: noon }],
    other: "Pat",
  };
  assert.deepEqual(output.parse(everything), everything);
  const shows = (trip: object) => output.safeParse({ ...everything, trip }).success;
  assert.equal(shows({ ...everything.trip, state: "ended" }), false);
});
