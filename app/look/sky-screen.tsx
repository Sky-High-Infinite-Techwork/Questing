// A scrolling screen that opens on the valley.
import { StatusBar } from "expo-status-bar";
import type { ReactNode } from "react";
import { ScrollView, StyleSheet, type TextStyle, useWindowDimensions, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import type { Weather } from "./paint";
import { Scenery } from "./scenery";
import { useView } from "./use-view";

/** The room the top bar takes under the phone's own status bar. */
const BAR = 62;

/** For white words over the sky: keeps them clear when the sun or moon passes behind. */
export const skyWords: TextStyle = {
  color: "#FFFFFF",
  textShadowColor: "rgba(3, 12, 34, 0.95)",
  textShadowOffset: { width: 0, height: 0 },
  textShadowRadius: 4,
};

interface Props {
  weather: Weather;
  /** The words in the sky. */
  heading: ReactNode;
  /** What follows. It starts over the foot of the valley. */
  children?: ReactNode;
  /** Room at the end, so the last row scrolls clear of the tab bar. */
  endSpace: number;
  /** Set while the screen is out of sight. */
  isPaused: boolean;
}

export function SkyScreen({ weather, heading, children, endSpace, isPaused }: Props) {
  const { top } = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const view = useView(weather, isPaused);

  return (
    <View style={styles.screen}>
      {!isPaused && <StatusBar style="light" />}
      <ScrollView contentContainerStyle={{ paddingBottom: endSpace }}>
        <View style={[styles.valley, { minHeight: top + 366, paddingTop: top + BAR }]}>
          {/* Pulling the screen down past its top shows more sky. */}
          <View style={[styles.above, { backgroundColor: view.scene.sky[0] }]} />
          <Scenery view={view} width={width} />
          {heading}
        </View>
        <View style={styles.rest}>{children}</View>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  valley: { paddingHorizontal: 22, paddingBottom: 202 },
  above: { position: "absolute", left: 0, right: 0, bottom: "100%", height: 600 },
  rest: { marginTop: -112, paddingHorizontal: 16, gap: 16 },
});
