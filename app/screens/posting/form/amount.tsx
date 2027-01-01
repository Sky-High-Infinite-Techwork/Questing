// Whole dollars, typed or stepped up and down.
import { Pressable, StyleSheet, View } from "react-native";

import { Text } from "../../../theme/text";
import { useTheme } from "../../../theme/theme";
import { Field } from "../../../ui/field";

interface Props {
  /** What the buttons change, such as "pay". */
  what: string;
  label: string;
  /** Goes in front of the number. */
  start?: string;
  value: string;
  onChange: (value: string) => void;
  /** In dollars. */
  least: number;
  step: number;
  /** Set when the number isn't one that can be sent. */
  problem: string | undefined;
}

/** The buttons stop here. A bigger number can still be typed. */
const MOST_BY_BUTTON = 2000;

export function Amount({ what, label, start = "$", value, onChange, least, step, problem }: Props) {
  const { colors } = useTheme();
  const amount = Number(value);
  function adjust(up: boolean) {
    const disabled = problem !== undefined || (up ? amount >= MOST_BY_BUTTON : amount <= least);
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={up ? `Increase ${what}` : `Decrease ${what}`}
        disabled={disabled}
        accessibilityState={{ disabled }}
        style={[styles.button, { backgroundColor: colors.surfaceSoft }]}
        onPress={() => {
          onChange(
            String(up ? Math.min(MOST_BY_BUTTON, amount + step) : Math.max(least, amount - step)),
          );
        }}
      >
        <Text kind="heading" color={disabled ? "muted" : "ink"}>
          {up ? "+" : "−"}
        </Text>
      </Pressable>
    );
  }
  return (
    <View style={styles.row}>
      {adjust(false)}
      <View style={styles.box}>
        <Field
          label={label}
          start={start}
          value={value}
          keyboardType="number-pad"
          onChangeText={onChange}
          problem={problem}
        />
      </View>
      {adjust(true)}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: "row", alignItems: "center", gap: 8 },
  box: { flex: 1 },
  button: {
    minWidth: 48,
    minHeight: 48,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: 16,
  },
});
