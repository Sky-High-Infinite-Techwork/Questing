// The check on a choice that is picked, for choices with no picture that a check could replace.
import { StyleSheet, View } from "react-native";

import { useTheme } from "../theme/theme";
import { Icon } from "./icon";

/**
 * Goes inside the choice and sits over its top corner. It takes no room, so nothing moves when it
 * shows. What is around it says that it is picked to a screen reader.
 */
export function PickedMark() {
  const { colors } = useTheme();
  return (
    <View
      pointerEvents="none"
      style={[styles.mark, { backgroundColor: colors.accent, borderColor: colors.surface }]}
    >
      <Icon name="check" color={colors.onAccent} size={12} />
    </View>
  );
}

const styles = StyleSheet.create({
  // Kept to the corner, so it never covers the words, also at the largest text.
  mark: {
    position: "absolute",
    top: -8,
    right: -6,
    width: 20,
    height: 20,
    borderRadius: 10,
    borderWidth: 2,
    alignItems: "center",
    justifyContent: "center",
  },
});
