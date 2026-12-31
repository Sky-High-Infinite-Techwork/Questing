import {
  hiringMode,
  materialsPlan,
  payUnit,
  questKind,
  toolSource,
} from "@questing/shared/choices";
import { id, jobPlace } from "@questing/shared/fields";
import { jobTypes } from "@questing/shared/job-types";
import { claimRanges, jobHours } from "@questing/shared/posting-limits";
import { z } from "zod";

import { keep, readKept } from "../../../store/kept";
import type { Store } from "../../../store/people-store";
import { LONGEST_TOOL, MOST_TOOLS, newOptions, type Options } from "../options/options";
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
const schema = z
  .object({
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
    hiringMode,
    claimRange: z.literal(claimRanges),
    allowClaims: z.boolean(),
    options,
    extraWorkId: id.nullable(),
  })
  .refine(({ start, end }) => end - start >= jobHours.leastMinutes);

export type Draft = z.infer<typeof schema>;

export function newDraft(now: Date): Draft {
  return {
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
    hiringMode: "apply",
    claimRange: 10,
    allowClaims: true,
    options: options.parse(newOptions),
    extraWorkId: null,
  };
}

// Only new posts use this slot. Edits and outbox corrections belong to their own quest.
// Bind to the open store so a late save cannot follow a switch to another account.
export function newPostDraft(store: Store) {
  const name = "posting.draft";
  return {
    load: () => readKept(store, name, schema),
    async save(value: Draft) {
      const parsed = schema.safeParse(value);
      if (!parsed.success) return "failed" as const;
      return keep(store, name, parsed.data, 7);
    },
    clear: () => keep(store, name, null, 7),
  };
}
