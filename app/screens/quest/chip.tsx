// A small rounded label, such as "Paid job".
import { StyleSheet, View } from "react-native";

import { Text } from "../../theme/text";
import { useTheme } from "../../theme/theme";
import { Icon, type IconName } from "./icons";

interface ChipProps {
  color: "accentText" | "care" | "good" | "muted";
  back: "accentSoft" | "careSoft" | "goodSoft" | "surface";
  icon?: IconName;
  children: string;
}

export function Chip({ color, back, icon, children }: ChipProps) {
  const { colors } = useTheme();
  return (
    <View style={[styles.chip, { backgroundColor: colors[back] }]}>
      {icon && <Icon name={icon} color={colors[color]} size={14} />}
      <Text kind="small" weight="bold" color={color} style={styles.shrink}>
        {children}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  chip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingVertical: 6,
    paddingHorizontal: 12,
    borderRadius: 999,
  },
  shrink: { flexShrink: 1 },
});
