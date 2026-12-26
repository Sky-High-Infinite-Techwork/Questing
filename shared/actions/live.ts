// The contracts for a live job: the clock, proof, materials, extra work, fixes and canceling.
import { z } from "zod";

import { defineAction } from "../action.ts";
import { extraWorkStatus, materialsStatus, questStatus } from "../choices.ts";
import { cents, id, moment, words } from "../fields.ts";

const oneQuest = z.object({ questId: id });
const questNow = oneQuest.extend({ status: questStatus });

export const sendEta = defineAction({
  input: oneQuest.extend({ minutes: z.int().min(1).max(600) }),
  output: oneQuest.extend({ arrivesAt: moment }),
  failures: ["not_right_now_job", "not_hired"],
});

export const changeClock = defineAction({
  input: oneQuest.extend({
    change: z.enum(["clock_in", "pause", "resume", "end_shift"]),
    /** When it was tapped, because the clock keeps running without signal. */
    at: moment,
  }),
  output: oneQuest.extend({
    clock: z.enum(["running", "paused", "ended"]),
    /** Each unbroken stretch of work, oldest first. A running one has no end. */
    stretches: z.array(z.object({ startedAt: moment, endedAt: moment.nullable() })),
  }),
  failures: ["not_hired", "job_not_live", "clock_ended", "wrong_clock_change"],
});

const file = { fileId: id, takenAt: moment };

export const addProof = defineAction({
  input: oneQuest.extend({
    proof: z.discriminatedUnion("kind", [
      z.object({ kind: z.literal("before_photo"), ...file }),
      z.object({ kind: z.literal("after_photo"), ...file }),
      z.object({ kind: z.literal("video"), ...file }),
      z.object({ kind: z.literal("note"), note: words(2000), takenAt: moment }),
    ]),
  }),
  output: z.object({ proofId: id }),
  failures: ["job_not_live", "file_missing"],
});

const materials = { name: words(100), amountCents: cents, photoFileId: id };

export const addMaterials = defineAction({
  input: oneQuest.extend({
    item: z.discriminatedUnion("kind", [
      z.object({ kind: z.literal("receipt"), ...materials, receiptFileId: id }),
      z.object({ kind: z.literal("own_materials"), ...materials }),
    ]),
  }),
  output: z.object({ materialsId: id }),
  failures: ["job_not_live", "file_missing", "materials_not_allowed"],
});

/** The poster approves, haggles or says no. After a haggle, the worker answers the new price. */
export const answerMaterials = defineAction({
  input: z.object({
    materialsId: id,
    answer: z.discriminatedUnion("kind", [
      z.object({ kind: z.literal("approve") }),
      z.object({ kind: z.literal("counter"), amountCents: cents }),
      z.object({ kind: z.literal("decline") }),
    ]),
  }),
  output: z.object({ materialsId: id, status: materialsStatus }),
  failures: ["already_answered"],
});

export const answerExtraWork = defineAction({
  input: z.object({ extraWorkId: id, accept: z.boolean() }),
  output: z.object({ extraWorkId: id, status: extraWorkStatus }),
  failures: ["already_answered", "job_not_live"],
});

export const markDone = defineAction({
  input: oneQuest,
  output: questNow,
  failures: ["job_not_live", "proof_missing", "materials_waiting"],
});

export const askForFix = defineAction({
  input: oneQuest.extend({ reason: words(100), note: words(1000) }),
  output: questNow,
  failures: ["proof_not_sent"],
});

export const sendFixPhoto = defineAction({
  input: oneQuest.extend(file),
  output: questNow,
  failures: ["no_fix_asked", "file_missing"],
});

/** Opens a dispute and pauses the pay. */
export const refuseFix = defineAction({
  input: oneQuest.extend({ note: words(1000), photoFileId: id.nullable() }),
  output: z.object({ disputeId: id }),
  failures: ["no_fix_asked", "file_missing"],
});

export const cancelQuest = defineAction({
  input: oneQuest,
  output: questNow.extend({
    /** False inside the last hours before the start, when a cancel can lower the score. */
    wasFree: z.boolean(),
  }),
  failures: ["nothing_to_cancel"],
});
