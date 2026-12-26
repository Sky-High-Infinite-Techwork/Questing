// The contracts for the safety buttons and trip share.
import { z } from "zod";

import { defineAction } from "../action.ts";
import { id, moment, position } from "../fields.ts";

const alert = z.object({
  questId: id.nullable(),
  /** Passed on to the emergency contact and never stored. Null when the phone has no fix. */
  at: position.nullable(),
});

/** Tells the emergency contact only. The other person on the job is never told. */
export const sendSilentPanic = defineAction({
  input: alert,
  output: z.object({ alertId: id }),
  failures: ["no_emergency_contact", "alert_not_sent"],
});

/** Tells the emergency contact and the poster. Calling 911 happens on the phone. */
export const reportAccident = defineAction({
  input: alert.extend({ questId: id }),
  output: z.object({ alertId: id }),
  failures: ["no_emergency_contact", "alert_not_sent"],
});

const tripNow = z.object({ tripShareId: id, checkInDueAt: moment });

/** Starts the check-ins. The location itself goes to the contact encrypted, so it is not here. */
export const startTripShare = defineAction({
  input: z.object({ questId: id, checkInMinutes: z.int().min(5).max(240) }),
  output: tripNow,
  failures: ["no_emergency_contact", "already_sharing"],
});

export const checkIn = defineAction({
  input: z.object({ tripShareId: id }),
  output: tripNow,
  failures: ["trip_ended", "check_in_missed"],
});
