// Whether an account may be used as usual, and what still works when it may not.
import { z } from "zod";

/** Fine is every account that no admin has paused or closed. */
export const accountStanding = z.enum(["fine", "paused", "closed"]);

/**
 * The only actions a closed account can still send. It stays signed in for these, and gets
 * "account_closed" for everything else. An action that sets up an email for the person's data, or
 * loads settings, belongs here too once it exists. Logging in isn't here, because it needs no
 * account: a closed person can still log in on a new phone.
 */
export const worksWhenClosed = [
  // Safety never depends on who the person is.
  "checkIn",
  "reportAccident",
  "sendSilentPanic",
  "startTripShare",
  // Reading why, and the one appeal.
  "appealClosing",
  "loadMyStanding",
  // Their data, and leaving.
  "deleteAccount",
  "requestDataExport",
  "signOut",
  // What the app needs to open, and to take back what was still waiting to send.
  "loadFlags",
  "loadMyAccount",
  "takeBack",
] as const;
