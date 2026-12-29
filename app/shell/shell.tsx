// The app's frame: the four tabs, and the screens that open over them.
// A section adds its screens here and in routes.ts, in a small PR of its own.
import { type BottomTabBarProps, createBottomTabNavigator } from "@react-navigation/bottom-tabs";
import {
  DefaultTheme,
  NavigationContainer,
  type NavigationProp,
  useIsFocused,
  useNavigation,
  useRoute,
} from "@react-navigation/native";
import {
  createNativeStackNavigator,
  type NativeStackScreenProps,
} from "@react-navigation/native-stack";
import type { ReactNode } from "react";
import { ScrollView, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { BuildLine } from "../build-info/build-line";
import { Home } from "../screens/home/home";
import { Quest } from "../screens/quest/quest";
import { useSignIn } from "../session/use-sign-in";
import { Text } from "../theme/text";
import { useTheme } from "../theme/theme";
import { Dock, useDockSpace } from "./dock";
import type { Routes, TabName } from "./routes";

const Stack = createNativeStackNavigator<Routes>();
const Tab = createBottomTabNavigator<Record<TabName, undefined>>();

export function Shell() {
  const { colorMode, colors } = useTheme();
  return (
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
        <Stack.Screen name="Quest" component={QuestOverTabs} />
        <Stack.Group screenOptions={{ headerShown: true, headerBackTitle: "Back" }}>
          <Stack.Screen
            name="PostQuest"
            component={ComingSoonOverTabs}
            options={{ title: "Post a quest" }}
          />
          <Stack.Screen
            name="VerifyId"
            component={ComingSoonOverTabs}
            options={{ title: "Verify your ID" }}
          />
        </Stack.Group>
      </Stack.Navigator>
    </NavigationContainer>
  );
}

const renderDock = (props: BottomTabBarProps) => <Dock {...props} />;

function Tabs() {
  return (
    <Tab.Navigator tabBar={renderDock} screenOptions={{ headerShown: false }}>
      <Tab.Screen name="Home" component={HomeTab} />
      <Tab.Screen name="Map" component={ComingSoon} />
      <Tab.Screen name="Quests" component={ComingSoon} />
      <Tab.Screen name="Profile" component={ProfileComingSoon} />
    </Tab.Navigator>
  );
}

function HomeTab() {
  const { place, send, keepAccount } = useSignIn();
  const navigation = useNavigation<NavigationProp<Routes>>();
  return (
    <Home
      account={place.at === "home" ? place.account : null}
      load={(input) => send("loadMyAccount", input)}
      onLoaded={keepAccount}
      onFindWork={() => {
        navigation.navigate("Tabs", { screen: "Map" });
      }}
      onPostQuest={() => {
        navigation.navigate("PostQuest");
      }}
      onVerifyId={() => {
        navigation.navigate("VerifyId");
      }}
      endSpace={useDockSpace()}
      isPaused={!useIsFocused()}
    />
  );
}

function QuestOverTabs({ navigation, route }: NativeStackScreenProps<Routes, "Quest">) {
  return (
    <Quest
      questId={route.params.questId}
      onBack={navigation.goBack}
      onFindWork={() => {
        navigation.popTo("Tabs", { screen: "Map" });
      }}
      isPaused={!useIsFocused()}
    />
  );
}

/** Holds the place of a screen over the tabs until its section builds it. The phone's own bar has the way back. */
function ComingSoonOverTabs() {
  return (
    <View style={{ padding: 18 }}>
      <Text color="muted">Coming soon.</Text>
    </View>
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
