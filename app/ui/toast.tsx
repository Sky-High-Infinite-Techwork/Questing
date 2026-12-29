// The short message that pops up over the screen and leaves by itself. Use it for what just happened,
// never for something a person must act on. It can't cover a sheet, so close the sheet first.
import { createContext, type ReactNode, use, useCallback, useEffect, useState } from "react";
import {
  AccessibilityInfo,
  Animated,
  Easing,
  StyleSheet,
  useAnimatedValue,
  View,
} from "react-native";

import { useDockSpace } from "../shell/dock";
import { useReduceMotion } from "../theme/motion";
import { Text } from "../theme/text";
import { useTheme } from "../theme/theme";
import { useAnnounce } from "./announce";
import { Icon } from "./icon";

/** Done says something worked. Heads up says something is missing, waiting or didn't work. */
type Kind = "done" | "heads up";
type ShowToast = (words: string, kind?: Kind) => void;

interface Message {
  id: number;
  words: string;
  kind: Kind;
}

const ToastContext = createContext<ShowToast | null>(null);

export function useToast(): ShowToast {
  const show = use(ToastContext);
  if (!show) throw new Error("useToast needs a ToastProvider above it.");
  return show;
}

/** Goes once, around the whole app. A new message takes the place of the last one. */
export function ToastProvider({ children }: { children: ReactNode }) {
  const [message, setMessage] = useState<Message | null>(null);
  const reduceMotion = useReduceMotion();
  // Clear of the tab bar, or of the button at the foot of a screen.
  const bottom = useDockSpace() - 10;
  const show = useCallback<ShowToast>((words, kind = "done") => {
    setMessage((last) => ({ id: (last?.id ?? 0) + 1, words, kind }));
  }, []);
  const clear = useCallback(() => {
    setMessage(null);
  }, []);

  return (
    <ToastContext value={show}>
      {children}
      {message && (
        <View style={[styles.area, { bottom }]} pointerEvents="none">
          <Toast key={message.id} message={message} isStill={reduceMotion} onGone={clear} />
        </View>
      )}
    </ToastContext>
  );
}

/** Long enough to read: the design's 2.8 seconds, and more for a long line. */
function timeToRead(words: string): number {
  return Math.max(2800, words.length * 65);
}

interface ToastProps {
  message: Message;
  isStill: boolean;
  onGone: () => void;
}

function Toast({ message: { words, kind }, isStill, onGone }: ToastProps) {
  const { colors, colorMode } = useTheme();
  const shown = useAnimatedValue(isStill ? 1 : 0);
  useAnnounce(words);

  useEffect(() => {
    const move = (toValue: number, duration: number) =>
      Animated.timing(shown, {
        toValue,
        duration: isStill ? 0 : duration,
        easing: Easing.bezier(0.2, 0.8, 0.2, 1),
        useNativeDriver: true,
      });
    let timer: ReturnType<typeof setTimeout> | undefined;
    let isHere = true;
    const leaveAfter = (time: number) => {
      if (!isHere) return;
      timer = setTimeout(() => {
        move(0, 200).start(({ finished }) => {
          if (finished) onGone();
        });
      }, time);
    };
    move(1, 300).start();
    // Android lets a person ask for more time to read.
    const usual = timeToRead(words);
    AccessibilityInfo.getRecommendedTimeoutMillis(usual).then(leaveAfter, () => {
      leaveAfter(usual);
    });
    return () => {
      isHere = false;
      clearTimeout(timer);
      shown.stopAnimation();
    };
  }, [isStill, onGone, shown, words]);

  const isDone = kind === "done";
  return (
    <Animated.View
      accessible
      accessibilityLiveRegion="polite"
      style={[
        styles.toast,
        {
          backgroundColor: colors.ink,
          opacity: shown,
          transform: [
            { translateY: shown.interpolate({ inputRange: [0, 1], outputRange: [16, 0] }) },
            { scale: shown.interpolate({ inputRange: [0, 1], outputRange: [0.96, 1] }) },
          ],
        },
      ]}
    >
      <View style={[styles.badge, { backgroundColor: isDone ? colors.good : colors.gold }]}>
        <Icon
          name={isDone ? "check" : "bang"}
          // Green is dark in light mode and bright in dark mode. Gold is bright in both.
          color={isDone || colorMode === "dark" ? colors.background : colors.ink}
          size={12}
        />
      </View>
      <Text weight="bold" color="background" style={styles.words}>
        {words}
      </Text>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  area: { position: "absolute", left: 18, right: 18, alignItems: "center" },
  toast: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    maxWidth: "100%",
    paddingVertical: 12,
    paddingHorizontal: 16,
    borderRadius: 16,
    boxShadow: "0 18px 40px -12px rgba(2, 8, 22, 0.5)",
  },
  badge: {
    width: 22,
    height: 22,
    borderRadius: 11,
    alignItems: "center",
    justifyContent: "center",
  },
  words: { flexShrink: 1 },
});
