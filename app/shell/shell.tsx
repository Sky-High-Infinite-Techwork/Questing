// The app's frame: the four tabs, and the screens that open over them.
// A section adds its screens here and in routes.ts, in a small PR of its own.
import { type BottomTabBarProps, createBottomTabNavigator } from "@react-navigation/bottom-tabs";
import {
  DefaultTheme,
  NavigationContainer,
  useIsFocused,
  useRoute,
} from "@react-navigation/native";
import { createNativeStackNavigator } from "@react-navigation/native-stack";
import { StatusBar } from "expo-status-bar";
import type { ReactNode } from "react";
import { ScrollView, View } from "react-native";
import { SafeAreaProvider, useSafeAreaInsets } from "react-native-safe-area-context";

import { BuildLine } from "../build-info/build-line";
import { SkyScreen, skyWords } from "../look/sky-screen";
import { Text } from "../theme/text";
import { useTheme } from "../theme/theme";
import { Dock, useDockSpace } from "./dock";
import type { Routes, TabName } from "./routes";

const Stack = createNativeStackNavigator<Routes>();
const Tab = createBottomTabNavigator<Record<TabName, undefined>>();

export function Shell() {
  const { colorMode, colors } = useTheme();
  return (
    <SafeAreaProvider>
      <StatusBar style={colorMode === "dark" ? "light" : "dark"} />
      <NavigationContainer
        theme={{
          ...DefaultTheme,
          dark: colorMode === "dark",
          colors: {
            primary: colors.accent,
            background: colors.background,
            card: colors.surface,
            text: colors.ink,
            border: colors.line,
            notification: colors.gold,
          },
        }}
      >
        <Stack.Navigator screenOptions={{ headerShown: false }}>
          <Stack.Screen name="Tabs" component={Tabs} />
        </Stack.Navigator>
      </NavigationContainer>
    </SafeAreaProvider>
  );
}

const renderDock = (props: BottomTabBarProps) => <Dock {...props} />;

function Tabs() {
  return (
    <Tab.Navigator tabBar={renderDock} screenOptions={{ headerShown: false }}>
      <Tab.Screen name="Home" component={HomeComingSoon} />
      <Tab.Screen name="Map" component={ComingSoon} />
      <Tab.Screen name="Quests" component={ComingSoon} />
      <Tab.Screen name="Profile" component={ProfileComingSoon} />
    </Tab.Navigator>
  );
}

/** Holds Home's place, already under the valley sky, until its section builds the real screen. */
function HomeComingSoon() {
  return (
    <SkyScreen
      // The live weather feed is not built yet, so the sky follows the season and the hour.
      weather="clear"
      title={
        <Text kind="heading" style={skyWords}>
          Questing
        </Text>
      }
      heading={
        <>
          <Text kind="screenTitle" accessibilityRole="header" style={skyWords}>
            Home
          </Text>
          <Text style={skyWords}>Coming soon.</Text>
        </>
      }
      endSpace={useDockSpace()}
      isPaused={!useIsFocused()}
    />
  );
}

/** Holds a tab's place until its section builds the real screen. */
function ComingSoon({ children }: { children?: ReactNode }) {
  const { top } = useSafeAreaInsets();
  const dockSpace = useDockSpace();
  return (
    <ScrollView
      contentContainerStyle={{
        flexGrow: 1,
        paddingTop: top + 16,
        paddingBottom: dockSpace,
        paddingHorizontal: 18,
        gap: 4,
      }}
    >
      <Text kind="screenTitle" accessibilityRole="header">
        {useRoute().name}
      </Text>
      <Text color="muted">Coming soon.</Text>
      {children}
    </ScrollView>
  );
}

/** The build line stays here until settings-help puts it on Help. */
function ProfileComingSoon() {
  return (
    <ComingSoon>
      <View style={{ marginTop: "auto" }}>
        <BuildLine />
      </View>
    </ComingSoon>
  );
}
