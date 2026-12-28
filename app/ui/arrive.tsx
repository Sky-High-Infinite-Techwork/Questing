// Brings in what just opened, the way the Phase 1 design moves it. With Reduce Motion on, it is
// there at once.
import { type ReactNode, useEffect } from "react";
import {
  Animated,
  Easing,
  type StyleProp,
  StyleSheet,
  useAnimatedValue,
  type ViewStyle,
} from "react-native";

import { useReduceMotion } from "../theme/motion";

interface Props {
  /** A step slides in from the side. An answer rises from below. A badge pops from small. */
  from: "side" | "below" | "small";
  style?: StyleProp<ViewStyle>;
  children: ReactNode;
}

const easing = Easing.bezier(0.2, 0.8, 0.2, 1);

/** When a badge is a little too big, before it settles. */
const POPPED = 0.65;

/** Each part of the way in: how far it gets, and how long it takes. */
const ways = {
  side: [{ to: 1, duration: 340 }],
  below: [{ to: 1, duration: 360 }],
  small: [
    { to: POPPED, duration: 357 },
    { to: 1, duration: 193 },
  ],
};

export function Arrive({ from, style, children }: Props) {
  const reduceMotion = useReduceMotion();
  const way = useAnimatedValue(reduceMotion ? 1 : 0);

  useEffect(() => {
    if (reduceMotion) {
      way.setValue(1);
      return;
    }
    const arriving = Animated.sequence(
      ways[from].map(({ to, duration }) =>
        Animated.timing(way, { toValue: to, duration, easing, useNativeDriver: true }),
      ),
    );
    arriving.start();
    return () => {
      arriving.stop();
    };
  }, [from, reduceMotion, way]);

  const move = {
    side: { translateX: way.interpolate({ inputRange: [0, 1], outputRange: [34, 0] }) },
    below: { translateY: way.interpolate({ inputRange: [0, 1], outputRange: [18, 0] }) },
    small: {
      scale: way.interpolate({ inputRange: [0, POPPED, 1], outputRange: [0.4, 1.08, 1] }),
    },
  }[from];
  const opacity =
    from === "small"
      ? way.interpolate({ inputRange: [0, POPPED, 1], outputRange: [0, 1, 1] })
      : way;

  return (
    <Animated.View style={[StyleSheet.flatten(style), { opacity, transform: [move] }]}>
      {children}
    </Animated.View>
  );
}
