// Movement that respects the phone's Reduce Motion setting.
import { useEffect, useState } from "react";
import { AccessibilityInfo, Animated, useAnimatedValue } from "react-native";

export function useReduceMotion(): boolean {
  // The phone answers a moment later. Until then nothing moves, in case it is on.
  const [reduceMotion, setReduceMotion] = useState(true);
  useEffect(() => {
    let isShown = true;
    const change = AccessibilityInfo.addEventListener("reduceMotionChanged", setReduceMotion);
    AccessibilityInfo.isReduceMotionEnabled().then(
      (isOn) => {
        if (isShown) setReduceMotion(isOn);
      },
      () => {
        // A phone that cannot say stays still.
      },
    );
    return () => {
      isShown = false;
      change.remove();
    };
  }, []);
  return reduceMotion;
}

/** Springs to each new target. With Reduce Motion on, it is there at once. */
export function useSpring(target: number): Animated.Value {
  const value = useAnimatedValue(target);
  const reduceMotion = useReduceMotion();
  useEffect(() => {
    if (reduceMotion) {
      value.setValue(target);
      return;
    }
    const spring = Animated.spring(value, {
      toValue: target,
      stiffness: 260,
      damping: 20,
      mass: 1,
      useNativeDriver: true,
    });
    spring.start();
    return () => {
      spring.stop();
    };
  }, [reduceMotion, target, value]);
  return value;
}
