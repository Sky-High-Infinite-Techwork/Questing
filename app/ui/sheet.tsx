// The panel that slides up from the bottom. It closes with a pull down, a tap outside, Android's
// back button or a screen reader's own way back. Each of them only calls onClose.
import { type ReactNode, useEffect, useState } from "react";
import {
  Animated,
  Easing,
  KeyboardAvoidingView,
  Modal,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
  PanResponder,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  useAnimatedValue,
  useWindowDimensions,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { useReduceMotion } from "../theme/motion";
import { Text } from "../theme/text";
import { useTheme } from "../theme/theme";

/** A pull this far closes it. So does a quick flick that is at least FLICK long. */
const FAR = 110;
const FLICK = 24;
const FAST = 0.55;

interface Props {
  isOpen: boolean;
  onClose: () => void;
  title: string;
  /** What this is about, under the title. */
  about?: string;
  children: ReactNode;
}

export function Sheet({ isOpen, onClose, title, about, children }: Props) {
  const { colors } = useTheme();
  const { top, bottom } = useSafeAreaInsets();
  const { height: screenHeight } = useWindowDimensions();
  // It stays on screen a moment longer than isOpen, to slide away.
  const [isShown, setIsShown] = useState(isOpen);
  if (isOpen && !isShown) setIsShown(true);
  const [height, setHeight] = useState(0);
  const { down, drag } = useSlide({
    isOpen,
    isShown,
    height,
    screenHeight,
    onClose,
    onGone: () => {
      setIsShown(false);
      setHeight(0);
    },
  });

  return (
    <Modal
      visible={isShown}
      transparent
      statusBarTranslucent
      navigationBarTranslucent
      onRequestClose={onClose}
    >
      <Animated.View
        style={[
          StyleSheet.absoluteFill,
          styles.shade,
          {
            opacity: down.interpolate({
              inputRange: [0, height || screenHeight],
              outputRange: [1, 0],
              extrapolate: "clamp",
            }),
          },
        ]}
      />
      <KeyboardAvoidingView
        behavior="padding"
        style={[styles.area, { paddingTop: Math.max(top + 8, screenHeight * 0.12) }]}
      >
        <Pressable
          testID="outside the sheet"
          // A screen reader has the Close button instead.
          accessible={false}
          importantForAccessibility="no"
          onPress={onClose}
          style={StyleSheet.absoluteFill}
        />
        <Animated.View
          testID="sheet"
          accessibilityViewIsModal
          onAccessibilityEscape={onClose}
          onLayout={({ nativeEvent }) => {
            if (height === 0) down.setValue(nativeEvent.layout.height);
            setHeight(nativeEvent.layout.height);
          }}
          style={[
            styles.sheet,
            { backgroundColor: colors.surface, transform: [{ translateY: down }] },
          ]}
          {...drag.handlers}
        >
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Close"
            onPress={onClose}
            hitSlop={{ bottom: 14 }}
            style={styles.handle}
          >
            <View style={[styles.grip, { backgroundColor: colors.line }]} />
          </Pressable>
          <ScrollView
            // Nothing to scroll leaves the whole sheet free to pull down.
            alwaysBounceVertical={false}
            bounces={false}
            keyboardShouldPersistTaps="handled"
            onScroll={drag.onScroll}
            scrollEventThrottle={16}
            style={styles.scroll}
            contentContainerStyle={[
              styles.content,
              { paddingBottom: Platform.OS === "ios" ? Math.max(20, bottom) : bottom + 16 },
            ]}
          >
            <View style={styles.words}>
              <Text kind="title" accessibilityRole="header" style={styles.title}>
                {title}
              </Text>
              {about !== undefined && <Text color="muted">{about}</Text>}
            </View>
            {children}
          </ScrollView>
          {/* The spring lifts the sheet a little too far. This fills the gap under it. */}
          <View style={[styles.below, { backgroundColor: colors.surface }]} />
        </Animated.View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

interface Slide {
  isOpen: boolean;
  isShown: boolean;
  /** The sheet's own height, or 0 until it is known. */
  height: number;
  screenHeight: number;
  onClose: () => void;
  onGone: () => void;
}

/** How far down the sheet is, and the pull that moves it. With Reduce Motion on it never slides. */
function useSlide({ isOpen, isShown, height, screenHeight, onClose, onGone }: Slide) {
  const down = useAnimatedValue(screenHeight);
  const reduceMotion = useReduceMotion();
  const [slide] = useState(() => createSlide(down));
  const isMeasured = height > 0;

  useEffect(() => {
    slide.use({ onClose, onGone, reduceMotion, distance: height, screenHeight });
  });
  useEffect(() => {
    if (isOpen && isMeasured) slide.rise();
  }, [isMeasured, isOpen, reduceMotion, slide]);
  useEffect(() => {
    if (!isOpen && isShown) slide.leave();
  }, [isOpen, isShown, slide]);

  return { down, drag: slide.drag };
}

interface Latest extends Pick<Slide, "onClose" | "onGone" | "screenHeight"> {
  reduceMotion: boolean;
  distance: number;
}

/** Moves one sheet. It keeps the newest settings itself, so a pull that has started never breaks off. */
function createSlide(down: Animated.Value) {
  let latest: Latest | null = null;
  let scrolled = 0;

  const rise = () => {
    if (latest?.reduceMotion) {
      down.setValue(0);
      return;
    }
    Animated.spring(down, {
      toValue: 0,
      stiffness: 260,
      damping: 26,
      mass: 1,
      useNativeDriver: true,
    }).start();
  };

  const leave = () => {
    if (!latest) return;
    const { distance, reduceMotion, screenHeight } = latest;
    Animated.timing(down, {
      toValue: distance || screenHeight,
      duration: reduceMotion || distance === 0 ? 0 : 280,
      easing: Easing.bezier(0.4, 0.1, 0.7, 1),
      useNativeDriver: true,
    }).start(({ finished }) => {
      // Opening it again stops this halfway, and then it stays.
      if (!finished) return;
      scrolled = 0;
      down.setValue(screenHeight);
      latest?.onGone();
    });
  };

  const pull = PanResponder.create({
    onMoveShouldSetPanResponderCapture: (_, { dx, dy }) =>
      scrolled <= 0 && dy > 7 && dy > Math.abs(dx),
    onPanResponderMove: (_, { dy }) => {
      down.setValue(Math.max(0, dy));
    },
    onPanResponderRelease: (_, { dy, vy }) => {
      // It heads back up first, in case the screen decides to keep it open.
      rise();
      if (dy > FAR || (vy > FAST && dy > FLICK)) latest?.onClose();
    },
    onPanResponderTerminationRequest: () => false,
    onPanResponderTerminate: rise,
  });

  return {
    use: (settings: Latest) => {
      latest = settings;
    },
    rise,
    leave,
    drag: {
      handlers: pull.panHandlers,
      onScroll: ({ nativeEvent }: NativeSyntheticEvent<NativeScrollEvent>) => {
        scrolled = nativeEvent.contentOffset.y;
      },
    },
  };
}

const styles = StyleSheet.create({
  shade: { backgroundColor: "rgba(5, 10, 20, 0.45)" },
  area: { flex: 1, justifyContent: "flex-end" },
  sheet: {
    flexShrink: 1,
    borderTopLeftRadius: 28,
    borderTopRightRadius: 28,
    boxShadow: "0 -24px 60px rgba(0, 0, 0, 0.34)",
  },
  handle: { alignItems: "center", paddingTop: 10, paddingBottom: 14 },
  grip: { width: 40, height: 5, borderRadius: 3 },
  scroll: { flexGrow: 0, flexShrink: 1 },
  content: { paddingHorizontal: 20, gap: 14 },
  words: { gap: 3 },
  title: { letterSpacing: -0.4 },
  below: { position: "absolute", top: "100%", left: 0, right: 0, height: 60 },
});
