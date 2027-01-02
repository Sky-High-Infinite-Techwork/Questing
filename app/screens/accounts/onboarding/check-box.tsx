// Only the picture of a box. What is around it takes the tap.
import { StyleSheet, View } from "react-native";

import { useTheme } from "../../../theme/theme";
import { Icon } from "../../../ui/icon";

export function CheckBox({ isChecked }: { isChecked: boolean }) {
  const { colors } = useTheme();
  return (
    <View
      style={[
        styles.box,
        { borderColor: isChecked ? colors.accent : colors.muted },
        isChecked && { backgroundColor: colors.accent },
      ]}
    >
      {isChecked && <Icon name="check" color={colors.onAccent} size={13} />}
    </View>
  );
}

const styles = StyleSheet.create({
  box: {
    width: 24,
    height: 24,
    borderRadius: 8,
    borderWidth: 1.5,
    alignItems: "center",
    justifyContent: "center",
  },
});
