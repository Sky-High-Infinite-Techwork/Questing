// The contracts for the switches an admin can flip, and the per-state rules.
import { z } from "zod";

import { defineAction } from "../action.ts";
import { recordingConsent } from "../choices.ts";
import { id, moment, stateCode, words } from "../fields.ts";

/** Picks what runs behind each service slot. A slot with a fixed list takes only that list. */
const providerSwitch = z.discriminatedUnion("slot", [
  z.object({ slot: z.literal("id_check"), provider: z.enum(["stripe_identity", "veriff"]) }),
  z.object({ slot: z.literal("background_check"), provider: z.enum(["checkr", "certn"]) }),
  z.object({ slot: z.literal("meetup_safety"), provider: z.enum(["in_house", "noonlight"]) }),
  z.object({ slot: z.literal("chat"), provider: z.enum(["quest_only", "quest_and_inbox"]) }),
  z.object({ slot: z.literal("release_channel"), provider: z.enum(["local", "store"]) }),
  z.object({
    slot: z.enum(["security", "maps", "moderation", "storage", "texts", "email"]),
    provider: words(60),
  }),
]);

/** Admins only. */
export const setProvider = defineAction({
  input: providerSwitch,
  output: z.object({ slot: z.string(), provider: z.string() }),
  failures: ["provider_not_set_up"],
});

const stateRule = z.object({ state: stateCode, recordingConsent });

/** Admins only. The app reads the new rule without an update. */
export const setStateRule = defineAction({
  input: stateRule,
  output: stateRule.extend({ updatedAt: moment }),
  failures: [],
});

export const readStateRule = defineAction({
  input: z.union([z.object({ questId: id }), z.object({ state: stateCode })]),
  output: stateRule,
  failures: ["no_rule_yet"],
});
