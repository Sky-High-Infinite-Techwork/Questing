// The contracts for signing up, logging in, onboarding and the ID check.
import { z } from "zod";

import { defineAction } from "../action.ts";
import { id, moment, usPhone, words } from "../fields.ts";

const newPerson = z.object({ firstName: words(50), lastName: words(50), phone: usPhone });
const code = z.string().regex(/^\d{6}$/);
const codeSent = z.object({ expiresAt: moment });
/** The token is the device's proof of being signed in. Only the phone's secure store keeps it. */
const signedIn = z.object({ accountId: id, sessionToken: z.string().min(1) });

/** Texts a code to a new number. No account exists until the code matches. */
export const requestSignUpCode = defineAction({
  input: newPerson,
  output: codeSent,
  failures: ["number_taken", "text_not_sent"],
});

export const signUp = defineAction({
  input: newPerson.extend({ code }),
  output: signedIn,
  failures: ["wrong_code", "code_expired", "number_taken"],
});

export const requestLogInCode = defineAction({
  input: z.object({ phone: usPhone }),
  output: codeSent,
  failures: ["unknown_number", "text_not_sent"],
});

export const logIn = defineAction({
  input: z.object({ phone: usPhone, code }),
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
      travelRadiusMiles: z.int().min(1).max(500),
      findsWork: z.boolean(),
      postsQuests: z.boolean(),
      jobTypes: z.array(words(60)).max(50),
      emergencyContact: z
        .object({ name: words(100), phone: usPhone, relationship: words(40) })
        .nullable(),
      promiseAccepted: z.literal(true),
    })
    .refine((answers) => answers.findsWork || answers.postsQuests, {
      path: ["findsWork"],
      error: "Pick at least one.",
    }),
  output: z.object({ accountId: id }),
  failures: ["outside_area"],
});

/** Opens the ID provider's own page. The photos go to the provider, never to us. */
export const startIdCheck = defineAction({
  input: z.object({}),
  output: z.object({ checkUrl: z.url({ protocol: /^https$/ }) }),
  failures: ["already_verified", "provider_unavailable"],
});

/** Asks how the ID check went, once the provider's page closes. */
export const finishIdCheck = defineAction({
  input: z.object({}),
  output: z.object({ verifiedAt: moment }),
  failures: ["not_started", "still_checking", "photos_missing", "under_18", "check_failed"],
});
