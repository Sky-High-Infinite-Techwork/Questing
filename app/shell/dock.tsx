// The floating tab bar, with the small sun that travels to the tab a person is on.
import type { BottomTabBarProps } from "@react-navigation/bottom-tabs";
import { BlurView } from "expo-blur";
import { useState } from "react";
import { Animated, Platform, Pressable, StyleSheet, useWindowDimensions, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { useSpring } from "../theme/motion";
import { Text } from "../theme/text";
import { useTheme } from "../theme/theme";
import type { TabName } from "./routes";
import { TabIcon } from "./tab-icons";

const HEIGHT = 68;
const SIDE = 14;
const CORNER = 26;

/** An iPhone's home line sits under the dock. Android's buttons need the dock above them. */
function useDockBottom(): number {
  const { bottom } = useSafeAreaInsets();
  return Platform.OS === "ios" ? 20 : Math.max(20, bottom + 8);
}

/** The space a tab leaves at its end, so its last row can scroll clear of the dock. */
export function useDockSpace(): number {
  return useDockBottom() + HEIGHT + 24;
}

export function Dock({ state, descriptors, navigation }: BottomTabBarProps) {
  const { colorMode, colors } = useTheme();
  const { width } = useWindowDimensions();
  const bottom = useDockBottom();
  const tabWidth = (width - SIDE * 2) / state.routes.length;
  const sunX = useSpring(state.index * tabWidth);

  return (
    <View style={[styles.area, { height: bottom + HEIGHT + 32 }]} pointerEvents="box-none">
      <View
        style={[
          StyleSheet.absoluteFill,
          {
            backgroundImage: `linear-gradient(to bottom, ${colors.background}00, ${colors.background} 62%)`,
          },
        ]}
        pointerEvents="none"
      />
      <View style={[styles.dock, { bottom }]}>
        <View
          style={[
            StyleSheet.absoluteFill,
            styles.glass,
            { backgroundColor: Platform.OS === "ios" ? "transparent" : colors.dock },
          ]}
        >
          {Platform.OS === "ios" && (
            <BlurView intensity={60} tint={colorMode} style={StyleSheet.absoluteFill}>
              <View style={[StyleSheet.absoluteFill, { backgroundColor: colors.dockGlass }]} />
            </BlurView>
          )}
        </View>
        <View
          style={[
            StyleSheet.absoluteFill,
            styles.glass,
            { boxShadow: `inset 0 0 0 1px ${colors.dockLine}` },
          ]}
        />
        <Animated.View
          style={[styles.sun, { width: tabWidth, transform: [{ translateX: sunX }] }]}
          pointerEvents="none"
        >
          <View
            style={[
              styles.sunGlow,
              {
                backgroundImage: `radial-gradient(ellipse at 50% 0%, ${colors.gold}42, ${colors.gold}00 70%)`,
              },
            ]}
          />
          <View
            style={[
              styles.sunLine,
              { backgroundColor: colors.gold, boxShadow: `0 0 14px 2px ${colors.gold}B3` },
            ]}
          />
        </Animated.View>
        <View style={styles.tabs} accessibilityRole="tablist">
          {state.routes.map((route, index) => {
            const isCurrent = index === state.index;
            return (
              <Tab
                key={route.key}
                name={route.name as TabName}
                isCurrent={isCurrent}
                hasNews={descriptors[route.key]?.options.tabBarBadge !== undefined}
                onPress={() => {
                  // Screens listen for this to scroll to the top when their own tab is tapped.
                  const press = navigation.emit({
                    type: "tabPress",
                    target: route.key,
                    canPreventDefault: true,
                  });
                  if (!isCurrent && !press.defaultPrevented) {
                    navigation.navigate(route.name);
                  }
                }}
              />
            );
          })}
        </View>
      </View>
    </View>
  );
}

interface TabProps {
  name: TabName;
  isCurrent: boolean;
  hasNews: boolean;
  onPress: () => void;
}

function Tab({ name, isCurrent, hasNews, onPress }: TabProps) {
  const { colors } = useTheme();
  const [isPressed, setIsPressed] = useState(false);
  const usualScale = isCurrent ? 1.12 : 1;
  const scale = useSpring(isPressed ? 0.84 : usualScale);
  const color = isCurrent ? "accentText" : "dockIcon";

  return (
    <Pressable
      style={styles.tab}
      onPress={onPress}
      onPressIn={() => {
        setIsPressed(true);
      }}
      onPressOut={() => {
        setIsPressed(false);
      }}
      accessibilityRole="tab"
      accessibilityLabel={hasNews ? `${name}, something new` : name}
      accessibilityState={{ selected: isCurrent }}
    >
      <Animated.View style={{ transform: [{ scale }] }}>
        <TabIcon name={name} color={colors[color]} />
        {hasNews && (
          <View style={[styles.news, { backgroundColor: colors.gold, borderColor: colors.dock }]} />
        )}
      </Animated.View>
      {/* The four names share one row, so they stop growing before they would be cut off. */}
      <Text
        kind="tab"
        weight={isCurrent ? "bold" : "semibold"}
        color={color}
        numberOfLines={1}
        maxFontSizeMultiplier={1.35}
      >
        {name}
      </Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  area: { position: "absolute", left: 0, right: 0, bottom: 0 },
  dock: {
    position: "absolute",
    left: SIDE,
    right: SIDE,
    height: HEIGHT,
    borderRadius: CORNER,
    boxShadow: "0 18px 40px -12px rgba(2, 8, 22, 0.5)",
  },
  glass: { borderRadius: CORNER, overflow: "hidden" },
  sun: { position: "absolute", top: 0, bottom: 0, left: 0, alignItems: "center" },
  sunGlow: { position: "absolute", top: 0, width: 78, height: 46 },
  sunLine: {
    top: -1,
    width: 30,
    height: 3.5,
    borderBottomLeftRadius: 4,
    borderBottomRightRadius: 4,
  },
  tabs: { flex: 1, flexDirection: "row" },
  tab: { flex: 1, alignItems: "center", justifyContent: "center", gap: 4, paddingTop: 4 },
  news: {
    position: "absolute",
    top: -4,
    right: -7,
    width: 13,
    height: 13,
    borderRadius: 7,
    borderWidth: 2,
  },
});
