// Gray shapes that hold a screen's place while it loads for the first time. Build them in the shape
// of what is coming, so nothing jumps.
import { createContext, type ReactNode, use, useEffect, useState } from "react";
import { Animated, type DimensionValue, StyleSheet, useAnimatedValue, View } from "react-native";

import { useReduceMotion } from "../theme/motion";
import { useTheme } from "../theme/theme";

const SWEEP = 1400;

const SweepContext = createContext<Animated.Value | null>(null);

/** Goes around the shapes. One light sweeps over them all, unless Reduce Motion is on. */
export function Skeleton({ label, children }: { label: string; children: ReactNode }) {
  const reduceMotion = useReduceMotion();
  const sweep = useAnimatedValue(0);
  useEffect(() => {
    if (reduceMotion) return;
    const loop = Animated.loop(
      Animated.timing(sweep, {
        toValue: 1,
        duration: SWEEP,
        easing: (t) => t,
        useNativeDriver: true,
      }),
    );
    loop.start();
    return () => {
      loop.stop();
      sweep.setValue(0);
    };
  }, [reduceMotion, sweep]);

  return (
    <View accessible accessibilityRole="progressbar" accessibilityLabel={label} style={styles.gap}>
      <SweepContext value={sweep}>{children}</SweepContext>
    </View>
  );
}

interface BoneProps {
  width?: DimensionValue;
  height: number;
  radius?: number;
}

/** One gray shape. It needs a Skeleton around it. */
export function Bone({ width = "100%", height, radius = 12 }: BoneProps) {
  const { colorMode, colors } = useTheme();
  // On a dark card the track color all but disappears, so there the shapes are a thin layer of ink.
  const isDark = colorMode === "dark";
  const light = isDark ? colors.ink : colors.surface;
  const sweep = use(SweepContext);
  const [size, setSize] = useState(0);
  if (!sweep) throw new Error("A Bone needs a Skeleton around it.");
  return (
    <View
      onLayout={({ nativeEvent }) => {
        setSize(nativeEvent.layout.width);
      }}
      style={[
        styles.bone,
        {
          width,
          height,
          borderRadius: radius,
          backgroundColor: isDark ? `${colors.ink}17` : colors.track,
        },
      ]}
    >
      <Animated.View
        style={[
          StyleSheet.absoluteFill,
          {
            // Out of sight at both ends of the sweep, and before the shape's size is known.
            opacity: size === 0 ? 0 : 1,
            backgroundImage: `linear-gradient(90deg, ${light}00, ${light}${isDark ? "14" : "8C"}, ${light}00)`,
            transform: [
              { translateX: sweep.interpolate({ inputRange: [0, 1], outputRange: [-size, size] }) },
            ],
          },
        ]}
      />
    </View>
  );
}

/** A card of rows, for lists: a tile and two lines in each. */
export function SkeletonRows({ label, count }: { label: string; count: number }) {
  const { card, colors, textScale } = useTheme();
  return (
    <Skeleton label={label}>
      <View style={[card, styles.card]}>
        {Array.from({ length: count }, (_, index) => (
          <View
            key={index}
            style={[styles.row, index > 0 && { borderTopWidth: 1, borderTopColor: colors.line }]}
          >
            <Bone width={40} height={40} />
            <View style={styles.lines}>
              <Bone width="62%" height={13 * textScale} radius={6} />
              <Bone width="40%" height={11 * textScale} radius={6} />
            </View>
          </View>
        ))}
      </View>
    </Skeleton>
  );
}

const styles = StyleSheet.create({
  gap: { gap: 12 },
  bone: { overflow: "hidden" },
  card: { paddingHorizontal: 16 },
  row: { flexDirection: "row", alignItems: "center", gap: 12, paddingVertical: 12 },
  lines: { flex: 1, gap: 7 },
});
