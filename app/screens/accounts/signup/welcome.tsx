// The first screen a new person sees.
import { StatusBar } from "expo-status-bar";
import { Pressable, ScrollView, StyleSheet, useWindowDimensions, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { BuildLine } from "../../../build-info/build-line";
import { Scenery } from "../../../look/scenery";
import { SkyText } from "../../../look/sky-text";
import { useView } from "../../../look/use-view";
import type { Colors } from "../../../theme/colors";
import { Logo } from "../../../theme/logo";
import { Text } from "../../../theme/text";
import { useTheme } from "../../../theme/theme";
import { Icon, type IconName } from "./icons";
import { MainButton } from "./main-button";

const promises = [
  {
    icon: "check",
    color: "good",
    tile: "goodSoft",
    words: "Everyone you work with is an ID-verified adult",
  },
  {
    icon: "lock",
    color: "accentText",
    tile: "accentSoft",
    words: "You pay when you confirm the work is done",
  },
  {
    icon: "star",
    color: "gold",
    tile: "helpSoft",
    words: "Both sides rate, so good people stand out",
  },
] as const satisfies { icon: IconName; color: keyof Colors; tile: keyof Colors; words: string }[];

const HEADLINE = 50;
const TERMS = 11;
const SHEET_CORNER = 32;

interface Props {
  /** True when this person was signed in and the server ended it. */
  hasEnded: boolean;
  onStart: () => void;
  onLogIn: () => void;
}

export function Welcome({ hasEnded, onStart, onLogIn }: Props) {
  const { colors, textScale } = useTheme();
  const { top, bottom } = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const view = useView("clear", false);

  return (
    <ScrollView
      style={{ backgroundColor: colors.background }}
      contentContainerStyle={styles.page}
      bounces={false}
    >
      <StatusBar style="light" />
      <View style={[styles.valley, { paddingTop: top + 48 }]}>
        <Scenery view={view} width={width} isPaused={false} />
        <View style={[styles.logo, { backgroundColor: colors.accent }]}>
          <Logo size={64} />
        </View>
        <SkyText
          kind="screenTitle"
          accessibilityRole="header"
          style={[
            styles.headline,
            { fontSize: HEADLINE * textScale, lineHeight: HEADLINE * textScale },
          ]}
        >
          {"Local work,\ndone right."}
        </SkyText>
        <SkyText kind="button" weight="medium" style={styles.about}>
          Find paid jobs and help requests near you in Lincoln County, or post your own.
        </SkyText>
      </View>
      <View
        style={[styles.sheet, { backgroundColor: colors.background, paddingBottom: bottom + 16 }]}
      >
        <View style={styles.promises}>
          {promises.map(({ icon, color, tile, words }) => (
            <View key={words} style={styles.promise}>
              <View style={[styles.tile, { backgroundColor: colors[tile] }]}>
                <Icon name={icon} color={colors[color]} size={15} />
              </View>
              <Text weight="semibold" style={styles.promiseWords}>
                {words}
              </Text>
            </View>
          ))}
        </View>
        {hasEnded && (
          <View
            accessible
            accessibilityRole="alert"
            style={[styles.ended, { backgroundColor: colors.accentSoft }]}
          >
            <Text weight="semibold">Your sign-in ended. Log in again to keep going.</Text>
          </View>
        )}
        <MainButton label="Get started" onPress={onStart} />
        <Pressable accessibilityRole="button" onPress={onLogIn} style={styles.logIn}>
          <Text kind="label">I already have an account</Text>
        </Pressable>
        <Text
          kind="caption"
          color="muted"
          style={[
            styles.terms,
            { fontSize: TERMS * textScale, lineHeight: TERMS * 1.45 * textScale },
          ]}
        >
          {/* SIGN-OFF S4: what people agree to by continuing. */}
          Waiting for sign-off
        </Text>
        <BuildLine />
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  page: { flexGrow: 1 },
  valley: {
    flexGrow: 1,
    minHeight: 440,
    paddingHorizontal: 28,
    paddingBottom: SHEET_CORNER + 24,
    gap: 16,
  },
  logo: { width: 64, height: 64, borderRadius: 20, overflow: "hidden" },
  headline: { letterSpacing: -1.75 },
  about: { maxWidth: 300 },
  sheet: {
    marginTop: -SHEET_CORNER,
    borderTopLeftRadius: SHEET_CORNER,
    borderTopRightRadius: SHEET_CORNER,
    paddingTop: 26,
    paddingHorizontal: 22,
    gap: 14,
  },
  promises: { gap: 11, paddingBottom: 8 },
  promise: { flexDirection: "row", alignItems: "center", gap: 11 },
  tile: {
    width: 30,
    height: 30,
    borderRadius: 10,
    alignItems: "center",
    justifyContent: "center",
  },
  promiseWords: { flexShrink: 1 },
  ended: { borderRadius: 16, paddingVertical: 12, paddingHorizontal: 14 },
  logIn: { minHeight: 48, alignItems: "center", justifyContent: "center" },
  terms: { textAlign: "center" },
});
