// Asks for location and notifications. A person can say no to both and still use Questing.
import { type ReactNode, useRef, useState } from "react";
import { Pressable, StyleSheet, View } from "react-native";

import { TabIcon } from "../../../shell/tab-icons";
import { Text } from "../../../theme/text";
import { useTheme } from "../../../theme/theme";
import { PickedMark } from "../../../ui/picked-mark";
import { NEW_STEPS, type Notice, StepFrame } from "../signup/step-frame";
import { Picture } from "./pictures";

/** Shows the phone's own question and gives back the answer. It must not reject. */
type AskPhone = () => Promise<boolean>;

export interface AskPermission {
  location: AskPhone;
  notifications: AskPhone;
}

/** Null until the person chooses. */
export type Allowed = Record<keyof AskPermission, boolean | null>;

interface Props {
  ask: AskPermission;
  allowed: Allowed;
  onChange: (change: Partial<Allowed>) => void;
  onBack: () => void;
  /** Gives back what went wrong, or null once it is done. It must not reject. */
  onNext: () => Promise<Notice | null>;
}

export function PermissionsStep({ ask, allowed, onChange, onBack, onNext }: Props) {
  const { colors } = useTheme();
  const [notice, setNotice] = useState<Notice | null>(null);
  const [isSending, setIsSending] = useState(false);
  // State changes a moment after a tap. This stops a fast second tap from doing it twice.
  const isBusy = useRef(false);
  const isReady = allowed.location !== null && allowed.notifications !== null;

  async function once(work: () => Promise<void>) {
    if (isBusy.current) return;
    isBusy.current = true;
    setNotice(null);
    await work();
    isBusy.current = false;
  }

  function finish() {
    return once(async () => {
      if (!isReady) {
        setNotice({ words: "Choose Allow or Not now for each", isProblem: true });
        return;
      }
      setIsSending(true);
      setNotice(await onNext());
      setIsSending(false);
    });
  }

  function answer(what: keyof AskPermission, isAllowed: boolean) {
    return once(async () => {
      onChange({ [what]: isAllowed && (await ask[what]()) });
    });
  }

  return (
    <StepFrame
      at={NEW_STEPS}
      of={NEW_STEPS}
      title="Two quick permissions"
      about="Both make Questing work better. You can change them in your phone’s settings."
      notice={notice}
      gap={14}
      onBack={() => {
        if (!isBusy.current) onBack();
      }}
      button={{
        label: isSending ? "Saving…" : "Continue",
        isReady,
        isBusy: isSending,
        onPress: () => void finish(),
      }}
    >
      <Permission
        name="Location"
        about="Shows quests near you and checks you in on site. Only while you use the app."
        picture={<TabIcon name="Map" color={colors.accentText} size={19} />}
        answer={allowed.location}
        onAnswer={(isAllowed) => void answer("location", isAllowed)}
      />
      <Permission
        name="Notifications"
        about="Offers, messages, and when your pay is on the way."
        picture={<Picture name="bell" color={colors.accentText} size={19} />}
        answer={allowed.notifications}
        onAnswer={(isAllowed) => void answer("notifications", isAllowed)}
      />
    </StepFrame>
  );
}

interface PermissionProps {
  name: string;
  about: string;
  picture: ReactNode;
  answer: boolean | null;
  onAnswer: (isAllowed: boolean) => void;
}

function Permission({ name, about, picture, answer, onAnswer }: PermissionProps) {
  const { colors } = useTheme();
  const allowed = { fill: colors.accent, edge: colors.accent, words: "onAccent" } as const;
  const refused = { fill: colors.surfaceSoft, edge: colors.ink, words: "ink" } as const;
  const open = {
    fill: colors.surface,
    edge: colors.line,
  } as const;

  function choice(isAllowed: boolean) {
    const isPicked = answer === isAllowed;
    const label = isAllowed ? "Allow" : "Not now";
    const look = !isPicked
      ? ({ ...open, words: isAllowed ? "ink" : "muted" } as const)
      : isAllowed
        ? allowed
        : refused;
    return (
      <Pressable
        accessibilityRole="radio"
        accessibilityLabel={`${label}, ${name}`}
        accessibilityState={{ checked: isPicked }}
        onPress={() => {
          onAnswer(isAllowed);
        }}
        style={[styles.choice, { backgroundColor: look.fill, borderColor: look.edge }]}
      >
        <Text weight={isAllowed ? "heavy" : "bold"} color={look.words}>
          {label}
        </Text>
        {isPicked && <PickedMark />}
      </Pressable>
    );
  }

  return (
    <View
      style={[
        styles.card,
        { backgroundColor: colors.surface, boxShadow: colors.cardShadow },
        colors.cardGradient !== undefined && { backgroundImage: colors.cardGradient },
      ]}
    >
      <View style={styles.top}>
        <View style={[styles.picture, { backgroundColor: colors.accentSoft }]}>{picture}</View>
        <View style={styles.words}>
          <Text kind="button" accessibilityRole="header">
            {name}
          </Text>
          <Text kind="small" color="muted">
            {about}
          </Text>
        </View>
      </View>
      <View accessibilityRole="radiogroup" accessibilityLabel={name} style={styles.choices}>
        {choice(false)}
        {choice(true)}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  card: { borderRadius: 24, padding: 16, gap: 12 },
  top: { flexDirection: "row", alignItems: "flex-start", gap: 12 },
  picture: {
    width: 40,
    height: 40,
    borderRadius: 12,
    alignItems: "center",
    justifyContent: "center",
  },
  words: { flex: 1, gap: 2 },
  choices: { flexDirection: "row", gap: 8 },
  choice: {
    flex: 1,
    minHeight: 44,
    borderRadius: 14,
    borderWidth: 1.5,
    alignItems: "center",
    justifyContent: "center",
  },
});
