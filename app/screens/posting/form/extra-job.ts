// Extra work a worker said no to, as the start of a quest of its own.
import { isJobType } from "@questing/shared/job-types";
import { payLimits } from "@questing/shared/posting-limits";

import { type Draft, newDraft } from "./draft";
import type { ExtraJob } from "./extra-job-facts";
import { suggestions } from "./job-fields";

const LONGEST_TITLE = 80;

/** As many whole words as a title holds. */
function shortTitle(words: string): string {
  const line = words.trim().replace(/\s+/g, " ");
  if (line.length <= LONGEST_TITLE) return line;
  const cut = line.slice(0, LONGEST_TITLE);
  const lastSpace = cut.lastIndexOf(" ");
  // A word that runs past the end is left out, unless it is the only one.
  return line[LONGEST_TITLE] === " " || lastSpace <= 0 ? cut.trim() : cut.slice(0, lastSpace);
}

export function extraJobDraft(extra: ExtraJob, now: Date): Draft {
  const { description, addedPayCents, jobType } = extra;
  const title = shortTitle(description);
  const suggested = suggestions(title)[0];
  return {
    ...newDraft(now),
    title,
    // Nothing they wrote is lost when the title can't hold it all.
    description: title === description.trim() ? "" : description.trim(),
    jobType: suggested ?? (isJobType(jobType) ? jobType : null),
    suggestedType: suggested !== undefined,
    kind: extra.kind,
    jobPay: String(Math.max(payLimits.job.least, addedPayCents) / 100),
    place: extra.place,
    extraWorkId: extra.extraWorkId,
  };
}
