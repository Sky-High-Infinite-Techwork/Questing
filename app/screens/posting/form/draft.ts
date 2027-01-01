import {
  hiringMode,
  materialsPlan,
  payUnit,
  questKind,
  repeatRule,
  toolSource,
} from "@questing/shared/choices";
import { id, jobPlace } from "@questing/shared/fields";
import { jobTypes } from "@questing/shared/job-types";
import { claimRanges, jobHours } from "@questing/shared/posting-limits";
import { randomUUID } from "expo-crypto";
import { z } from "zod";

import { keep, readKept } from "../../../store/kept";
import type { Store } from "../../../store/people-store";
import { LONGEST_TOOL, MOST_TOOLS, newOptions, type Options } from "../options/options";
import { headStarts, maxRegulars, postingFeatures, postingPeople, responseHours } from "./reach";
import { jobDays } from "./job-days";

const options: z.ZodType<Options> = z.object({
  proof: z.object({ photos: z.boolean(), video: z.boolean(), note: z.boolean() }),
  materials: materialsPlan,
  workerMaterialsAllowed: z.boolean(),
  dontShowcase: z.boolean(),
  counterOffersAllowed: z.boolean(),
  needsCheck: z.boolean(),
  tools: z
    .array(z.object({ name: z.string().max(LONGEST_TOOL), source: toolSource }))
    .max(MOST_TOOLS)
    .nullable(),
});

// Keep incomplete answers, including pay while typing, separate from a sendable quest.
const minute = z
  .int()
  .min(jobHours.earliestStart * 60)
  .max(jobHours.latestEnd * 60)
  .multipleOf(jobHours.leastMinutes);
// Older drafts omitted both fields. Never turn an unsupported audience into
// a public post or quietly lose a repeat when reopening a draft.
const person = id.refine((value) => postingPeople().some((worker) => worker.id === value));

const supportedChoices = z.object({
  audience: z
    .discriminatedUnion("kind", [
      z.strictObject({ kind: z.literal("everyone") }),
      z.strictObject({
        kind: z.literal("favorites_first"),
        headStartHours: z.literal(headStarts),
        workerId: person.nullable(),
      }),
      z.strictObject({
        kind: z.literal("regulars"),
        workerIds: z
          .array(person)
          .min(1)
          .max(maxRegulars)
          .refine((ids) => new Set(ids.map((value) => value.toLowerCase())).size === ids.length),
        responseHours: z.literal(responseHours),
      }),
    ])
    .refine(
      (value) =>
        value.kind === "everyone" ||
        (value.kind === "regulars" ? postingFeatures().regulars : postingFeatures().favorites),
    )
    .default({ kind: "everyone" }),
  repeats: repeatRule
    .nullable()
    .refine((value) => value === null || postingFeatures().regulars)
    .default(null),
});

function validRepeat({ audience, repeats }: z.infer<typeof supportedChoices>) {
  return audience.kind !== "regulars" || repeats !== null;
}

const checkedChoices = supportedChoices.refine(validRepeat);

export function hasSupportedChoices(draft: Draft) {
  return checkedChoices.safeParse(draft).success;
}

const schema = z
  .object({
    /** One post keeps one key through every try and fix, so it can never go up twice. */
    postKey: id.default(() => randomUUID()),
    title: z.string().max(80),
    description: z.string().max(2000),
    jobType: z.enum(jobTypes).nullable(),
    suggestedType: z.boolean().optional(),
    kind: questKind,
    payUnit,
    jobPay: z.string(),
    hourPay: z.string(),
    day: z.iso.date(),
    start: minute,
    end: minute,
    place: jobPlace.nullable(),
    ...supportedChoices.shape,
    hiringMode,
    claimRange: z.literal(claimRanges),
    allowClaims: z.boolean(),
    options,
    extraWorkId: id.nullable(),
  })
  .refine(validRepeat)
  .refine(({ start, end }) => end - start >= jobHours.leastMinutes);

export type Draft = z.infer<typeof schema>;

export function newDraft(now: Date): Draft {
  return {
    postKey: randomUUID(),
    title: "",
    description: "",
    jobType: null,
    kind: "paid",
    payUnit: "job",
    jobPay: "60",
    hourPay: "20",
    day: jobDays(now).tomorrow,
    start: 540,
    end: 720,
    place: null,
    ...supportedChoices.parse({}),
    hiringMode: "apply",
    claimRange: 10,
    allowClaims: true,
    options: options.parse(newOptions),
    extraWorkId: null,
  };
}

/** Null when the form can't show it all, so nothing is lost without a word. */
export function readDraft(value: unknown): Draft | null {
  return schema.safeParse(value).data ?? null;
}

// Only new posts use this slot. Edits and outbox corrections belong to their own quest.
// Bind to the open store so a late save cannot follow a switch to another account.
export function newPostDraft(store: Store) {
  const name = "posting.draft";
  return {
    async load() {
      const raw = await readKept(store, name, z.unknown());
      if (raw === null) return null;
      // An unsupported draft must reach the load error. Treating it as absent
      // would let an incoming post replace it without asking.
      checkedChoices.parse(raw);
      return schema.safeParse(raw).data ?? null;
    },
    async save(value: Draft) {
      const parsed = schema.safeParse(value);
      if (!parsed.success) return "failed" as const;
      return keep(store, name, parsed.data, 7);
    },
    clear: () => keep(store, name, null, 7),
  };
}
