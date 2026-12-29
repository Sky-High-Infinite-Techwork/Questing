// The buttons that share a row on a card, side by side while their words fit.
import { Pressable, StyleSheet } from "react-native";

import { Text } from "../../theme/text";
import { useTheme } from "../../theme/theme";

interface Props {
  label: string;
  /** Which post it is about, for a screen reader. Several cards can have the same button. */
  about?: string;
  kind?: "main" | "second" | "danger";
  onPress: () => void;
}

export function ChoiceButton({ label, about, kind = "second", onPress }: Props) {
  const { colors } = useTheme();
  const isMain = kind === "main";
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={about === undefined ? label : `${label}, ${about}`}
      onPress={onPress}
      style={({ pressed }) => [
        styles.button,
        {
          backgroundColor: isMain ? colors.primary : colors.surface,
          borderColor: isMain ? colors.primary : colors.line,
          opacity: pressed ? 0.85 : 1,
        },
      ]}
    >
      <Text
        weight="heavy"
        color={isMain ? "onPrimary" : kind === "danger" ? "danger" : "ink"}
        style={styles.label}
      >
        {label}
      </Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  button: {
    flexGrow: 1,
    flexBasis: "28%",
    minHeight: 44,
    alignItems: "center",
    justifyContent: "center",
    paddingVertical: 8,
    paddingHorizontal: 8,
    borderRadius: 14,
    borderWidth: 1,
  },
  label: { textAlign: "center" },
});
