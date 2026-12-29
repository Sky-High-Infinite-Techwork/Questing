// A scrolling screen that opens on the valley. Its top bar folds to a slim one as the screen scrolls.
import { StatusBar } from "expo-status-bar";
import type { ReactNode } from "react";
import {
  Animated,
  RefreshControl,
  StyleSheet,
  useAnimatedValue,
  useWindowDimensions,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import type { Weather } from "./paint";
import { Scenery } from "./scenery";
import { BAR, TopBar } from "./top-bar";
import { useView } from "./use-view";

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

const styles = StyleSheet.create({
  screen: { flex: 1 },
  valley: { paddingHorizontal: 22, paddingBottom: 202 },
  above: { position: "absolute", left: 0, right: 0, bottom: "100%", height: 600 },
  rest: { marginTop: -112, paddingHorizontal: 16, gap: 16 },
});
