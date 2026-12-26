// What every step after the welcome shares: the way back, the progress line, the words at the top,
// and the button at the foot.
import { type ReactNode, useEffect } from "react";
import {
  AccessibilityInfo,
  Animated,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { useSpring } from "../../../theme/motion";
import { Text } from "../../../theme/text";
import { useTheme } from "../../../theme/theme";
import { Icon } from "./icons";
import { MainButton } from "./main-button";

export interface Notice {
  words: string;
  isProblem: boolean;
}

interface Props {
  at: number;
  of: number;
  title: string;
  about: ReactNode;
  children: ReactNode;
  notice: Notice | null;
  buttonLabel: string;
  isReady: boolean;
  isBusy: boolean;
  onBack: () => void;
  onContinue: () => void;
}

export function StepFrame(props: Props) {
  const { colors } = useTheme();
  const { top, bottom } = useSafeAreaInsets();
  const { at, of, notice } = props;
  const progress = useSpring(at / of);
  const stepWords = `Step ${String(at)} of ${String(of)}`;

  return (
    <KeyboardAvoidingView
      behavior="padding"
      style={[styles.screen, { backgroundColor: colors.background, paddingTop: top + 4 }]}
    >
      <View style={styles.top}>
        <View style={styles.bar}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Back"
            onPress={props.onBack}
            style={[
              styles.back,
              { backgroundColor: colors.surface, boxShadow: colors.cardShadow },
              colors.cardGradient !== undefined && { backgroundImage: colors.cardGradient },
            ]}
          >
            <Icon name="back" color={colors.ink} size={18} />
          </Pressable>
          <Text kind="small" weight="bold" color="muted" style={styles.stepWords}>
            {stepWords}
          </Text>
          <View style={styles.backSpace} />
        </View>
        <View
          accessible
          accessibilityRole="progressbar"
          accessibilityLabel={stepWords}
          accessibilityValue={{ min: 0, max: of, now: at }}
          style={[styles.track, { backgroundColor: colors.track }]}
        >
          <Animated.View
            style={[
              styles.progress,
              { backgroundColor: colors.accent, transform: [{ scaleX: progress }] },
            ]}
          />
        </View>
      </View>
      <ScrollView
        style={styles.screen}
        contentContainerStyle={styles.body}
        keyboardShouldPersistTaps="handled"
      >
        <View style={styles.words}>
          <Text kind="screenTitle" accessibilityRole="header">
            {props.title}
          </Text>
          <Text kind="label" weight="regular" color="muted">
            {props.about}
          </Text>
        </View>
        {props.children}
      </ScrollView>
      <View style={[styles.foot, { paddingBottom: bottom + 12 }]}>
        {notice && <NoticeLine notice={notice} />}
        <MainButton
          label={props.buttonLabel}
          onPress={props.onContinue}
          isReady={props.isReady}
          isBusy={props.isBusy}
        />
      </View>
    </KeyboardAvoidingView>
  );
}

/** Says what happened, out loud too for a person using a screen reader. */
function NoticeLine({ notice }: { notice: Notice }) {
  useEffect(() => {
    // Android reads a live region by itself.
    if (Platform.OS === "ios") AccessibilityInfo.announceForAccessibility(notice.words);
  }, [notice]);
  return (
    <Text
      weight="semibold"
      color={notice.isProblem ? "danger" : "good"}
      accessibilityLiveRegion="polite"
      style={styles.notice}
    >
      {notice.words}
    </Text>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  top: { paddingHorizontal: 18, paddingBottom: 8, gap: 12 },
  bar: { flexDirection: "row", alignItems: "center", gap: 10 },
  back: {
    width: 44,
    height: 44,
    borderRadius: 22,
    alignItems: "center",
    justifyContent: "center",
  },
  backSpace: { width: 44 },
  stepWords: { flex: 1, textAlign: "center" },
  track: { height: 5, borderRadius: 3, overflow: "hidden" },
  progress: { height: "100%", borderRadius: 3, transformOrigin: "0% 50%" },
  body: { paddingTop: 14, paddingBottom: 24, paddingHorizontal: 22, gap: 16 },
  words: { gap: 6 },
  foot: { paddingTop: 10, paddingHorizontal: 22, gap: 10 },
  notice: { textAlign: "center" },
});
