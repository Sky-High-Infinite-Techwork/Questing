// Every button with words on it. A screen has one main button. The others stay quieter.
import { useState } from "react";
import { Animated, Pressable, StyleSheet, View, type ViewStyle } from "react-native";

import type { Colors } from "../theme/colors";
import { useSpring } from "../theme/motion";
import { Text } from "../theme/text";
import { useTheme } from "../theme/theme";
import { lightTap } from "./light-tap";

const PressableBox = Animated.createAnimatedComponent(Pressable);

type Kind = "main" | "second" | "danger" | "plain";

interface Props {
  label: string;
  onPress: () => void;
  /** Main is the one thing to do here. Danger is for what can't be undone. */
  kind?: Kind;
  /** Small sits beside or under words, and is only as wide as its label. */
  size?: "big" | "small";
  /** False dims it while something is missing. It still answers a tap, to say what. */
  isReady?: boolean;
  /** True while its action runs. It takes no more taps until then. */
  isBusy?: boolean;
  /** A light tap in the hand. Only for I'm in, Pass, and Confirm and pay. */
  hasTap?: boolean;
  /** A line under it, such as why it can't work right now. */
  note?: string;
}

export function Button({
  label,
  onPress,
  kind = "main",
  size = "big",
  isReady = true,
  isBusy = false,
  hasTap = false,
  note,
}: Props) {
  const { colors } = useTheme();
  const [isPressed, setIsPressed] = useState(false);
  const scale = useSpring(isPressed ? 0.965 : 1);
  const isFilled = kind === "main" || kind === "danger";
  const isDim = !isReady || isBusy;

  const button = (
    <PressableBox
      accessibilityRole="button"
      accessibilityState={{ busy: isBusy, disabled: isBusy }}
      accessibilityHint={note}
      disabled={isBusy}
      onPress={() => {
        if (hasTap) lightTap();
        onPress();
      }}
      onPressIn={() => {
        setIsPressed(true);
      }}
      onPressOut={() => {
        setIsPressed(false);
      }}
      style={[
        styles.button,
        size === "small" ? styles.small : bigStyles[kind],
        isDim && isFilled ? { backgroundColor: colors.disabled } : look(kind, colors),
        { transform: [{ scale }] },
      ]}
    >
      <Text
        kind={size === "small" ? "body" : kind === "plain" ? "label" : "button"}
        weight={kind === "main" && size === "big" ? "heavy" : "bold"}
        color={isDim ? "muted" : wordColors[kind]}
        style={styles.label}
      >
        {label}
      </Text>
    </PressableBox>
  );

  if (note === undefined) return button;
  return (
    <View style={[styles.withNote, size === "small" && styles.start]}>
      {button}
      {/* A screen reader hears it with the button. */}
      <Text
        kind="small"
        color="muted"
        style={size === "big" && styles.label}
        accessibilityElementsHidden
        importantForAccessibility="no"
      >
        {note}
      </Text>
    </View>
  );
}

const wordColors = {
  main: "onPrimary",
  second: "ink",
  // White in light. In dark, red is bright and needs dark words.
  danger: "surface",
  plain: "ink",
} as const satisfies Record<Kind, keyof Colors>;

function look(kind: Kind, colors: Colors): ViewStyle {
  switch (kind) {
    case "main":
      return {
        backgroundColor: colors.primary,
        boxShadow: `inset 0 1px 0 rgba(255, 255, 255, 0.22), inset 0 -1px 0 rgba(0, 0, 0, 0.14), 0 8px 20px -8px ${colors.accent}B3`,
      };
    case "second":
      return { backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.line };
    case "danger":
      return { backgroundColor: colors.danger };
    case "plain":
      return {};
  }
}

const styles = StyleSheet.create({
  button: { alignItems: "center", justifyContent: "center", paddingVertical: 8 },
  label: { textAlign: "center" },
  small: { minHeight: 44, borderRadius: 14, paddingHorizontal: 18, alignSelf: "flex-start" },
  withNote: { gap: 6 },
  start: { alignSelf: "flex-start" },
});

const bigStyles = StyleSheet.create({
  main: { minHeight: 56, borderRadius: 18, paddingHorizontal: 16 },
  second: { minHeight: 54, borderRadius: 18, paddingHorizontal: 16 },
  danger: { minHeight: 54, borderRadius: 18, paddingHorizontal: 16 },
  plain: { minHeight: 48, borderRadius: 18, paddingHorizontal: 16 },
});
