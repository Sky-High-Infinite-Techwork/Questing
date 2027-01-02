// The boxes Your post is made of.
import type { ReactNode } from "react";
import { Pressable, StyleSheet, View } from "react-native";

import { Text } from "../../../theme/text";
import { useTheme } from "../../../theme/theme";
import { Icon, type IconName } from "../../../ui/icon";

interface CardProps {
  title: string;
  color: "accentText" | "good" | "help" | "danger";
  icon: IconName;
  /** One can have its own icon. */
  lines?: readonly (string | { words: string; icon: IconName })[];
  /** Under the lines, such as what happens next. */
  about?: string | undefined;
  /** Draws its edge in the color too, for news. */
  hasOutline?: boolean;
  children?: ReactNode;
}

export function Card(props: CardProps) {
  const { title, color, icon, lines = [], about, hasOutline = false, children } = props;
  const { colors } = useTheme();
  return (
    <View
      style={[
        styles.card,
        {
          backgroundColor: colors.surfaceSoft,
          borderColor: hasOutline ? colors[color] : colors.line,
        },
        hasOutline && styles.outline,
      ]}
    >
      <Text kind="label" weight="heavy" color={color} accessibilityRole="header">
        {title}
      </Text>
      {lines.map((line) => {
        const shown = typeof line === "string" ? { words: line, icon } : line;
        return (
          <View key={shown.words} style={styles.line}>
            <View style={styles.icon}>
              <Icon name={shown.icon} color={colors[color]} size={15} />
            </View>
            <Text weight="semibold" style={styles.words}>
              {shown.words}
            </Text>
          </View>
        );
      })}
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
  outline: { borderWidth: 1.5 },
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
