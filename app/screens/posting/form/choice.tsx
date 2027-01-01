// One of a few answers to pick from in the form.
import { Pressable } from "react-native";

import { Text } from "../../../theme/text";
import { useTheme } from "../../../theme/theme";

/** A locked one is dimmed but isn't off, because a tap still says why. */
export function choice(label: string, selected: boolean, onPress: () => void, isLocked = false) {
  return (
    <Choice key={label} label={label} selected={selected} isLocked={isLocked} onPress={onPress} />
  );
}

function Choice({
  label,
  selected,
  isLocked,
  onPress,
}: {
  label: string;
  selected: boolean;
  isLocked: boolean;
  onPress: () => void;
}) {
  const { colors } = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected }}
      onPress={onPress}
      style={{
        minHeight: 48,
        justifyContent: "center",
        paddingHorizontal: 14,
        borderRadius: 16,
        borderWidth: 1,
        borderColor: selected ? colors.accent : colors.line,
        backgroundColor: selected ? colors.accentSoft : colors.surface,
        opacity: isLocked ? 0.55 : 1,
      }}
    >
      <Text color={selected ? "accentText" : "ink"} weight="semibold">
        {label}
      </Text>
    </Pressable>
  );
}
