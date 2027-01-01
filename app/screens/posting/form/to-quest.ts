// Turns the form's answers into the quest the server takes, and a saved quest back into answers.
import type { QuestDetails } from "@questing/shared/actions/posting";
import { isJobType } from "@questing/shared/job-types";
import { claimRanges } from "@questing/shared/posting-limits";

import { newOptions, optionsToSend } from "../options/options";
import { type Draft, newDraft, readDraft } from "./draft";
import { jobInstants, jobTimes } from "./job-days";

/** Null until there is a kind of work and a place. */
export function toQuest(draft: Draft): QuestDetails | null {
  const { kind, jobType, place, hiringMode, allowClaims, claimRange } = draft;
  if (!jobType || !place) return null;
  const { counterOffersAllowed, ...options } = optionsToSend(draft.options, {
    jobType,
    kind,
    hiringMode,
  });
  const quest = {
    title: draft.title.trim(),
    description: draft.description.trim(),
    jobType,
    ...jobInstants(draft),
    place,
    hiring:
      hiringMode === "apply"
        ? { mode: hiringMode, counterOffersAllowed }
        : { mode: hiringMode, claimRangeMinutes: allowClaims ? claimRange : null },
    audience: draft.audience,
    repeats: draft.repeats,
    ...options,
  };
  if (kind === "help") return { kind, ...quest };
  const { payUnit } = draft;
  const pay = payUnit === "job" ? draft.jobPay : draft.hourPay;
  return { kind, payUnit, payCents: Math.round(Number(pay) * 100), ...quest };
}

/** Null when this app can't show all of it. */
export function fromQuest(
  quest: QuestDetails,
  { postKey, extraWorkId }: Pick<Draft, "postKey" | "extraWorkId">,
): Draft | null {
  if (!isJobType(quest.jobType)) return null;
  const { hiring, materials } = quest;
  const isPaid = quest.kind === "paid";
  const range = hiring.mode === "first_come" ? hiring.claimRangeMinutes : null;
  // A choice that is hidden for this quest starts as it does on a new one.
  const fresh = newDraft(new Date());
  const pay = isPaid ? String(quest.payCents / 100) : "";
  return readDraft({
    ...fresh,
    postKey,
    extraWorkId,
    title: quest.title,
    description: quest.description,
    jobType: quest.jobType,
    suggestedType: false,
    kind: quest.kind,
    ...(isPaid && {
      payUnit: quest.payUnit,
      ...(quest.payUnit === "job" ? { jobPay: pay } : { hourPay: pay }),
    }),
    ...jobTimes(quest),
    place: quest.place,
    audience: quest.audience,
    repeats: quest.repeats,
    hiringMode: hiring.mode,
    allowClaims: hiring.mode === "apply" || range !== null,
    claimRange: claimRanges.find((minutes) => minutes === range) ?? fresh.claimRange,
    options: {
      proof: quest.proof,
      counterOffersAllowed:
        isPaid && hiring.mode === "apply"
          ? hiring.counterOffersAllowed
          : newOptions.counterOffersAllowed,
      needsCheck: quest.needsCheck,
      materials,
      workerMaterialsAllowed:
        materials === "none" ? newOptions.workerMaterialsAllowed : quest.workerMaterialsAllowed,
      tools: quest.tools,
      dontShowcase: quest.dontShowcase,
    },
  });
}
