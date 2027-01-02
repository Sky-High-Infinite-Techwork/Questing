// The contracts for a person's profile, settings, tools, portfolio, data and account.
import { z } from "zod";

import { defineAction } from "../action.ts";
import { checkStatus, colorMode, exportKind } from "../choices.ts";
import { cents, emergencyContact, endKey, id, travelRadius, words } from "../fields.ts";

/** Send only what changed. Null clears a field that can be empty. */
export const updateProfile = defineAction({
  input: z
    .object({
      firstName: words(50),
      lastName: words(50),
      /** True after "This is my real name". The old name then stays until an admin answers. */
      nameIsReal: z.boolean(),
      headline: words(80).nullable(),
      bio: words(1000).nullable(),
      town: words(80),
      travelRadiusMiles: travelRadius,
      findsWork: z.boolean(),
      postsQuests: z.boolean(),
      jobTypes: z.array(words(60)).max(50),
      emergencyContact: emergencyContact.nullable(),
      colorMode,
      largerText: z.boolean(),
      notifyNearby: z.boolean(),
      notifyMessages: z.boolean(),
      notifyPayouts: z.boolean(),
      notifyFavorites: z.boolean(),
    })
    .partial(),
  output: z.object({ accountId: id }),
  failures: ["outside_area", "name_not_allowed"],
});

const tool = z.object({ name: words(60) });

export const addTool = defineAction({ input: tool, output: tool, failures: ["already_listed"] });

export const removeTool = defineAction({ input: tool, output: tool, failures: ["not_listed"] });

/** The other person is never told. */
export const setBlocked = defineAction({
  input: z.object({ personId: id, blocked: z.boolean() }),
  output: z.object({ personId: id, blocked: z.boolean() }),
  failures: ["id_not_verified", "is_yourself"],
});

/** The worker and the poster each have their own say. The item shows only while both allow it. */
export const setShowcase = defineAction({
  input: z.object({ portfolioItemId: id, allowed: z.boolean() }),
  output: z.object({ portfolioItemId: id, shown: z.boolean() }),
  failures: [],
});

export const startBackgroundCheck = defineAction({
  input: z.object({
    disclosureRead: z.literal(true),
    consentGiven: z.literal(true),
    /** The fee the person agreed to. The check is refused if the real cost changed since. */
    feeCents: cents,
  }),
  output: z.object({ status: checkStatus }),
  failures: ["id_not_verified", "already_running", "fee_changed", "payment_failed"],
});

/** Emails a zip: proven work alone, or everything we hold. */
export const requestDataExport = defineAction({
  input: z.object({ kind: exportKind, email: z.email().max(254) }),
  output: z.object({ exportId: id }),
  failures: ["already_queued"],
});

/**
 * Ends one session. With an end key, that is the key's own session, whoever is signed in by now, and
 * no sign-in is needed. A used or unknown key gets the same answer. Without a key, it is this device's.
 */
export const signOut = defineAction({
  input: z.object({ endKey: endKey.optional() }),
  output: z.object({}),
  failures: [],
});

/** Open jobs are canceled, never a reason to refuse. The portfolio is emailed first, if asked. */
export const deleteAccount = defineAction({
  input: z.object({ confirmed: z.literal(true), portfolioEmail: z.email().max(254).nullable() }),
  output: z.object({}),
  failures: [],
});
