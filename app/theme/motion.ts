// Movement that respects the phone's Reduce Motion setting.
import { createContext, use, useEffect, useState } from "react";
import { AccessibilityInfo, Animated, useAnimatedValue } from "react-native";

/** What the phone says, kept in one place so a new screen can move from its first frame. */
export const ReduceMotionContext = createContext(true);

export function useReduceMotion(): boolean {
  return use(ReduceMotionContext);
}

/** Asks the phone, and hears of changes. Only the theme needs this. */
export function usePhoneReduceMotion(): boolean {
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

/** Springs to each new target, the first time from `from`. With Reduce Motion on, it is there at once. */
export function useSpring(target: number, from = target): Animated.Value {
  const reduceMotion = useReduceMotion();
  const value = useAnimatedValue(reduceMotion ? target : from);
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
