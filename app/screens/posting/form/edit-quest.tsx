// Changes a quest that is already up. The screen that shows a person their post opens this.
import type { QuestDetails } from "@questing/shared/actions/posting";
import { useState } from "react";

import { useRead } from "../../../data/use-read";
import { useStore } from "../../../store/use-kept";
import { Text } from "../../../theme/text";
import { words } from "../../../ui/words";
import { type Draft, newDraft } from "./draft";
import { FormFrame } from "./form-frame";
import { NewPost } from "./new-post";
import { useSaveEdit } from "./save-edit";
import { fromQuest } from "./to-quest";

interface Props {
  questId: string;
  quest: QuestDetails;
  /** Offers are waiting, so what people offered on can't change. */
  hasOffers: boolean;
  /** What they already changed on the sheet they came from. */
  changes?: Partial<Draft>;
  /** Leaves the form, saved or not. */
  onClose: () => void;
}

export function EditQuest({ questId, quest, hasOffers, changes, onClose }: Props) {
  const { accountId } = useStore();
  const { save, hadOffers } = useSaveEdit(questId, onClose);
  const account = useRead("loadMyAccount", {});
  // What they started from. A fresh answer must not change the form under them.
  const [draft] = useState(() =>
    fromQuest(quest, { postKey: newDraft(new Date()).postKey, extraWorkId: null }),
  );

  if (!draft)
    return (
      <FormFrame onClose={onClose}>
        <Text accessibilityRole="alert">{words.actionFailed}</Text>
      </FormFrame>
    );

  const hasNoSignal =
    (account.status === "ready" && account.update === "noSignal") ||
    (account.status === "failed" && account.why === "noSignal");
  return (
    <NewPost
      existing={{
        accountId,
        id: questId,
        draft,
        posted: { hasOffers: hasOffers || hadOffers },
        changes,
      }}
      online={!hasNoSignal}
      onClose={onClose}
      onSend={save}
    />
  );
}
