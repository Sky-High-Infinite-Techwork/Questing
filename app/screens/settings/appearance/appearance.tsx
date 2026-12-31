// Appearance previews the shared, in-memory theme. Both exits keep the current choice.
import { Pressable, ScrollView, StyleSheet, useWindowDimensions, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import Svg, { Path } from "react-native-svg";

import { Text } from "../../../theme/text";
import { useTheme } from "../../../theme/theme";
import { useAnnounce } from "../../../ui/announce";
import { Button } from "../../../ui/button";
import { Icon } from "../../../ui/icon";

const modes = [
  {
    value: "light",
    label: "Light",
    icon: "M17 12a5 5 0 1 1-10 0 5 5 0 1 1 10 0M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.4 1.4m11.2 11.2L19 19M5 19l1.4-1.4M17.6 6.4 19 5",
  },
  { value: "dark", label: "Dark", icon: "M21 14A9 9 0 0 1 10 3a9.1 9.1 0 1 0 11 11Z" },
  { value: "auto", label: "Auto", icon: "M8 2h8q2 0 2 2v16q0 2-2 2H8q-2 0-2-2V4q0-2 2-2ZM11 18h2" },
] as const;

function ModePicker() {
  const { appearance, changeAppearance, colorMode, colors, textScale } = useTheme();
  const { fontScale, width } = useWindowDimensions();
  const picked = appearance.colorMode;
  // Leave enough space for the labels and the selection mark at accessibility sizes.
  const stacked = width < 260 || width < 200 * textScale * fontScale;
  const note =
    picked === "auto"
      ? `Matches your phone. Right now that is ${colorMode}.`
      : picked === "dark"
        ? "Easy on the eyes at night and early mornings."
        : "Bright and clear, great outdoors on the job.";
  useAnnounce(note);
  return (
    <>
      <Text kind="label" color="muted">
        Mode
      </Text>
      <View
        accessibilityRole="radiogroup"
        accessibilityLabel="Light or dark"
        style={[
          styles.group,
          { backgroundColor: colors.segment, flexDirection: stacked ? "column" : "row" },
        ]}
      >
        {modes.map(({ value, label, icon }) => {
          const checked = picked === value;
          return (
            <Pressable
              key={value}
              accessibilityRole="radio"
              accessibilityLabel={label}
              accessibilityState={{ checked }}
              onPress={() => {
                if (!checked) changeAppearance({ colorMode: value });
              }}
              style={({ pressed }) => [
                styles.mode,
                !stacked && { flex: 1 },
                checked && { backgroundColor: colors.surface },
                { opacity: pressed ? 0.65 : 1 },
              ]}
            >
              <Svg accessible={false} width={19} height={19} viewBox="0 0 24 24">
                <Path
                  d={icon}
                  stroke={colors.ink}
                  fill="none"
                  strokeWidth={2}
                  strokeLinecap="round"
                />
              </Svg>
              <Text kind="small" weight="bold">
                {label}
              </Text>
              {checked && (
                <View style={styles.check}>
                  <Icon name="check" color={colors.accentText} size={16} />
                </View>
              )}
            </Pressable>
          );
        })}
      </View>
      <Text kind="small" color="muted" accessibilityLiveRegion="polite">
        {note}
      </Text>
    </>
  );
}

function LargerText() {
  const {
    appearance: { largerText },
    changeAppearance,
    colors,
    card,
  } = useTheme();
  const sample = "Use at least this size in Questing.";
  return (
    <Pressable
      accessibilityRole="switch"
      accessibilityLabel="Larger text"
      accessibilityHint={sample}
      accessibilityState={{ checked: largerText }}
      onPress={() => {
        changeAppearance({ largerText: !largerText });
      }}
      style={[card, styles.row]}
    >
      <View style={{ flex: 1, gap: 4 }}>
        <Text kind="label">Larger text</Text>
        <Text kind="heading" weight="regular">
          {sample}
        </Text>
      </View>
      <View
        style={[
          styles.track,
          {
            backgroundColor: largerText ? colors.accent : colors.track,
            alignItems: largerText ? "flex-end" : "flex-start",
          },
        ]}
      >
        <View
          style={[styles.thumb, { backgroundColor: largerText ? colors.onAccent : colors.muted }]}
        />
      </View>
    </Pressable>
  );
}

export function AppearanceScreen({ onBack }: { onBack: () => void }) {
  const { colors } = useTheme();
  const { top, bottom } = useSafeAreaInsets();
  return (
    <ScrollView
      style={{ backgroundColor: colors.background }}
      contentContainerStyle={{
        paddingTop: top + 8,
        paddingBottom: bottom + 40,
        paddingHorizontal: 18,
        gap: 14,
      }}
    >
      <View style={styles.header}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Back"
          onPress={onBack}
          style={({ pressed }) => [
            styles.back,
            { backgroundColor: pressed ? colors.segment : colors.surface },
          ]}
        >
          <Svg width={18} height={18} viewBox="0 0 24 24" accessible={false}>
            <Path
              d="m15 5-7 7 7 7"
              stroke={colors.ink}
              strokeWidth={2.5}
              strokeLinecap="round"
              strokeLinejoin="round"
              fill="none"
            />
          </Svg>
        </Pressable>
        <Text kind="heading" accessibilityRole="header" style={styles.title}>
          Appearance
        </Text>
      </View>
      <View style={{ gap: 4 }}>
        <Text kind="screenTitle" accessibilityRole="header">
          Make it yours
        </Text>
        <Text kind="intro" color="muted">
          Pick light or dark. Your quests, pay and score stay the same.
        </Text>
      </View>
      <ModePicker />
      <LargerText />
      <Button label="Done" onPress={onBack} />
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  header: { flexDirection: "row", alignItems: "center", gap: 12 },
  back: { width: 44, height: 44, alignItems: "center", justifyContent: "center", borderRadius: 22 },
  title: { flex: 1, textAlign: "center", marginRight: 56 },
  group: { padding: 4, gap: 4, borderRadius: 16 },
  mode: {
    minHeight: 62,
    paddingVertical: 8,
    alignItems: "center",
    justifyContent: "center",
    gap: 5,
    borderRadius: 12,
  },
  check: { position: "absolute", top: 6, right: 6 },
  row: { padding: 14, borderRadius: 16, flexDirection: "row", alignItems: "center", gap: 12 },
  track: { width: 48, padding: 3, borderRadius: 16 },
  thumb: { width: 24, height: 24, borderRadius: 12 },
});
