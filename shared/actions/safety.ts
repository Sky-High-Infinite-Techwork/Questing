// The contracts for the safety buttons and trip share.
import { z } from "zod";

import { defineAction } from "../action.ts";
import { id, moment, position, usPhone } from "../fields.ts";
import { checkInMinutes } from "../safety-limits.ts";

/**
 * One tap, and one try at sending it. A failure means that nothing was saved and nobody was told, so
 * once a tap is saved every repeat gets an answer, whatever became of the texts.
 */
const tap = {
  /** How long before this try left the phone the person tapped. */
  ageSeconds: z.int32().min(0),
  /** The phone's best idea of the server's time when this try left. */
  sentAt: moment,
};

const tapFailures = [
  /** The tap is too old to act on. */
  "too_old",
  /** The phone's clock is off, or this try was held up. Correct the clock and send it again. */
  "time_unclear",
] as const;

/** What became of a text. Sent means that the text service took it, not that anyone read it. */
const textResult = z.enum([
  /** No try has started yet. */
  "waiting",
  "sent",
  /** It may have arrived. */
  "unsure",
  "not_sent",
]);

const alertKind = z.enum(["silent_panic", "workplace_accident"]);

const alertAnswer = z.object({
  alertId: id,
  /** The text to the emergency contact. None when the person had no contact saved. */
  contact: z.enum([...textResult.options, "none"]),
  /** Who the text was for, which may not be the contact saved now. Forgotten after a while. */
  contactName: z.string().nullable(),
  /** The other person on the job, if they were told. Always null for a silent panic. */
  otherTold: z.string().nullable(),
  /** The first text may still be tried, so ask again. */
  trying: z.boolean(),
  /** The text that says how the alert ended. Null when none is owed. */
  followUp: textResult.nullable(),
  endedAs: z.enum(["canceled", "safe", "expired"]).nullable(),
});

const newAlert = z.object({
  /** Made at the tap. Every try of the same tap sends the same one. */
  attemptId: id,
  ...tap,
  questId: id.nullable(),
  /** Passed on to the emergency contact and never stored. Null when the phone has no fix. */
  at: position.nullable(),
});

/** Tells the emergency contact only. The other person on the job is never told. */
export const sendSilentPanic = defineAction({
  input: newAlert,
  output: alertAnswer,
  failures: [
    ...tapFailures,
    "no_emergency_contact",
    /** The contact is the other person on the job, so telling them would give the person away. */
    "contact_is_on_job",
    "alert_not_sent",
  ],
});

/**
 * Tells the emergency contact, and on a live job the other person on it: the poster when the worker
 * reports, and the worker when the poster does. Calling 911 happens on the phone.
 */
export const reportAccident = defineAction({
  input: newAlert,
  output: alertAnswer,
  failures: [...tapFailures, "no_emergency_contact", "alert_not_sent"],
});

/**
 * Ends a panic or an accident. Only "safe" ever tells anyone that the person said they are safe. It
 * also stops a tap that the server has not seen yet, so a try that arrives later tells nobody.
 */
export const endAlert = defineAction({
  input: z.object({
    attemptId: id,
    kind: alertKind,
    how: z.enum(["canceled", "safe"]),
    ageSeconds: tap.ageSeconds,
  }),
  output: alertAnswer,
  failures: [],
});

/** Who a share that is still open is for. Send link goes to this number, never to the one saved now. */
const openShare = { tripShareId: id, contactName: z.string(), sendTo: usPhone };

const startingShare = z.object({
  ...openShare,
  state: z.literal("starting"),
  checkInDueAt: z.null(),
});

const runningShare = z.object({ ...openShare, state: z.literal("on"), checkInDueAt: moment });

/** An ended share gives no number, so nobody is sent a link that no longer works. */
const endedShare = z.object({
  tripShareId: id,
  state: z.literal("ended"),
  contactName: z.string().nullable(),
  sendTo: z.null(),
  checkInDueAt: z.null(),
  endedAs: z.enum([
    "stopped",
    /** Nobody checked in for a day after a missed check-in. */
    "gave_up",
    /** It never came on. */
    "expired",
    /** It never came on, and the person started another. */
    "replaced",
    "job_ended",
    /** The job went to another worker. */
    "handed_off",
  ]),
});

/** The text that says trip share is turning on. The share is on once the text service takes it. */
const firstText = { contact: textResult };

/**
 * Starts the check-ins. The location itself goes to the contact locked, and the key to it stays in the
 * link that the person sends, so neither is here.
 */
export const startTripShare = defineAction({
  input: z.object({
    attemptId: id,
    ...tap,
    questId: id.nullable(),
    checkInMinutes: z.int().min(checkInMinutes.shortest).max(checkInMinutes.longest),
    /** 32 random bytes as base64url. The phone makes it, so a lost answer never costs the link. */
    viewCode: z.string().regex(/^[\w-]{42}[AEIMQUYcgkosw048]$/),
  }),
  output: z.discriminatedUnion("state", [
    startingShare.extend(firstText),
    runningShare.extend(firstText),
    endedShare.extend(firstText),
  ]),
  failures: [...tapFailures, "no_emergency_contact", "no_active_job", "already_sharing"],
});

export const checkIn = defineAction({
  input: z.object({
    tripShareId: id,
    /** Made at the tap. Every try of the same tap sends the same one. */
    checkInId: id,
    ...tap,
  }),
  output: z.object({
    tripShareId: id,
    checkInDueAt: moment,
    /** It reached the server after the missed check-in counted. */
    wasLate: z.boolean(),
    /** Goes up by one with each new deadline. */
    round: z.int().min(0),
  }),
  failures: [...tapFailures, "trip_ended", "check_in_missed"],
});

/** Never too old, because an old stop is still true. Any answer means that the share is over. */
export const stopTripShare = defineAction({
  input: z.object({ tripShareId: id, ageSeconds: tap.ageSeconds }),
  output: z.object({
    state: z.literal("ended"),
    endedAt: moment,
    /** The text that says it ended. Null when none is owed. */
    contact: textResult.nullable(),
    contactName: z.string().nullable(),
  }),
  failures: [],
});

/** The newest place, locked on the phone. shared/trip-box-example.ts has how. */
export const sendTripPlace = defineAction({
  input: z.object({
    tripShareId: id,
    /** Goes up with each place. One that isn't higher than the last changes nothing. */
    boxNumber: z.int32().min(1),
    box: z
      .string()
      .max(400)
      .regex(/^[\w-]+$/),
  }),
  output: z.object({}),
  failures: ["trip_ended"],
});

/** Whether texts reach a number now. This is never about one alert, and never promises anything. */
const textsToNumber = z.discriminatedUnion("state", [
  /** The number said STOP. */
  z.object({ state: z.literal("stopped") }),
  z.object({ state: z.literal("unknown") }),
  z.object({
    state: z.literal("failing"),
    /** When the text that did not arrive was tried. */
    failedAt: moment,
    /** A newer text may or may not have arrived. */
    laterUnclear: z.boolean(),
  }),
  z.object({ state: z.literal("no_known_problem") }),
]);

const openTrip = {
  attemptId: id,
  questId: id.nullable(),
  checkInMinutes: z.int(),
  round: z.int().min(0),
  missedAt: moment.nullable(),
  linkOpenedAt: moment.nullable(),
  placeReceivedAt: moment.nullable(),
  /** About the number on the share, which may not be the contact saved now. */
  texts: textsToNumber,
  newestText: z.object({
    purpose: z.enum(["trip_on", "missed", "late_check_in"]),
    round: z.int().min(0),
    result: textResult,
  }),
};

/** Everything the Safety screen shows about the person asking. */
export const loadSafety = defineAction({
  input: z.object({ questId: id.optional() }),
  output: z.object({
    /** The one saved now. */
    contact: z
      .object({
        name: z.string(),
        lastDigits: z.string().regex(/^\d{2}$/),
        texts: textsToNumber,
        /** A silent panic would reach nobody, because they are the other person on the job. */
        isOnJob: z.boolean(),
      })
      .nullable(),
    trip: z
      .discriminatedUnion("state", [startingShare.extend(openTrip), runningShare.extend(openTrip)])
      .nullable(),
    /** The job that trip share could start on now. */
    tripJob: z.object({ questId: id, title: z.string() }).nullable(),
    /** Every panic and accident that is still open. */
    alerts: z.array(alertAnswer.extend({ attemptId: id, kind: alertKind, madeAt: moment })),
    /** The first name of the person an accident report would tell now. */
    other: z.string().nullable(),
  }),
  failures: [],
});
