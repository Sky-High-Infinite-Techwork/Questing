// The contracts for signing up, logging in, onboarding and the ID check.
import { z } from "zod";

import { defineAction } from "../action.ts";
import {
  emergencyContact,
  endKey,
  id,
  moment,
  texted,
  travelRadius,
  usPhone,
  words,
} from "../fields.ts";
import { accountStanding } from "../standing.ts";

const newPerson = z.object({
  firstName: words(50),
  lastName: words(50),
  phone: usPhone,
  /** True after "This is my real name". A name we can't use then goes on, and an admin looks at it. */
  nameIsReal: z.boolean().optional(),
});
/** Like "iPhone 12", for the list of signed-in phones. One we can't use never stops a sign-in. */
const phoneModel = words(60).optional().catch(undefined);
const signedIn = z.object({
  accountId: id,
  /** The device's proof of being signed in. Only the phone's secure store keeps it. */
  sessionToken: z.string().min(1),
  /**
   * Can end this sign-in and do nothing else. After signing out with no signal, the phone keeps only
   * this, and sends it to signOut later. Missing only from a server older than the key.
   */
  endKey: endKey.optional(),
});

/** Texts a code to a new number. No account exists until the code matches. */
export const requestSignUpCode = defineAction({
  input: newPerson,
  output: texted.codeSent,
  failures: ["number_taken", "text_not_sent", "name_not_allowed"],
});

export const signUp = defineAction({
  input: newPerson.extend({ code: texted.code, phoneModel }),
  output: signedIn,
  failures: [
    "wrong_code",
    "code_expired",
    "name_not_allowed",
    /**
     * An admin closed the account that had this number, and it was deleted since. Only answered
     * after the right code, so nobody can ask about someone else's number.
     */
    "number_closed",
  ],
});

export const requestLogInCode = defineAction({
  input: z.object({ phone: usPhone }),
  output: texted.codeSent,
  failures: ["unknown_number", "text_not_sent"],
});

export const logIn = defineAction({
  input: z.object({ phone: usPhone, code: texted.code, phoneModel }),
  output: signedIn,
  failures: ["wrong_code", "code_expired", "unknown_number"],
});

/** For a signed-in person outside the service area. The text goes to their own number. */
export const joinWaitlist = defineAction({
  input: z.object({ town: words(80) }),
  output: z.object({}),
  failures: [],
});

/** Saves the onboarding answers. The ID check is separate, because it can wait. */
export const finishOnboarding = defineAction({
  input: z
    .object({
      town: words(80),
      travelRadiusMiles: travelRadius,
      findsWork: z.boolean(),
      postsQuests: z.boolean(),
      jobTypes: z.array(words(60)).max(50),
      emergencyContact: emergencyContact.nullable(),
      promiseAccepted: z.literal(true),
    })
    .refine((answers) => answers.findsWork || answers.postsQuests, {
      path: ["findsWork"],
      error: "Pick at least one.",
    })
    .refine((answers) => !answers.findsWork || answers.jobTypes.length > 0, {
      path: ["jobTypes"],
      error: "Pick at least one kind of work.",
    })
    .refine((answers) => new Set(answers.jobTypes).size === answers.jobTypes.length, {
      path: ["jobTypes"],
      error: "Pick each kind of work once.",
    }),
  output: z.object({ accountId: id }),
  failures: ["outside_area"],
});

/**
 * Who is signed in, for opening the app and for Home. The town is null until onboarding is finished.
 * Only that answer opens onboarding. A failed load never does, because it says nothing about the town.
 */
export const loadMyAccount = defineAction({
  input: z.object({}),
  output: z.object({
    accountId: id,
    firstName: words(50),
    town: words(80).nullable(),
    findsWork: z.boolean(),
    postsQuests: z.boolean(),
    isIdVerified: z.boolean(),
    /** For the row on Home, and to stop a paused person at the first tap. Missing only from an older server. */
    standing: accountStanding.optional(),
  }),
  failures: [],
});

/**
 * Opens the ID provider's own page. The photos go to the provider, never to us. It asks how the last
 * check went first, so a check that is done or still running is never started over.
 */
export const startIdCheck = defineAction({
  input: z.object({}),
  output: z.object({ checkUrl: z.url({ protocol: /^https$/ }) }),
  failures: [
    "already_verified",
    "still_checking",
    "under_18",
    "provider_unavailable",
    /** An admin is still looking at a name the person said is real. */
    "name_being_checked",
    /** The name has to change first. */
    "name_not_allowed",
  ],
});

/**
 * Asks how the ID check went, once the provider's page closes. After "under_18", here or when
 * starting, the account is closed and the phone is signed out.
 */
export const finishIdCheck = defineAction({
  input: z.object({}),
  output: z.object({ verifiedAt: moment }),
  failures: [
    "not_started",
    "still_checking",
    "photos_missing",
    "under_18",
    "check_failed",
    "provider_unavailable",
  ],
});
