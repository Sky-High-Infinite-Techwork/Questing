// A scrolling screen about one job. It opens on the picture of its kind of work, with the words on a
// sheet over the foot of it, and can hold buttons at the bottom.
import { isJobType } from "@questing/shared/job-types";
import { StatusBar } from "expo-status-bar";
import { type ReactNode, useState } from "react";
import {
  Animated,
  RefreshControl,
  StyleSheet,
  useAnimatedValue,
  useWindowDimensions,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { useReduceMotion } from "../theme/motion";
import { useTheme } from "../theme/theme";
import { jobColors } from "../ui/job-colors";
import { JobPicture } from "../ui/job-picture";
import { Snowfall } from "./air";
import { BAR, TopBar } from "./top-bar";

/** How tall the picture stands, and how much of it slides under its box's top edge. */
const PICTURE = 488;
const HIDDEN = 92;
/** The picture moves this much slower than the words. */
const DRIFT = 0.32;
/** The box is drawn for a status bar this tall. A shorter one hides a little more sky. */
const STATUS_BAR = 52;

interface Props {
  /** Null until the job has loaded. Then it opens on plain sky. */
  jobType: string | null;
  /** The left and right ends of the top bar. */
  title: ReactNode;
  actions?: ReactNode;
  children?: ReactNode;
  /** Buttons that stay at the bottom while the rest scrolls. */
  buttons?: ReactNode;
  /** Set while the screen is out of sight. */
  isPaused: boolean;
  /** Lets a person pull the screen down to load it again. The spinner stays up until it is done. */
  refresh: { isRunning: boolean; onPull: () => void };
}

export function JobScreen({
  jobType,
  title,
  actions,
  children,
  buttons,
  isPaused,
  refresh,
}: Props) {
  const { top, bottom } = useSafeAreaInsets();
  const { appearance, colorMode, colors } = useTheme();
  const { sk1 } = jobColors[appearance.palette][colorMode];
  const scrolled = useAnimatedValue(0);
  const [buttonsHeight, setButtonsHeight] = useState(0);

  return (
    <View style={[styles.screen, { backgroundColor: colors.background }]}>
      {!isPaused && <StatusBar style="light" />}
      <Animated.ScrollView
        testID="job screen"
        contentContainerStyle={styles.content}
        onScroll={Animated.event([{ nativeEvent: { contentOffset: { y: scrolled } } }], {
          useNativeDriver: true,
        })}
        scrollEventThrottle={16}
        refreshControl={
          <RefreshControl
            refreshing={refresh.isRunning}
            onRefresh={refresh.onPull}
            tintColor="#FFFFFF"
            // Below the bar, where the phone's camera does not cover the spinner.
            progressViewOffset={top + BAR}
          />
        }
      >
        <View style={{ marginTop: Math.min(top, STATUS_BAR) - STATUS_BAR }}>
          {/* Pulling the screen down past its top shows more sky. */}
          <View style={[styles.above, { backgroundColor: sk1 }]} />
          <Picture jobType={jobType} scrolled={scrolled} isPaused={isPaused} />
        </View>
        <View
          testID="sheet"
          style={[
            styles.sheet,
            {
              backgroundColor: colors.background,
              paddingBottom: buttons ? buttonsHeight + 8 : bottom + 40,
            },
          ]}
        >
          {children}
        </View>
      </Animated.ScrollView>
      <TopBar scrolled={scrolled} color={sk1} title={title} actions={actions} />
      {buttons && (
        <View
          testID="held buttons"
          pointerEvents="box-none"
          onLayout={({ nativeEvent }) => {
            setButtonsHeight(nativeEvent.layout.height);
          }}
          style={[
            styles.buttons,
            {
              paddingBottom: Math.max(bottom, 16) + 8,
              backgroundImage: `linear-gradient(to bottom, ${colors.background}00, ${colors.background} 26px)`,
            },
          ]}
        >
          {buttons}
        </View>
      )}
    </View>
  );
}

interface PictureProps {
  jobType: string | null;
  scrolled: Animated.Value;
  isPaused: boolean;
}

function Picture({ jobType, scrolled, isPaused }: PictureProps) {
  const { width } = useWindowDimensions();
  const { appearance, colorMode } = useTheme();
  const { sk1, sk2, sk3 } = jobColors[appearance.palette][colorMode];
  const reduceMotion = useReduceMotion();
  const drift = scrolled.interpolate({
    inputRange: [0, 1],
    outputRange: [0, DRIFT],
    extrapolateLeft: "clamp",
  });
  return (
    <View
      style={styles.picture}
      pointerEvents="none"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    >
      <Animated.View style={{ marginTop: -HIDDEN, transform: [{ translateY: drift }] }}>
        {/* A newer server may know kinds of work this app has no picture for. */}
        {jobType !== null && isJobType(jobType) ? (
          <JobPicture jobType={jobType} width={width} height={PICTURE} />
        ) : (
          <View
            style={{
              height: PICTURE,
              backgroundImage: `linear-gradient(to bottom, ${sk1}, ${sk2} 45%, ${sk3})`,
            }}
          />
        )}
      </Animated.View>
      {jobType === "Snow removal" && !reduceMotion && !isPaused && (
        <Snowfall height={styles.picture.height} />
      )}
      {/* Keeps the phone's clock and the top bar readable. */}
      <View style={[styles.shade, { backgroundImage: `linear-gradient(${sk1}B3, ${sk1}00)` }]} />
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  content: { flexGrow: 1 },
  above: { position: "absolute", left: 0, right: 0, bottom: "100%", height: 600 },
  picture: { height: 398, overflow: "hidden" },
  shade: { position: "absolute", top: 0, left: 0, right: 0, height: 130 },
  sheet: {
    flexGrow: 1,
    marginTop: -52,
    paddingTop: 26,
    borderTopLeftRadius: 34,
    borderTopRightRadius: 34,
  },
  buttons: {
    position: "absolute",
    left: 0,
    right: 0,
    bottom: 0,
    paddingTop: 30,
    paddingHorizontal: 18,
    gap: 8,
  },
});
