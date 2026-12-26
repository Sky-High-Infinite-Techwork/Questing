// A scrolling screen that opens on the valley. Its top bar folds to a slim one as the screen scrolls.
import { BlurView } from "expo-blur";
import { StatusBar } from "expo-status-bar";
import type { ReactNode } from "react";
import {
  Animated,
  Platform,
  RefreshControl,
  StyleSheet,
  type TextStyle,
  useAnimatedValue,
  useWindowDimensions,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import type { Weather } from "./paint";
import { Scenery } from "./scenery";
import { useView } from "./use-view";

/** The open bar's height under the phone's own status bar, and how much of it folds away. */
const BAR = 62;
const FOLD = 22;
/** The bar's contents move up by this much and shrink to this size. */
const LIFT = -5;
const SMALL = 0.773;
/** The bar folds between these two scroll distances. */
const FOLDING = [4, 60];

/** For white words over the sky: keeps them clear when the sun or moon passes behind. */
export const skyWords: TextStyle = {
  color: "#FFFFFF",
  textShadowColor: "rgba(3, 12, 34, 0.95)",
  textShadowOffset: { width: 0, height: 0 },
  textShadowRadius: 4,
};

interface Props {
  weather: Weather;
  /** The left and right ends of the top bar. */
  title: ReactNode;
  actions?: ReactNode;
  /** The words in the sky. */
  heading: ReactNode;
  /** What follows. It starts over the foot of the valley. */
  children?: ReactNode;
  /** Room at the end, so the last row scrolls clear of the tab bar. */
  endSpace: number;
  /** Set while the screen is out of sight. */
  isPaused: boolean;
  /** Lets a person pull the screen down to load it again. The spinner stays up until it is done. */
  refresh?: { isRunning: boolean; onPull: () => void } | undefined;
}

export function SkyScreen({
  weather,
  title,
  actions,
  heading,
  children,
  endSpace,
  isPaused,
  refresh,
}: Props) {
  const { top } = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const view = useView(weather, isPaused);
  const scrolled = useAnimatedValue(0);

  return (
    <View style={styles.screen}>
      {!isPaused && <StatusBar style="light" />}
      <Animated.ScrollView
        testID="sky screen"
        contentContainerStyle={{ paddingBottom: endSpace }}
        onScroll={Animated.event([{ nativeEvent: { contentOffset: { y: scrolled } } }], {
          useNativeDriver: true,
        })}
        scrollEventThrottle={16}
        refreshControl={
          refresh && (
            <RefreshControl
              refreshing={refresh.isRunning}
              onRefresh={refresh.onPull}
              tintColor="#FFFFFF"
              // Below the bar, where the phone's camera does not cover the spinner.
              progressViewOffset={top + BAR}
            />
          )
        }
      >
        <View style={[styles.valley, { minHeight: top + 366, paddingTop: top + BAR }]}>
          {/* Pulling the screen down past its top shows more sky. */}
          <View style={[styles.above, { backgroundColor: view.scene.sky[0] }]} />
          <Scenery view={view} width={width} isPaused={isPaused} />
          {heading}
        </View>
        <View style={styles.rest}>{children}</View>
      </Animated.ScrollView>
      <TopBar scrolled={scrolled} color={view.scene.sky[0]} title={title} actions={actions} />
    </View>
  );
}

interface TopBarProps {
  scrolled: Animated.Value;
  color: string;
  title: ReactNode;
  actions: ReactNode;
}

function TopBar({ scrolled, color, title, actions }: TopBarProps) {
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
  screen: { flex: 1 },
  valley: { paddingHorizontal: 22, paddingBottom: 202 },
  above: { position: "absolute", left: 0, right: 0, bottom: "100%", height: 600 },
  rest: { marginTop: -112, paddingHorizontal: 16, gap: 16 },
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
