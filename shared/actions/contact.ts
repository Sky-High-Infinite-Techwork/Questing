// The contracts for changing the phone number, the email, and seeing where the account is signed in.
import { z } from "zod";

import { defineAction } from "../action.ts";
import { emailAddress, id, linkToken, moment, texted, usPhone, words } from "../fields.ts";

/** The number a person logs in with, and their email. */
export const loadMyNumberAndEmail = defineAction({
  input: z.object({}),
  output: z.object({
    phone: z.string(),
    /** The confirmed one. Anything we email goes here and nowhere else. */
    email: z.string().nullable(),
    /** One we sent a link to. It counts as none until the link is opened. A confirmed one stays until then. */
    unconfirmedEmail: z.object({ address: z.string(), linkExpiresAt: moment }).nullable(),
  }),
  failures: [],
});

/** Texts a code to the new number. The old one keeps working until the code matches. */
export const requestNumberCode = defineAction({
  input: z.object({ phone: usPhone }),
  output: texted.codeSent,
  failures: ["number_taken", "same_number", "text_not_sent"],
});

/** Changes the number, then texts the old one that it was changed. Every phone stays signed in. */
export const changeNumber = defineAction({
  input: z.object({ phone: usPhone, code: texted.code }),
  output: z.object({}),
  failures: [
    "wrong_code",
    "code_expired",
    /** Someone signed up with it after the code was sent. */
    "number_taken",
    /** The same as for signUp, and only after the right code. */
    "number_closed",
  ],
});

/**
 * Adds or changes the email by sending it a link. Sending the same address again sends a new link, and
 * only the newest one works. The confirmed address needs no link, so that only drops one that waits.
 */
export const setEmail = defineAction({
  input: z.object({ email: emailAddress }),
  output: z.object({}),
  failures: ["email_not_sent"],
});

/**
 * Sent once the person taps on the page the link opens. The link can be opened on any device, so no
 * sign-in is needed. Opening the page alone must confirm nothing, because mail apps open links too.
 */
export const confirmEmail = defineAction({
  input: z.object({ linkToken }),
  output: z.object({}),
  failures: ["link_expired"],
});

/** Removes the confirmed email and one that waits. */
export const removeEmail = defineAction({
  input: z.object({}),
  output: z.object({}),
  failures: [],
});

/** Every phone that is signed in, this one first and then the last used. */
export const loadMyPhones = defineAction({
  input: z.object({}),
  output: z.object({
    phones: z.array(
      z.object({
        id,
        isThisPhone: z.boolean(),
        /** Like "iPhone 12". Null when the phone didn't say. */
        model: words(60).nullable(),
        /** Null when we don't know it. */
        town: words(80).nullable(),
        /** Can be up to a day behind. */
        lastUsedAt: moment,
      }),
    ),
  }),
  failures: [],
});

/** Signs out another phone. One that is signed out already, or isn't theirs, gets the same answer. */
export const signOutPhone = defineAction({
  input: z.object({ phoneId: id }),
  output: z.object({}),
  /** This phone signs out with signOut, which also sends what is still waiting. */
  failures: ["is_this_phone"],
});
