// On its own, so the list of routes can name it without pulling in the form.
import type { QuestDetails } from "@questing/shared/actions/posting";

/** Extra work a worker said no to. Plain values, so a screen can be opened with them. */
export interface ExtraJob {
  extraWorkId: string;
  description: string;
  addedPayCents: number;
  /** From the quest it was asked on. */
  kind: QuestDetails["kind"];
  jobType: string;
  place: QuestDetails["place"];
}
