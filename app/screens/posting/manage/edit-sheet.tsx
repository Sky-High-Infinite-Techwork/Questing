// The quick way to change a quest before anyone is booked: its title, pay and time. Everything else
// is one tap further, in the whole form.
import type { QuestDetails } from "@questing/shared/actions/posting";
import { useState } from "react";
import { View } from "react-native";

import { Text } from "../../../theme/text";
import { Button } from "../../../ui/button";
import { Field } from "../../../ui/field";
import { Sheet } from "../../../ui/sheet";
import { words } from "../../../ui/words";
import { type Draft, hasSupportedChoices, newDraft } from "../form/draft";
import { hasStartPassed, jobDays, startPassedWords } from "../form/job-days";
import { Pay, validPay } from "../form/job-fields";
import { keepLocked } from "../form/locks";
import { useSaveEdit } from "../form/save-edit";
import { fromQuest } from "../form/to-quest";
import { When } from "../form/when-place";
import { EditRow } from "./card";

interface Props {
  questId: string;
  /** Read once, as it opens. A fresh answer must not change what someone is typing over. */
  quest: QuestDetails;
  waitingOffers: number;
  /** It opened because the time passed, so the old time won't do. */
  needsNewTime: boolean;
  isOnline: boolean;
  isOpen: boolean;
  onClose: () => void;
  /** Opens the whole form with what they changed here. */
  onMore: (changes: Partial<Draft>) => void;
}

export function EditSheet({ questId, quest, isOpen, waitingOffers, onClose, ...rest }: Props) {
  const [first] = useState(() => {
    const draft = fromQuest(quest, { postKey: newDraft(new Date()).postKey, extraWorkId: null });
    return draft && hasSupportedChoices(draft) ? draft : null;
  });
  const { save, isSaving, hadOffers } = useSaveEdit(questId, onClose);
  const about = ["You can change almost anything until you pick someone."];
  if (waitingOffers === 1) about.push("The person who offered is told.");
  if (waitingOffers > 1) about.push(`The ${String(waitingOffers)} people who offered are told.`);
  if (quest.kind === "help") about.push("A help request has no pay.");

  return (
    <Sheet
      isOpen={isOpen}
      title="Edit quest"
      about={about.join(" ")}
      onClose={() => {
        // What went wrong shows here, so it stays until there is an answer.
        if (!isSaving) onClose();
      }}
    >
      {first ? (
        <Fields
          first={first}
          hasOffers={waitingOffers > 0 || hadOffers}
          isSaving={isSaving}
          onSave={save}
          {...rest}
        />
      ) : (
        <Text accessibilityRole="alert">{words.actionFailed}</Text>
      )}
    </Sheet>
  );
}

interface FieldsProps extends Pick<Props, "needsNewTime" | "isOnline" | "onMore"> {
  /** The quest as it is up now. */
  first: Draft;
  hasOffers: boolean;
  isSaving: boolean;
  onSave: (draft: Draft) => Promise<string | null>;
}

function Fields({
  first,
  hasOffers,
  needsNewTime,
  isOnline,
  isSaving,
  onSave,
  onMore,
}: FieldsProps) {
  const [changes, setChanges] = useState<Partial<Draft>>(() =>
    // The same hours tomorrow, so picking a new time can be one tap.
    needsNewTime && hasStartPassed(first, null) ? { day: jobDays(new Date()).tomorrow } : {},
  );
  const [problem, setProblem] = useState("");
  const [timeProblem, setTimeProblem] = useState("");
  const lock = { first, hasOffers };
  const draft = keepLocked({ ...first, ...changes }, lock);
  const hasTitle = draft.title.trim() !== "";

  function change(patch: Partial<Draft>) {
    setProblem("");
    setTimeProblem("");
    setChanges((before) => ({ ...before, ...patch }));
  }

  async function save() {
    if (!hasTitle || !validPay(draft)) return;
    if (hasStartPassed(draft, needsNewTime ? null : first)) {
      setTimeProblem(startPassedWords);
      return;
    }
    setProblem("");
    setProblem((await onSave(draft)) ?? "");
  }

  return (
    <View style={{ gap: 14 }}>
      <Field
        label="What needs doing"
        value={draft.title}
        maxLength={80}
        onChangeText={(title) => {
          change({ title });
        }}
        problem={hasTitle ? undefined : "Add a short title first"}
      />
      {draft.kind === "paid" && (
        <Pay draft={draft} posted={lock} onChange={change} onLocked={setProblem} />
      )}
      <When draft={draft} onChange={change} />
      <Problem words={timeProblem} />
      <EditRow
        title="Change something else"
        about="The details, the place, the proof and more"
        onPress={() => {
          if (!isSaving) onMore(changes);
        }}
      />
      <Problem words={problem} />
      <Button
        label="Save changes"
        isReady={hasTitle && validPay(draft)}
        isBusy={isSaving}
        onPress={() => void save()}
        {...(!isOnline && { note: words.needsSignal })}
      />
    </View>
  );
}

export function Problem({ words: said }: { words: string }) {
  if (!said) return null;
  return (
    <Text color="danger" accessibilityRole="alert" accessibilityLiveRegion="polite">
      {said}
    </Text>
  );
}
