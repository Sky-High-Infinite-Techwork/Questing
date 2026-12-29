// The top bar of a screen that opens on a picture. It folds to a slim one as the screen scrolls.
import { BlurView } from "expo-blur";
import type { ReactNode } from "react";
import { Animated, Platform, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

/** The open bar's height under the phone's own status bar, and how much of it folds away. */
export const BAR = 62;
const FOLD = 22;
/** The bar's contents move up by this much and shrink to this size. */
const LIFT = -5;
const SMALL = 0.773;
/** The bar folds between these two scroll distances. */
const FOLDING = [4, 60];

interface Props {
  /** How far the screen has scrolled. */
  scrolled: Animated.Value;
  /** The top of the picture behind it. */
  color: string;
  /** The left and right ends. */
  title: ReactNode;
  actions: ReactNode;
}

export function TopBar({ scrolled, color, title, actions }: Props) {
  const { top } = useSafeAreaInsets();
  const fold = (open: number, folded: number) =>
    scrolled.interpolate({
      inputRange: FOLDING,
      outputRange: [open, folded],
      extrapolate: "clamp",
    });
  const shrink = [{ translateY: fold(0, LIFT) }, { scale: fold(1, SMALL) }];

  return (
    <View style={[styles.bar, { height: top + BAR }]} pointerEvents="box-none">
      <Animated.View
        style={[
          StyleSheet.absoluteFill,
          styles.glass,
          {
            opacity: scrolled.interpolate({
              inputRange: [4, 24],
              outputRange: [0, 1],
              extrapolate: "clamp",
            }),
            transform: [{ translateY: fold(0, -FOLD) }],
          },
        ]}
        pointerEvents="none"
      >
        {Platform.OS === "ios" && (
          <BlurView intensity={50} tint="dark" style={StyleSheet.absoluteFill} />
        )}
        <View
          style={[
            StyleSheet.absoluteFill,
            // Android has no blur here, so its bar is solid.
            { backgroundColor: color, opacity: Platform.OS === "ios" ? 0.84 : 1 },
          ]}
        />
      </Animated.View>
      <View style={[styles.ends, { top: top + 8 }]} pointerEvents="box-none">
        <Animated.View testID="bar title" style={{ transform: shrink, transformOrigin: "0% 0%" }}>
          {title}
        </Animated.View>
        <Animated.View style={{ transform: shrink, transformOrigin: "100% 0%" }}>
          {actions}
        </Animated.View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  bar: { position: "absolute", top: 0, left: 0, right: 0 },
  glass: { boxShadow: "0 1px 0 rgba(255, 255, 255, 0.07)", overflow: "hidden" },
  ends: {
    position: "absolute",
    left: 18,
    right: 18,
    height: 44,
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
  },
});
