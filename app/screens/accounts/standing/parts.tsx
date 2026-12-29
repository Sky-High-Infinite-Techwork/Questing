// The cards and the rows that the account page and the red row are made of.
import type { ReactNode } from "react";
import { Pressable, StyleSheet, useWindowDimensions, View } from "react-native";

import type { Colors } from "../../../theme/colors";
import { Text } from "../../../theme/text";
import { useTheme } from "../../../theme/theme";
import { Icon } from "../../../ui/icon";
import { StandingIcon, type StandingIconName } from "./icons";

export function Card({ title, children }: { title: string; children: ReactNode }) {
  const { colors } = useTheme();
  return (
    <View style={[styles.card, { backgroundColor: colors.surfaceSoft, borderColor: colors.line }]}>
      <Text kind="label" weight="heavy" accessibilityRole="header">
        {title}
      </Text>
      {children}
    </View>
  );
}

const marks = {
  checking: (colors) => <Icon name="clock" color={colors.muted} size={16} />,
  info: (colors) => <StandingIcon name="info" color={colors.accentText} size={16} />,
  off: (colors) => <StandingIcon name="off" color={colors.danger} size={16} />,
  works: (colors) => <Icon name="check" color={colors.good} size={16} />,
} satisfies Record<string, (colors: Colors) => ReactNode>;

export function CardLine({ mark, words }: { mark: keyof typeof marks; words: string }) {
  const { colors, textScale } = useTheme();
  const { fontScale } = useWindowDimensions();
  return (
    <View accessible style={styles.line}>
      {/* As tall as the first line of words, so it stays beside it at any text size. */}
      <View style={[styles.mark, { height: 20 * textScale * fontScale }]}>
        {marks[mark](colors)}
      </View>
      <Text style={styles.words}>{words}</Text>
    </View>
  );
}

export interface RowProps {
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
  card: { gap: 9, paddingVertical: 14, paddingHorizontal: 16, borderRadius: 20, borderWidth: 1 },
  line: { flexDirection: "row", gap: 9 },
  mark: { justifyContent: "center" },
  words: { flex: 1 },
  row: { flexDirection: "row", alignItems: "center", gap: 12, minHeight: 56, paddingVertical: 10 },
  rowWords: { flex: 1, gap: 2 },
});
