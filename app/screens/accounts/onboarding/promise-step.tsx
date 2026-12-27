// The five things everyone on Questing agrees to.
import { useState } from "react";
import { Pressable, StyleSheet, View } from "react-native";

import { Text } from "../../../theme/text";
import { useTheme } from "../../../theme/theme";
import { NEW_STEPS, type Notice, StepFrame } from "../signup/step-frame";
import { CheckBox } from "./check-box";

const PROMISES = [
  { title: "I’m 18 or older", about: "Questing is for adults only." },
  {
    title: "I’ll keep my word",
    about:
      "Show up on time, do the work we agreed on, and confirm and pay when it’s done. If plans change, I’ll say so early.",
  },
  {
    title: "I’ll keep chats in the app",
    about: "That way there’s a record if something goes wrong.",
  },
  {
    title: "I’ll treat people with respect",
    about: "Kind, honest and safe, even when things go wrong.",
  },
  {
    title: "I know when Questing can step in",
    about: "We can only help with a dispute when the job’s chat and payment stay in the app.",
  },
];

interface Props {
  /** The titles checked so far. */
  promised: string[];
  onChange: (promised: string[]) => void;
  onBack: () => void;
  onNext: () => void;
}

export function PromiseStep({ promised, onChange, onBack, onNext }: Props) {
  const { colors } = useTheme();
  const [notice, setNotice] = useState<Notice | null>(null);
  const isReady = PROMISES.every(({ title }) => promised.includes(title));
  return (
    <StepFrame
      at={6}
      of={NEW_STEPS}
      title="The Questing promise"
      about="A few things everyone agrees to. It’s what keeps this a good place to work."
      notice={notice}
      onBack={onBack}
      gap={14}
      button={{
        label: "Continue",
        isReady,
        onPress: () => {
          if (isReady) onNext();
          else setNotice({ words: "Check each one to continue", isProblem: true });
        },
      }}
    >
      <View
        style={[
          styles.card,
          { backgroundColor: colors.surface, boxShadow: colors.cardShadow },
          colors.cardGradient !== undefined && { backgroundImage: colors.cardGradient },
        ]}
      >
        {PROMISES.map(({ title, about }, place) => {
          const isChecked = promised.includes(title);
          return (
            <Pressable
              key={title}
              accessibilityRole="checkbox"
              accessibilityLabel={title}
              accessibilityHint={about}
              accessibilityState={{ checked: isChecked }}
              onPress={() => {
                setNotice(null);
                onChange(
                  isChecked ? promised.filter((other) => other !== title) : [...promised, title],
                );
              }}
              style={[
                styles.promise,
                place > 0 && { borderTopWidth: 1, borderTopColor: colors.line },
              ]}
            >
              <CheckBox isChecked={isChecked} />
              <View style={styles.words}>
                <Text kind="label" weight="heavy">
                  {title}
                </Text>
                <Text kind="small" color="muted">
                  {about}
                </Text>
              </View>
            </Pressable>
          );
        })}
      </View>
    </StepFrame>
  );
}

const styles = StyleSheet.create({
  card: { borderRadius: 24, paddingHorizontal: 16 },
  promise: { flexDirection: "row", alignItems: "flex-start", gap: 12, paddingVertical: 14 },
  words: { flex: 1, gap: 2 },
});
