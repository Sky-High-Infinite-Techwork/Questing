// The row that the red row and the end of the account page are made of.
import { Pressable, StyleSheet, View } from "react-native";

import { Text } from "../../../theme/text";
import { useTheme } from "../../../theme/theme";
import { StandingIcon, type StandingIconName } from "./icons";

interface RowProps {
  icon: StandingIconName;
  label: string;
  /** A line under the label. */
  about?: string;
  isDanger?: boolean;
  onPress: () => void;
}

export function Row({ icon, label, about, isDanger = false, onPress }: RowProps) {
  const { colors } = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      style={({ pressed }) => [styles.row, { opacity: pressed ? 0.85 : 1 }]}
    >
      <StandingIcon name={icon} color={isDanger ? colors.danger : colors.accentText} size={20} />
      <View style={styles.rowWords}>
        <Text kind="label" color={isDanger ? "danger" : "ink"}>
          {label}
        </Text>
        {about !== undefined && (
          <Text kind="small" color="muted">
            {about}
          </Text>
        )}
      </View>
      <StandingIcon name="right" color={colors.muted} size={18} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: "row", alignItems: "center", gap: 12, minHeight: 56, paddingVertical: 10 },
  rowWords: { flex: 1, gap: 2 },
});
