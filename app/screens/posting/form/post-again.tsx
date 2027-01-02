// Posts a quest again that ended with nobody booked: a new post with everything copied, for
// tomorrow at the same hours. The old one stays as it is.
import type { QuestDetails } from "@questing/shared/actions/posting";
import { randomUUID } from "expo-crypto";
import { type ReactNode, useState } from "react";

import { useRead } from "../../../data/use-read";
import { Text } from "../../../theme/text";
import { SkeletonRows } from "../../../ui/skeleton";
import { LoadProblem } from "../../../ui/states";
import { StatusLine } from "../../../ui/status-line";
import { words } from "../../../ui/words";
import type { Draft } from "./draft";
import { FormFrame } from "./form-frame";
import { jobDays } from "./job-days";
import { fromQuest } from "./to-quest";

interface Props {
  questId: string;
  onClose: () => void;
  /** The form, once there are answers to open it with. */
  children: (draft: Draft) => ReactNode;
}

export function PostAgain({ questId, onClose, children }: Props) {
  const read = useRead("loadMyPost", { questId });
  // Made once, so a quiet refresh can't change the form under someone typing.
  const [draft, setDraft] = useState<Draft | null>();
  if (draft === undefined && read.status === "ready") {
    setDraft(againDraft(read.data.quest, new Date()));
  }
  if (draft) return children(draft);

  let shown: ReactNode = null;
  if (draft === null) shown = <Text accessibilityRole="alert">{words.actionFailed}</Text>;
  else if (read.status === "loading") shown = <SkeletonRows label="Loading your post" count={3} />;
  else if (read.status === "gone")
    shown = <Text accessibilityRole="alert">This quest is no longer up.</Text>;
  else if (read.status === "failed")
    shown =
      read.why === "noSignal" ? (
        <StatusLine status="noSignal" own={words.needsSignal} />
      ) : (
        <LoadProblem what="your post" onRetry={read.onPull} />
      );
  return <FormFrame onClose={onClose}>{shown}</FormFrame>;
}

/** Null when this app can't show all of the quest. */
export function againDraft(quest: QuestDetails, now: Date): Draft | null {
  const draft = fromQuest(quest, { postKey: randomUUID(), extraWorkId: null });
  return draft && { ...draft, day: jobDays(now).tomorrow };
}
