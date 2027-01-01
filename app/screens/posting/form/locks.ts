// What can't change on a quest that is already up. The server checks the same rules in
// server/src/posting/edit.ts, so these only save a person a wasted try.
import { needsCheck } from "../options/options";
import { useToast } from "../../../ui/toast";
import type { Draft } from "./draft";
import { choice } from "./choice";

export interface PostedQuest {
  /** The quest as it is up now. */
  first: Draft;
  /** Someone's offer is waiting, so what they offered on stays. */
  hasOffers: boolean;
}

export const lockWords = {
  kind: "A paid job and a help request can’t trade places. Post a new quest instead.",
  firstCome:
    "This stays first come, first served. To change it, cancel this quest and post a new one.",
  offers: "People have already offered on this. Post a new quest to change that.",
} as const;

function checks({ options, jobType, kind, hiringMode }: Draft) {
  return jobType !== null && needsCheck(options, { jobType, kind, hiringMode });
}

/** Puts back every answer that can't change. An offer can arrive while someone is still editing. */
export function keepLocked(draft: Draft, { first, hasOffers }: PostedQuest): Draft {
  const kept = { ...draft, kind: first.kind };
  if (first.hiringMode === "first_come") kept.hiringMode = "first_come";
  if (!hasOffers) return kept;
  const wasChecked = checks(first);
  const options = { ...kept.options, needsCheck: wasChecked };
  const same = { ...kept, payUnit: first.payUnit, hiringMode: first.hiringMode, options };
  // A kind of work that always needs a check would ask one of people who offered without it.
  return checks(same) === wasChecked ? same : { ...same, jobType: first.jobType };
}

/** Null when the change is fine. */
function whyLocked(draft: Draft, patch: Partial<Draft>, posted: PostedQuest | null) {
  if (!posted) return null;
  const wanted = { ...draft, ...patch };
  const kept = keepLocked(wanted, posted);
  if (kept.kind !== wanted.kind) return lockWords.kind;
  if (kept.hiringMode !== wanted.hiringMode)
    return posted.first.hiringMode === "first_come" ? lockWords.firstCome : lockWords.offers;
  const isSame = kept.payUnit === wanted.payUnit && kept.jobType === wanted.jobType;
  return isSame ? null : lockWords.offers;
}

interface Form {
  draft: Draft;
  onChange: (patch: Partial<Draft>) => void;
  posted: PostedQuest | null;
  /** Says why it can't change. Without it a toast does, which a sheet would cover. */
  onLocked?: ((why: string) => void) | undefined;
}

/** Draws a choice that makes one change, or says why it can't. */
export function useLockedChoice({ draft, onChange, posted, onLocked }: Form) {
  const toast = useToast();
  return (label: string, selected: boolean, patch: Partial<Draft>, onPicked?: () => void) => {
    const why = whyLocked(draft, patch, posted);
    const pick = () => {
      if (why) {
        if (onLocked) onLocked(why);
        else toast(why, "heads up");
        return;
      }
      onChange(patch);
      onPicked?.();
    };
    return choice(label, selected, pick, why !== null);
  };
}
