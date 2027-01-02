// Checks the rules in the safety contracts.
import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { test } from "node:test";

import type { z } from "zod";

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

/** Each field that an input can't go without is taken away, one at a time. */
function needsEveryField(schema: z.ZodType, whole: object) {
  assert.deepEqual(schema.parse(whole), whole);
  for (const field of Object.keys(whole)) {
    assert.equal(schema.safeParse({ ...whole, [field]: undefined }).success, false, field);
  }
}

test("a panic and an accident work with or without a quest and a location", () => {
  for (const { input } of [sendSilentPanic, reportAccident]) {
    for (const questId of [randomUUID(), null]) {
      for (const at of [{ latitude: 42.7, longitude: -110.9 }, null]) {
        needsEveryField(input, { ...newTap, questId, at });
      }
    }
  }
});

test("every other tap needs all of its fields, and its ids are real ones", () => {
  const tripShareId = randomUUID();
  const inputs = [
    [endAlert, { attemptId: randomUUID(), kind: "silent_panic", how: "safe", ageSeconds: 0 }],
    [startTripShare, startInput],
    [startTripShare, { ...startInput, questId: null }],
    [checkIn, { ...tap, tripShareId, checkInId: randomUUID() }],
    [stopTripShare, { tripShareId, ageSeconds: 0 }],
    [sendTripPlace, { tripShareId, boxNumber: 1, box: "AAAA" }],
  ] as const;
  for (const [{ input }, whole] of inputs) {
    needsEveryField(input, whole);
    const ids = Object.keys(whole).filter((name) => name.endsWith("Id"));
    assert.ok(ids.length > 0);
    for (const field of ids) {
      assert.equal(input.safeParse({ ...whole, [field]: "1" }).success, false, field);
    }
  }
});

test("a stop works however old its tap is, but never from the future", () => {
  const accepts = (ageSeconds: number) =>
    stopTripShare.input.safeParse({ tripShareId: randomUUID(), ageSeconds }).success;
  assert.deepEqual([-1, 0, 30 * 24 * 60 * 60].map(accepts), [false, true, true]);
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

interface SomeAnswer {
  contact: string;
  contactName: string | null;
  otherTold: string | null;
  trying: boolean;
  followUp: string | null;
  endedAs: string | null;
}

/** Every mix of who was told, what became of each text, and how it ended. */
function everyAnswer(): SomeAnswer[] {
  const results = ["waiting", "sent", "unsure", "not_sent"];
  return [...results, "none"].flatMap((contact) =>
    [null, "Ana"].flatMap((contactName) =>
      [null, "Pat"].flatMap((otherTold) =>
        [false, true].flatMap((trying) =>
          [null, ...results].flatMap((followUp) =>
            [null, "canceled", "safe", "expired"].map((endedAs) => ({
              ...{ contact, contactName, otherTold, trying, followUp, endedAs },
            })),
          ),
        ),
      ),
    ),
  );
}

const ofPanic = ({ contact, otherTold }: SomeAnswer) => contact !== "none" && otherTold === null;
/** With no contact there is no name, no text and no text about the end, so the other person was told. */
const ofAccident = ({ contact, contactName, otherTold, trying, followUp }: SomeAnswer) =>
  contact !== "none" ||
  (otherTold !== null && contactName === null && !trying && followUp === null);
/** A text that waits for its first try is still being tried. */
const isTried = ({ contact, trying }: SomeAnswer) => !(contact === "waiting" && !trying);
const isOpen = (answer: SomeAnswer) =>
  isTried(answer) && answer.endedAs === null && answer.followUp === null;
/** Nobody is told that an alert ran out. */
const hasEnded = (answer: SomeAnswer) =>
  isTried(answer) &&
  answer.endedAs !== null &&
  !(answer.endedAs === "expired" && answer.followUp !== null);

const shownIn = (kind: string) => (answer: object) => {
  const shown = { ...answer, attemptId: randomUUID(), kind, madeAt: noon };
  const nothing = { contact: null, trip: null, tripJob: null, other: null };
  return loadSafety.output.safeParse({ ...nothing, alerts: [shown] }).success;
};
const answeredBy =
  ({ output }: { output: z.ZodType }, kind?: string) =>
  (answer: object) =>
    output.safeParse({ ...answer, kind }).success;

const places = [
  {
    where: "a panic's answer",
    accepts: answeredBy(sendSilentPanic),
    isTrue: (answer: SomeAnswer) => ofPanic(answer) && (isOpen(answer) || hasEnded(answer)),
  },
  {
    where: "an accident's answer",
    accepts: answeredBy(reportAccident),
    isTrue: (answer: SomeAnswer) => ofAccident(answer) && (isOpen(answer) || hasEnded(answer)),
  },
  {
    where: "the end of a panic",
    accepts: answeredBy(endAlert, "silent_panic"),
    isTrue: (answer: SomeAnswer) => ofPanic(answer) && hasEnded(answer),
  },
  {
    where: "the end of an accident",
    accepts: answeredBy(endAlert, "workplace_accident"),
    isTrue: (answer: SomeAnswer) => ofAccident(answer) && hasEnded(answer),
  },
  {
    where: "a panic on the Safety screen",
    accepts: shownIn("silent_panic"),
    isTrue: (answer: SomeAnswer) => ofPanic(answer) && isOpen(answer),
  },
  {
    where: "an accident on the Safety screen",
    accepts: shownIn("workplace_accident"),
    isTrue: (answer: SomeAnswer) => ofAccident(answer) && isOpen(answer),
  },
];

for (const { where, accepts, isTrue } of places) {
  test(`${where} never contradicts itself`, () => {
    const answers = everyAnswer();
    assert.equal(answers.length, 800);
    for (const answer of answers) {
      const whole = { alertId: randomUUID(), ...answer };
      assert.equal(accepts(whole), isTrue(answer), JSON.stringify(answer));
    }
  });
}

test("a repeat that comes after the ending still says what became of everything", () => {
  const over = { ...alert, followUp: "sent", endedAs: "safe" };
  assert.deepEqual(sendSilentPanic.output.parse(over), over);
  const told = { ...over, otherTold: "Pat" };
  assert.deepEqual(reportAccident.output.parse(told), told);
  const end = { ...told, kind: "workplace_accident" };
  assert.deepEqual(endAlert.output.parse(end), end);
});

test("only a silent panic is refused because the contact is on the job", () => {
  const refusals = ["no_emergency_contact", "alert_not_sent"] as const;
  for (const action of [sendSilentPanic, reportAccident]) {
    for (const refusal of refusals) assert.ok(action.failures.includes(refusal));
  }
  assert.ok(sendSilentPanic.failures.includes("contact_is_on_job"));
  assert.equal((reportAccident.failures as readonly string[]).includes("contact_is_on_job"), false);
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
  for (const around of [`${zeros}\n`, `\n${zeros}`, ` ${zeros}`, `A${zeros}`]) {
    assert.equal(accepts(around), false);
  }
  for (const other of ["+", "/", "=", " ", "é"]) {
    assert.equal(accepts(`${"A".repeat(20)}${other}${"A".repeat(22)}`), false, other);
  }
});

test("trip share says each way that it can't start, go on or take a place", () => {
  const taps = ["too_old", "time_unclear"];
  const cantStart = ["no_emergency_contact", "no_active_job", "already_sharing"];
  assert.deepEqual(startTripShare.failures, [...taps, ...cantStart]);
  assert.deepEqual(checkIn.failures, [...taps, "trip_ended", "check_in_missed"]);
  assert.deepEqual(sendTripPlace.failures, ["trip_ended"]);
});

test("nothing can refuse a stop, an ending or a look at the Safety screen", () => {
  for (const { failures } of [stopTripShare, endAlert, loadSafety]) assert.deepEqual(failures, []);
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

test("an ended share says each way that it can end", () => {
  const ways = ["stopped", "gave_up", "expired", "replaced", "job_ended", "handed_off"];
  for (const endedAs of ways) {
    assert.deepEqual(startTripShare.output.parse({ ...ended, endedAs }), { ...ended, endedAs });
  }
  assert.equal(startTripShare.output.safeParse({ ...ended, endedAs: "lost" }).success, false);
});

test("a check-in answers with the next deadline, its round and whether it was late", () => {
  const answer = { tripShareId: randomUUID(), checkInDueAt: noon, wasLate: true, round: 2 };
  assert.deepEqual(checkIn.output.parse(answer), answer);
  // The share comes on with round 1, and every check-in that counts starts the next one.
  for (const round of [0, 1]) {
    assert.equal(checkIn.output.safeParse({ ...answer, round }).success, false);
  }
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
  for (const box of ["", "A".repeat(401), "42.7, -110.9", "AA+A", "AA/A", "AAA="])
    assert.equal(accepts({ box }), false);
  for (const boxNumber of [0, 1.5, 2 ** 31]) assert.equal(accepts({ boxNumber }), false);
});

test("a place that was taken answers with nothing in it", () => {
  assert.deepEqual(sendTripPlace.output.parse({}), {});
  assert.equal(sendTripPlace.output.safeParse(null).success, false);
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
  for (const state of ["stopped", "unknown", "no_known_problem"]) {
    const change = { ...everything, contact: { ...everything.contact, texts: { state } } };
    assert.deepEqual(output.parse(change), change);
  }
});

const { contact: _, ...startingShare } = starting;
const startingTrip = {
  ...startingShare,
  ...{ attemptId: randomUUID(), questId: null, checkInMinutes: 30, round: 0 },
  ...{ missedAt: null, linkOpenedAt: null, placeReceivedAt: null },
  texts: { state: "unknown" },
  newestText: { purpose: "trip_on", round: 0, result: "waiting" },
};
const runningTrip = { ...startingTrip, state: "on", checkInDueAt: noon, round: 1 };
const showsTrip = (trip: object) => {
  const nothing = { contact: null, tripJob: null, alerts: [], other: null };
  return loadSafety.output.safeParse({ ...nothing, trip }).success;
};

test("a share that is loaded again keeps the limits on its check-ins", () => {
  for (const trip of [startingTrip, runningTrip]) {
    const accepts = (checkInMinutes: number) => showsTrip({ ...trip, checkInMinutes });
    const tried = [-2, 0, 4, 5, 15.5, 240, 241].map(accepts);
    assert.deepEqual(tried, [false, false, false, true, false, true, false]);
  }
});

/** Every kind of safety text in the plan. Only the first three can be the newest on an open share. */
const textPurposes = [
  ...["trip_on", "missed", "late_check_in"],
  ...["trip_off", "gave_up", "panic", "accident", "canceled", "safe"],
];

interface SomeTrip {
  state: string;
  round: number;
  missedAt: string | null;
  newestText: { purpose: string; round: number; result: string };
}

/** Every mix of how far a share is, whether its deadline was missed, and its newest text. */
function everyTrip(): SomeTrip[] {
  const rounds = [-1, 0, 1, 1.5, 2, 3];
  return ["starting", "on"].flatMap((state) =>
    rounds.flatMap((round) =>
      [null, noon].flatMap((missedAt) =>
        textPurposes.flatMap((purpose) =>
          rounds.flatMap((about) =>
            ["waiting", "sent", "unsure", "not_sent"].map((result) => ({
              ...{ state, round, missedAt },
              newestText: { purpose, round: about, result },
            })),
          ),
        ),
      ),
    ),
  );
}

function isTrueTrip({ state, round, missedAt, newestText }: SomeTrip): boolean {
  const { purpose, round: about } = newestText;
  if (state === "starting") {
    return round === 0 && missedAt === null && purpose === "trip_on" && about === 0;
  }
  if (![1, 2, 3].includes(round)) return false;
  if (!["trip_on", "missed", "late_check_in"].includes(purpose)) return false;
  // A miss is saved with its text, and nothing newer is sent until the next check-in.
  if (missedAt !== null) return purpose === "missed" && about === round;
  if (purpose === "trip_on") return about === 0;
  // A check-in starts the next round, so what was missed or late is an older one.
  return [1, 2].includes(about) && about < round;
}

test("a trip share on the Safety screen never contradicts itself", () => {
  const trips = everyTrip();
  assert.equal(trips.length, 5184);
  assert.ok(trips.filter(isTrueTrip).length > 10);
  for (const trip of trips) {
    const whole = { ...(trip.state === "on" ? runningTrip : startingTrip), ...trip };
    assert.equal(showsTrip(whole), isTrueTrip(trip), JSON.stringify(trip));
  }
});

test("a share that ended is never on the Safety screen", () => {
  const { contact: _contact, ...share } = ended;
  for (const trip of [share, { ...startingTrip, ...share }, { ...runningTrip, ...share }]) {
    assert.equal(showsTrip(trip), false);
  }
});
