// The frame around the form: the way out, which of the three steps this is, and room to type.
import { useIsFocused } from "@react-navigation/native";
import { type ReactNode, type RefObject, useEffect, useEffectEvent } from "react";
import {
  AccessibilityInfo,
  BackHandler,
  KeyboardAvoidingView,
  Pressable,
  type ScrollViewInstance,
  StyleSheet,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import Svg, { Path } from "react-native-svg";

import { Text } from "../../../theme/text";
import { useTheme } from "../../../theme/theme";
import { TypingScroll } from "../../../ui/typing-scroll";

export type Step = 1 | 2 | 3;

const names = { 1: "Details", 2: "Proof", 3: "Review" } as const;
const stepWords = (step: Step) => `Step ${String(step)} of 3`;

interface Props {
  /** Left out while there is no form to show yet. */
  step?: Step;
  /** The way out of the form, on step 1. */
  onClose?: (() => void) | undefined;
  /** The way to the step before, on the others. */
  onBack?: () => void;
  /** Nothing leaves the form while it sends. */
  isStuck?: boolean;
  scrollRef?: RefObject<ScrollViewInstance | null>;
  /** The inside is a page of its own, which scrolls by itself. */
  isPage?: boolean;
  children: ReactNode;
}

export function FormFrame({
  step,
  onClose,
  onBack,
  isStuck = false,
  scrollRef,
  isPage = false,
  children,
}: Props) {
  const { colors } = useTheme();
  const { top, bottom } = useSafeAreaInsets();
  const leave = onBack ?? onClose;

  // Android's own back button does the same as the one on the screen. The form stays open under the ID
  // check, and there the button belongs to the page on top.
  const isInSight = useIsFocused();
  const pressBack = useEffectEvent(() => {
    if (!isStuck) leave?.();
    return isStuck || leave !== undefined;
  });
  useEffect(() => {
    if (!isInSight) return;
    const press = BackHandler.addEventListener("hardwareBackPress", () => pressBack());
    return () => {
      press.remove();
    };
  }, [isInSight]);

  return (
    <KeyboardAvoidingView
      behavior="padding"
      style={[styles.screen, { backgroundColor: colors.background, paddingTop: top + 4 }]}
    >
      <View style={styles.bar}>
        {leave ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={onBack ? "Back" : "Close"}
            accessibilityState={{ disabled: isStuck }}
            disabled={isStuck}
            onPress={leave}
            style={({ pressed }) => [
              styles.side,
              styles.leave,
              {
                borderColor: colors.line,
                backgroundColor: colors.surface,
                opacity: pressed || isStuck ? 0.6 : 1,
              },
            ]}
          >
            <Svg width={18} height={18} viewBox="0 0 24 24">
              <Path
                d={onBack ? "M14.5 18l-6-6 6-6" : "M6 6l12 12M18 6 6 18"}
                stroke={colors.ink}
                strokeWidth={onBack ? 2.6 : 2.2}
                strokeLinecap="round"
                strokeLinejoin="round"
                fill="none"
              />
            </Svg>
          </Pressable>
        ) : (
          <View style={styles.side} />
        )}
        {step && (
          <>
            <View
              accessible
              accessibilityRole="header"
              accessibilityLabel={`${stepWords(step)}, ${names[step]}`}
              style={styles.middle}
            >
              <Text kind="small" weight="bold">
                {names[step]}
              </Text>
              <View style={styles.dashes}>
                {([1, 2, 3] as const).map((each) => (
                  <View
                    key={each}
                    style={[
                      styles.dash,
                      { backgroundColor: each <= step ? colors.accent : colors.track },
                    ]}
                  />
                ))}
              </View>
            </View>
            <Text
              kind="small"
              weight="semibold"
              color="muted"
              accessibilityElementsHidden
              importantForAccessibility="no"
              style={styles.count}
            >
              {`${String(step)}/3`}
            </Text>
          </>
        )}
      </View>
      {isPage ? (
        children
      ) : (
        // The key opens each step at its top.
        <TypingScroll
          key={step}
          {...(scrollRef && { scrollRef })}
          style={[styles.body, { paddingBottom: bottom + 30 }]}
        >
          {children}
        </TypingScroll>
      )}
    </KeyboardAvoidingView>
  );
}

/** The step changes under a person's finger, so a screen reader is told. */
export function announceStep(step: Step) {
  AccessibilityInfo.announceForAccessibility(`${stepWords(step)}, ${names[step]}`);
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  bar: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingHorizontal: 18,
    paddingBottom: 8,
  },
  side: { width: 44, height: 44 },
  leave: { borderRadius: 16, borderWidth: 1, alignItems: "center", justifyContent: "center" },
  middle: { flex: 1, alignItems: "center", gap: 6 },
  dashes: { flexDirection: "row", gap: 5 },
  dash: { width: 24, height: 4, borderRadius: 2 },
  count: { width: 44, textAlign: "right" },
  body: { paddingTop: 4, paddingHorizontal: 18, gap: 12 },
});
