// Whether an account may be used as usual, and what still works when it may not.
import { z } from "zod";

/** Fine is every account that no admin has paused or closed. */
export const accountStanding = z.enum(["fine", "paused", "closed"]);

/**
 * The only actions a closed account can still send. It stays signed in for these, and gets
 * "account_closed" for everything else. Changing the number is not here, because a closed account's
 * number is kept from starting a new one. Logging in isn't here either, because it needs no account:
 * a closed person can still log in on a new phone. An action that loads settings belongs here once it
 * exists.
 */
export const worksWhenClosed = [
  // Safety never depends on who the person is.
  "checkIn",
  "endAlert",
  "loadSafety",
  "reportAccident",
  "sendSilentPanic",
  "sendTripPlace",
  "startTripShare",
  "stopTripShare",
  // Reading why, and the one appeal.
  "appealClosing",
  "loadMyStanding",
  // Their data, and leaving.
  "deleteAccount",
  "requestDataExport",
  "signOut",
  // Their data only goes to a confirmed email.
  "confirmEmail",
  "loadMyNumberAndEmail",
  "removeEmail",
  "setEmail",
  // A lost phone that is still signed in could ask for that data.
  "loadMyPhones",
  "signOutPhone",
  // What the app needs to open, and to take back what was still waiting to send.
  "loadFlags",
  "loadMyAccount",
  "takeBack",
] as const;
