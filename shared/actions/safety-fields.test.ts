// Checks every field of every safety contract by itself: that it is there, and only holds what it may.
import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { test } from "node:test";

import { z } from "zod";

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

const text = { contact: "sent", contactName: "Ana" };
const alert = { alertId: randomUUID(), ...text, otherTold: null, trying: false };
const over = { ...alert, endedAs: "canceled", followUp: "sent" };
const open = { ...alert, endedAs: null, followUp: null };
const shown = { ...open, attemptId: randomUUID(), madeAt: noon };

const share = { tripShareId: randomUUID(), contactName: "Ana", sendTo: "+13075550103" };
const starting = { ...share, state: "starting", checkInDueAt: null };
const running = { ...share, state: "on", checkInDueAt: noon };
const ended = { ...starting, state: "ended", sendTo: null, endedAs: "gave_up" };

const openTrip = {
  attemptId: randomUUID(),
  questId: randomUUID(),
  checkInMinutes: 30,
  linkOpenedAt: noon,
  placeReceivedAt: noon,
  texts: { state: "failing", failedAt: noon, laterUnclear: true },
};
const onText = { purpose: "trip_on", round: 0, result: "sent" };
const startingTrip = { ...starting, ...openTrip, round: 0, missedAt: null, newestText: onText };
const runningTrip = { ...running, ...openTrip, round: 2, missedAt: null, newestText: onText };
const missedTrip = {
  ...runningTrip,
  missedAt: noon,
  newestText: { purpose: "missed", round: 2, result: "sent" },
};
const screen = {
  contact: { name: "Ana", lastDigits: "03", texts: openTrip.texts, isOnJob: true },
  trip: runningTrip,
  tripJob: { questId: randomUUID(), title: "Mow the lawn" },
  alerts: [{ ...shown, kind: "silent_panic" }],
  other: "Pat",
};

const tap = { ageSeconds: 3, sentAt: noon };
const newAlert = { attemptId: randomUUID(), ...tap, questId: randomUUID() };
const place = { latitude: 42.7, longitude: -110.9 };
const viewCode = randomBytes(32).toString("base64url");
const tripShareId = randomUUID();

interface Sample {
  what: string;
  schema: z.ZodType;
  whole: object;
  /** The fields that may be null, and no others. */
  nulls: readonly string[];
}

const inputs: Sample[] = [
  {
    what: "a panic",
    schema: sendSilentPanic.input,
    whole: { ...newAlert, at: place },
    nulls: ["questId", "at"],
  },
  {
    what: "an accident",
    schema: reportAccident.input,
    whole: { ...newAlert, at: place },
    nulls: ["questId", "at"],
  },
  {
    what: "an ending",
    schema: endAlert.input,
    whole: { attemptId: randomUUID(), kind: "silent_panic", how: "safe", ageSeconds: 0 },
    nulls: [],
  },
  {
    what: "a start",
    schema: startTripShare.input,
    whole: { ...newAlert, checkInMinutes: 30, viewCode },
    nulls: ["questId"],
  },
  {
    what: "a check-in",
    schema: checkIn.input,
    whole: { tripShareId, checkInId: randomUUID(), ...tap },
    nulls: [],
  },
  { what: "a stop", schema: stopTripShare.input, whole: { tripShareId, ageSeconds: 0 }, nulls: [] },
  {
    what: "a place",
    schema: sendTripPlace.input,
    whole: { tripShareId, boxNumber: 1, box: viewCode },
    nulls: [],
  },
];

const aboutTrip = ["trip", "trip.questId", "trip.linkOpenedAt", "trip.placeReceivedAt"];
const aboutScreen = ["contact", "tripJob", "other", "alerts.0.contactName"];

const answers: Sample[] = [
  {
    what: "a panic's answer",
    schema: sendSilentPanic.output,
    whole: over,
    nulls: ["contactName", "otherTold", "followUp"],
  },
  {
    what: "an open panic's answer",
    schema: sendSilentPanic.output,
    whole: open,
    nulls: ["contactName", "otherTold", "followUp", "endedAs"],
  },
  {
    what: "an accident's answer",
    schema: reportAccident.output,
    whole: { ...over, otherTold: "Pat" },
    nulls: ["contactName", "otherTold", "followUp"],
  },
  {
    what: "the end of a panic",
    schema: endAlert.output,
    whole: { ...over, kind: "silent_panic" },
    nulls: ["contactName", "otherTold", "followUp"],
  },
  {
    what: "the end of an accident",
    schema: endAlert.output,
    whole: { ...over, otherTold: "Pat", kind: "workplace_accident" },
    nulls: ["contactName", "otherTold", "followUp"],
  },
  {
    what: "a share that is starting",
    schema: startTripShare.output,
    whole: { ...starting, contact: "sent" },
    nulls: ["checkInDueAt"],
  },
  {
    what: "a share that is on",
    schema: startTripShare.output,
    whole: { ...running, contact: "sent" },
    nulls: [],
  },
  {
    what: "a share that ended",
    schema: startTripShare.output,
    whole: { ...ended, contact: "sent" },
    nulls: ["contactName", "sendTo", "checkInDueAt"],
  },
  {
    what: "a check-in's answer",
    schema: checkIn.output,
    whole: { tripShareId, checkInDueAt: noon, wasLate: true, round: 2 },
    nulls: [],
  },
  {
    what: "a stop's answer",
    schema: stopTripShare.output,
    whole: { state: "ended", endedAt: noon, ...text },
    nulls: ["contact", "contactName"],
  },
  {
    what: "the Safety screen",
    schema: loadSafety.output,
    whole: screen,
    nulls: [
      ...[...aboutScreen, ...aboutTrip, "trip.missedAt"],
      ...["alerts.0.otherTold", "alerts.0.followUp", "alerts.0.endedAs"],
    ],
  },
  {
    what: "the Safety screen with a missed check-in and an accident",
    schema: loadSafety.output,
    whole: {
      ...{ ...screen, trip: missedTrip },
      alerts: [{ ...shown, otherTold: "Pat", kind: "workplace_accident" }],
    },
    nulls: [
      ...[...aboutScreen, ...aboutTrip],
      ...["alerts.0.otherTold", "alerts.0.followUp", "alerts.0.endedAs"],
    ],
  },
  {
    what: "the Safety screen with a share that is starting",
    schema: loadSafety.output,
    whole: { ...screen, trip: startingTrip, alerts: [] },
    nulls: ["contact", "tripJob", "other", ...aboutTrip, "trip.missedAt", "trip.checkInDueAt"],
  },
];

/** Fields that hold a person's or a quest's own words, so any words fit. */
const freeWords = ["contactName", "otherTold", "name", "title", "other"];

/** Each field at any depth, as the path to it. */
function pathsIn(value: unknown, above: readonly string[] = []): string[][] {
  if (typeof value !== "object" || value === null) return [];
  return Object.entries(value).flatMap(([name, inside]) => {
    const path = [...above, name];
    return [path, ...pathsIn(inside, path)];
  });
}

function read(value: unknown, path: readonly string[]): unknown {
  return path.reduce((inside, name) => (inside as Record<string, unknown>)[name], value);
}

/** A copy with one field changed. */
function change(value: unknown, [name = "", ...rest]: readonly string[], to: unknown): unknown {
  const inside = (value as Record<string, unknown>)[name];
  const changed = rest.length === 0 ? to : change(inside, rest, to);
  if (Array.isArray(value))
    return value.map((item: unknown, at) => (String(at) === name ? changed : item));
  return { ...(value as object), [name]: changed };
}

/** What no field like this may hold. A count is a whole number, and never below zero. */
function wrongFor(name: string, now: unknown): unknown[] {
  if (name === "latitude" || name === "longitude") return [{}, "1", 181, -181];
  if (typeof now === "number") return [{}, "1", -1, 1.5, now + 0.5];
  if (typeof now === "boolean") return [{}, "true", 1];
  if (freeWords.includes(name)) return [{}, 1];
  // A locked box means nothing to the server, so only its letters are checked.
  if (name === "box") return [{}, 1, "", "+", "42.7, -110.9"];
  // "Delivered" is what nobody knows. The others are near to what some fields do hold.
  return [{}, 1, "", "1", "delivered", "lost", "none", "trip_off", "+", "123", "3075550103x"];
}

for (const { what, schema, whole, nulls } of [...inputs, ...answers]) {
  test(`${what} needs every field, and each holds only what it may`, () => {
    assert.deepEqual(schema.parse(whole), whole);
    const paths = pathsIn(whole);
    assert.ok(nulls.every((name) => paths.some((path) => path.join(".") === name)));
    for (const path of paths) {
      const accepts = (to: unknown) => schema.safeParse(change(whole, path, to)).success;
      const name = path.join(".");
      if (!/\d$/.test(name)) assert.equal(accepts(undefined), false, `${name} left out`);
      assert.equal(accepts(null), nulls.includes(name), `${name} as null`);
      for (const wrong of wrongFor(path.at(-1) ?? "", read(whole, path))) {
        assert.equal(accepts(wrong), false, `${name} as ${JSON.stringify(wrong)}`);
      }
    }
  });
}

test("a share that ended has no next check-in", () => {
  const answer = { ...ended, contact: "sent" };
  assert.equal(startTripShare.output.safeParse(answer).success, true);
  const due = { ...answer, checkInDueAt: noon };
  assert.equal(startTripShare.output.safeParse(due).success, false);
});

test("a tap's age and a place's number fit in the database", () => {
  for (const { what, schema, whole } of inputs) {
    for (const field of ["ageSeconds", "boxNumber"].filter((name) => name in whole)) {
      const accepts = (size: number) => schema.safeParse({ ...whole, [field]: size }).success;
      assert.deepEqual([2 ** 31 - 1, 2 ** 31].map(accepts), [true, false], `${what}, ${field}`);
    }
  }
});

test("the Safety screen can be asked for with or without a quest", () => {
  const accepts = (input: unknown) => loadSafety.input.safeParse(input).success;
  assert.deepEqual([{}, { questId: randomUUID() }].map(accepts), [true, true]);
  assert.deepEqual([{ questId: "1" }, { questId: null }].map(accepts), [false, false]);
});

test("the Safety screen shows only the last two digits of a number", () => {
  const accepts = (lastDigits: string) =>
    loadSafety.output.safeParse({ ...screen, contact: { ...screen.contact, lastDigits } }).success;
  const tried = ["03", "3", "103", "+13075550103", "3x", "03\n"].map(accepts);
  assert.deepEqual(tried, [true, false, false, false, false, false]);
});

/** Each list of words in a schema, with the name of the field that it is for. */
function wordLists(schema: unknown, name = ""): string[] {
  if (typeof schema !== "object" || schema === null) return [];
  const { enum: several, const: one } = schema as { enum?: unknown; const?: unknown };
  const words = Array.isArray(several) ? several : typeof one === "string" ? [one] : [];
  return [
    ...(words.length > 0 ? [`${name}: ${words.join(" ")}`] : []),
    ...Object.entries(schema).flatMap(([key, inside]) =>
      wordLists(inside, /^(anyOf|oneOf|allOf|items|properties|\d+)$/.test(key) ? name : key),
    ),
  ];
}

/** Each list once, and sorted, so moving a field about changes nothing. */
function listsIn(schema: z.ZodType): string[] {
  return [...new Set(wordLists(z.toJSONSchema(schema, { unrepresentable: "any" })))].sort();
}

const became = "waiting sent unsure not_sent";
const alertEnded = ["endedAs: canceled safe expired", `followUp: ${became}`];
const bothKinds = ["kind: silent_panic", "kind: workplace_accident"];

/** Every list of words in the contract, as the safety plan has it. */
const allLists = [
  { of: sendSilentPanic, input: [], output: [`contact: ${became}`, ...alertEnded] },
  { of: reportAccident, input: [], output: [`contact: ${became} none`, ...alertEnded] },
  {
    of: endAlert,
    input: ["how: canceled safe", "kind: silent_panic workplace_accident"],
    output: [`contact: ${became}`, `contact: ${became} none`, ...alertEnded, ...bothKinds],
  },
  {
    of: startTripShare,
    input: [],
    output: [
      `contact: ${became}`,
      "endedAs: stopped gave_up expired replaced job_ended handed_off",
      ...["state: ended", "state: on", "state: starting"],
    ],
  },
  { of: checkIn, input: [], output: [] },
  { of: stopTripShare, input: [], output: [`contact: ${became}`, "state: ended"] },
  { of: sendTripPlace, input: [], output: [] },
  {
    of: loadSafety,
    input: [],
    output: [
      ...[`contact: ${became}`, `contact: ${became} none`, ...bothKinds],
      ...["purpose: missed late_check_in", "purpose: trip_on", `result: ${became}`],
      ...["state: failing", "state: no_known_problem", "state: on", "state: starting"],
      ...["state: stopped", "state: unknown"],
    ],
  },
];

test("no list of words gains, loses or renames one", () => {
  for (const { of, input, output } of allLists) {
    assert.deepEqual(listsIn(of.input), input);
    assert.deepEqual(listsIn(of.output), output);
  }
});
