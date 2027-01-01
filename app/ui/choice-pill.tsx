// One choice out of a few short ones, such as a town. Put them in a View with the radiogroup role.
import { Pressable, StyleSheet } from "react-native";

import { Text } from "../theme/text";
import { useTheme } from "../theme/theme";
import { PickedMark } from "./picked-mark";

interface Props {
  label: string;
  isPicked: boolean;
  onPress: () => void;
}

export function ChoicePill({ label, isPicked, onPress }: Props) {
  const { colors } = useTheme();
  return (
    <Pressable
      accessibilityRole="radio"
      accessibilityState={{ checked: isPicked }}
      onPress={onPress}
      style={[
        styles.pill,
        {
          backgroundColor: isPicked ? colors.accentSoft : colors.surface,
          borderColor: isPicked ? colors.accent : colors.line,
        },
      ]}
    >
      <Text weight="bold" color={isPicked ? "accentText" : "ink"}>
        {label}
      </Text>
      {isPicked && <PickedMark />}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  pill: {
    minHeight: 44,
    paddingHorizontal: 14,
    borderRadius: 22,
    borderWidth: 1,
    justifyContent: "center",
  },
});
