// A round button over a picture, with a picture of its own instead of words, such as Back.
import type { Palette } from "@questing/shared/choices";
import { BlurView } from "expo-blur";
import type { ReactNode } from "react";
import { Platform, Pressable, StyleSheet } from "react-native";

import type { ShownMode } from "../theme/colors";
import { useTheme } from "../theme/theme";

/** Dark enough on every picture for a white icon. */
const glass: Record<Palette, Record<ShownMode, string>> = {
  harbor: { light: "rgba(11, 31, 58, 0.34)", dark: "rgba(4, 12, 28, 0.44)" },
  sage: { light: "rgba(12, 40, 31, 0.34)", dark: "rgba(4, 16, 12, 0.44)" },
};

interface Props {
  /** What a screen reader says. */
  label: string;
  onPress: () => void;
  /** Draws the icon in the color it is given. */
  icon: (color: string) => ReactNode;
}

export function GlassButton({ label, onPress, icon }: Props) {
  const { appearance, colorMode } = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      // A folded top bar draws it smaller. This keeps it at least 44 wide to a finger.
      hitSlop={7}
      style={({ pressed }) => [
        styles.button,
        {
          backgroundColor: glass[appearance.palette][colorMode],
          opacity: pressed ? 0.7 : 1,
        },
      ]}
    >
      {Platform.OS === "ios" && (
        <BlurView intensity={30} tint="dark" style={[StyleSheet.absoluteFill, styles.blur]} />
      )}
      {icon("#FFFFFF")}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  button: {
    width: 44,
    height: 44,
    borderRadius: 22,
    alignItems: "center",
    justifyContent: "center",
    overflow: "hidden",
    boxShadow: "inset 0 0 0 1px rgba(255, 255, 255, 0.14)",
  },
  blur: { borderRadius: 22 },
});
