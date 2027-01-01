// Saves a change to a quest that is already up, from the short sheet or from the whole form.
import { useState } from "react";

import { useReads } from "../../../data/use-read";
import { useAction } from "../../../outbox/use-action";
import { useToast } from "../../../ui/toast";
import { words } from "../../../ui/words";
import type { Draft } from "./draft";
import { toQuest } from "./to-quest";

export function useSaveEdit(questId: string, onSaved: () => void) {
  const { refresh } = useReads();
  const { run, isSending } = useAction("editQuest");
  const toast = useToast();
  const [hadOffers, setHadOffers] = useState(false);

  /** Null once it is saved. Otherwise what to tell the person. Never rejects. */
  async function save(changed: Draft): Promise<string | null> {
    const quest = toQuest(changed);
    if (!quest) return words.actionFailed;
    const result = await run({ questId, quest });
    if (result.ok || result.code !== "no_signal")
      // Either it changed, or what this phone showed was out of date.
      void refresh(["loadMyPost", "listMyPosts", "loadQuest"]);
    if (result.ok) {
      toast("Changes saved");
      onSaved();
      return null;
    }
    if (result.code === "offers_waiting") setHadOffers(true);
    return result.code === "no_signal" ? words.actionFailed : result.message;
  }

  /** `hadOffers` turns true when a save finds an offer this phone hadn't heard of. */
  return { save, isSaving: isSending, hadOffers };
}
