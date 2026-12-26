// The buttons on the sign-up screens: the big one, and a quieter one beside it.
import { Pressable, StyleSheet } from "react-native";

import { Text } from "../../../theme/text";
import { useTheme } from "../../../theme/theme";

interface Props {
  label: string;
  onPress: () => void;
  /** False dims it while something is missing. It still answers a tap, to say what. */
  isReady?: boolean;
  isBusy?: boolean;
}

export function MainButton({ label, onPress, isReady = true, isBusy = false }: Props) {
  const { colors } = useTheme();
  const isBright = isReady && !isBusy;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ busy: isBusy }}
      onPress={onPress}
      style={({ pressed }) => [
        styles.button,
        {
          backgroundColor: isBright ? colors.primary : colors.disabled,
          opacity: pressed ? 0.85 : 1,
        },
      ]}
    >
      <Text kind="button" color={isBright ? "onPrimary" : "muted"}>
        {label}
      </Text>
    </Pressable>
  );
}

export function SecondButton({ label, onPress }: { label: string; onPress: () => void }) {
  const { colors } = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      style={[styles.second, { backgroundColor: colors.surface, borderColor: colors.line }]}
    >
      <Text kind="label">{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  button: {
    minHeight: 56,
    borderRadius: 18,
    paddingHorizontal: 16,
    paddingVertical: 8,
    alignItems: "center",
    justifyContent: "center",
  },
  second: {
    minHeight: 48,
    borderRadius: 16,
    borderWidth: 1,
    paddingHorizontal: 16,
    alignItems: "center",
    justifyContent: "center",
  },
});
