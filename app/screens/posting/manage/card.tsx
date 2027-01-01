// The boxes Your post is made of.
import type { ReactNode } from "react";
import { Pressable, StyleSheet, View } from "react-native";

import { Text } from "../../../theme/text";
import { useTheme } from "../../../theme/theme";
import { Icon, type IconName } from "../../../ui/icon";

interface CardProps {
  title: string;
  color: "accentText" | "help" | "danger";
  icon: IconName;
  lines?: readonly string[];
  /** Under the lines, such as what happens next. */
  about?: string | undefined;
  children?: ReactNode;
}

export function Card({ title, color, icon, lines = [], about, children }: CardProps) {
  const { colors } = useTheme();
  return (
    <View style={[styles.card, { backgroundColor: colors.surfaceSoft, borderColor: colors.line }]}>
      <Text kind="label" weight="heavy" color={color} accessibilityRole="header">
        {title}
      </Text>
      {lines.map((line) => (
        <View key={line} style={styles.line}>
          <View style={styles.icon}>
            <Icon name={icon} color={colors[color]} size={15} />
          </View>
          <Text weight="semibold" style={styles.words}>
            {line}
          </Text>
        </View>
      ))}
      {about !== undefined && (
        <Text kind="small" color="muted">
          {about}
        </Text>
      )}
      {children}
    </View>
  );
}

interface RowProps {
  title: string;
  about: string;
  onPress: () => void;
}

/** Opens somewhere to change something. */
export function EditRow({ title, about, onPress }: RowProps) {
  const { colors } = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={title}
      accessibilityHint={about}
      onPress={onPress}
      style={({ pressed }) => [
        styles.row,
        {
          backgroundColor: colors.surfaceSoft,
          borderColor: colors.line,
          opacity: pressed ? 0.7 : 1,
        },
      ]}
    >
      <Icon name="pen" color={colors.accentText} size={20} />
      <View style={styles.rowWords}>
        <Text kind="label">{title}</Text>
        <Text kind="small" color="muted">
          {about}
        </Text>
      </View>
      <Icon name="right" color={colors.muted} size={18} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  card: { borderWidth: 1, borderRadius: 18, padding: 16, gap: 8 },
  line: { flexDirection: "row", gap: 8 },
  icon: { paddingTop: 3 },
  words: { flex: 1 },
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: 14,
    minHeight: 64,
    paddingVertical: 12,
    paddingHorizontal: 16,
    borderWidth: 1,
    borderRadius: 18,
  },
  rowWords: { flex: 1, gap: 2 },
});
