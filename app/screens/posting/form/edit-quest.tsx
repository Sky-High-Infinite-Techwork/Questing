// Changes a quest that is already up. The screen that shows a person their post opens this.
import type { QuestDetails } from "@questing/shared/actions/posting";
import { useState } from "react";

import { useRead, useReads } from "../../../data/use-read";
import { useAction } from "../../../outbox/use-action";
import { useStore } from "../../../store/use-kept";
import { Text } from "../../../theme/text";
import { useToast } from "../../../ui/toast";
import { words } from "../../../ui/words";
import { type Draft, newDraft } from "./draft";
import { FormFrame } from "./form-frame";
import { NewPost } from "./new-post";
import { fromQuest, toQuest } from "./to-quest";

interface Props {
  questId: string;
  quest: QuestDetails;
  /** Offers are waiting, so what people offered on can't change. */
  hasOffers: boolean;
  /** Leaves the form, saved or not. */
  onClose: () => void;
}

export function EditQuest({ questId, quest, hasOffers, onClose }: Props) {
  const { accountId } = useStore();
  const { refresh } = useReads();
  const { run } = useAction("editQuest");
  const toast = useToast();
  const account = useRead("loadMyAccount", {});
  // What they started from. A fresh answer must not change the form under them.
  const [draft] = useState(() =>
    fromQuest(quest, { postKey: newDraft(new Date()).postKey, extraWorkId: null }),
  );
  const [hadOffers, setHadOffers] = useState(false);

  if (!draft)
    return (
      <FormFrame onClose={onClose}>
        <Text accessibilityRole="alert">{words.actionFailed}</Text>
      </FormFrame>
    );

  async function save(changed: Draft) {
    const next = toQuest(changed);
    if (!next) return words.actionFailed;
    const result = await run({ questId, quest: next });
    if (result.ok || result.code !== "no_signal")
      // Either it changed, or what this phone showed was out of date.
      void refresh(["loadMyPost", "listMyPosts", "loadQuest"]);
    if (result.ok) {
      toast("Changes saved");
      onClose();
      return null;
    }
    if (result.code === "offers_waiting") setHadOffers(true);
    return result.code === "no_signal" ? words.actionFailed : result.message;
  }

  const hasNoSignal =
    (account.status === "ready" && account.update === "noSignal") ||
    (account.status === "failed" && account.why === "noSignal");
  return (
    <NewPost
      existing={{ accountId, id: questId, draft, posted: { hasOffers: hasOffers || hadOffers } }}
      online={!hasNoSignal}
      onClose={onClose}
      onSend={save}
    />
  );
}
