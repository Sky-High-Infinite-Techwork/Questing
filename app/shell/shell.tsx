// The app's frame: the four tabs, and the screens that open over them.
// A section adds its screens here and in routes.ts, in a small PR of its own.
import {
  type BottomTabBarProps,
  type BottomTabScreenProps,
  createBottomTabNavigator,
} from "@react-navigation/bottom-tabs";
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
import { type ReactNode, use } from "react";
import { ScrollView, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { BuildLine } from "../build-info/build-line";
import { ReadsContext } from "../data/use-read";
import { AccountPage } from "../screens/accounts/standing/account-page";
import { useStanding } from "../screens/accounts/standing/use-standing";
import { Home } from "../screens/home/home";
import type { Draft } from "../screens/posting/form/draft";
import { FormFrame } from "../screens/posting/form/form-frame";
import { PostAgain } from "../screens/posting/form/post-again";
import { PostQuest } from "../screens/posting/form/post-quest";
import { YourPost } from "../screens/posting/manage/your-post";
import { Posted } from "../screens/posting/posted/posted";
import { Quest } from "../screens/quest/quest";
import { Quests } from "../screens/quests/quests";
import { useSignIn } from "../session/use-sign-in";
import { Text } from "../theme/text";
import { useTheme } from "../theme/theme";
import { Dock, useDockSpace } from "./dock";
import type { Routes, TabRoutes } from "./routes";

const Stack = createNativeStackNavigator<Routes>();
const Tab = createBottomTabNavigator<TabRoutes>();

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
        <Stack.Screen name="PostQuest" component={PostQuestOverTabs} />
        <Stack.Screen name="QuestPosted" component={QuestPosted} />
        <Stack.Screen name="YourPost" component={YourPostOverTabs} />
        <Stack.Group screenOptions={{ headerShown: true, headerBackTitle: "Back" }}>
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
      <Tab.Screen name="Quests" component={QuestsTab} />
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

/** Quests reads saved answers, which are there only once a person is signed in. */
function QuestsTab(props: BottomTabScreenProps<TabRoutes, "Quests">) {
  return use(ReadsContext) ? <OpenQuests {...props} /> : <ComingSoon />;
}

function OpenQuests({ route, navigation: tabs }: BottomTabScreenProps<TabRoutes, "Quests">) {
  const navigation = useNavigation<NavigationProp<Routes>>();
  return (
    <Quests
      side={route.params?.side ?? "working"}
      onSide={(side) => {
        tabs.setParams({ side });
      }}
      onFindWork={() => {
        tabs.navigate("Map");
      }}
      onPostQuest={() => {
        navigation.navigate("PostQuest");
      }}
      onOpenPost={(questId) => {
        navigation.navigate("YourPost", { questId });
      }}
      onPickTime={(questId) => {
        navigation.navigate("YourPost", { questId, pickTime: true });
      }}
      onChangeWaiting={(outboxId) => {
        navigation.navigate("PostQuest", { outboxId });
      }}
      onPostAgain={(againId) => {
        navigation.navigate("PostQuest", { againId });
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
  const { place } = useSignIn();
  const { questId } = route.params;
  return (
    <Quest
      questId={questId}
      ownId={place.at === "home" ? (place.account?.accountId ?? null) : null}
      onOwn={() => {
        navigation.replace("YourPost", { questId });
      }}
      onBack={navigation.goBack}
      onFindWork={() => {
        navigation.popTo("Tabs", { screen: "Map" });
      }}
      isPaused={!useIsFocused()}
    />
  );
}

/** The post is saved on this phone, so this too waits until a person is signed in. */
function PostQuestOverTabs(screen: NativeStackScreenProps<Routes, "PostQuest">) {
  return use(ReadsContext) ? <OpenPostQuest {...screen} /> : <ComingSoon />;
}

/** A paused or closed person sees why instead of the form, also with no signal. */
function OpenPostQuest({ navigation, route }: NativeStackScreenProps<Routes, "PostQuest">) {
  const { place } = useSignIn();
  const start = route.params;
  if (useStanding() !== "fine")
    return (
      <FormFrame onClose={navigation.goBack} isPage>
        <AccountPage />
      </FormFrame>
    );
  const form = (again?: Draft) => (
    <PostQuest
      again={again}
      outboxId={start && "outboxId" in start ? start.outboxId : undefined}
      extraWork={start && "extraWork" in start ? start.extraWork : undefined}
      account={place.at === "home" ? place.account : null}
      onClose={navigation.goBack}
      onPosted={(posted) => {
        navigation.replace("QuestPosted", posted);
      }}
      onVerifyId={() => {
        navigation.navigate("VerifyId");
      }}
    />
  );
  if (!start || !("againId" in start)) return form();
  return (
    <PostAgain questId={start.againId} onClose={navigation.goBack}>
      {form}
    </PostAgain>
  );
}

/** Reads saved answers too. */
function YourPostOverTabs(screen: NativeStackScreenProps<Routes, "YourPost">) {
  return use(ReadsContext) ? <OpenYourPost {...screen} /> : <ComingSoon />;
}

function OpenYourPost({ navigation, route }: NativeStackScreenProps<Routes, "YourPost">) {
  const { questId, pickTime = false } = route.params;
  return (
    <YourPost
      questId={questId}
      picksTime={pickTime}
      onBack={navigation.goBack}
      onPostAsNew={(extraWork) => {
        navigation.navigate("PostQuest", { extraWork });
      }}
      onPostAgain={() => {
        navigation.navigate("PostQuest", { againId: questId });
      }}
      isPaused={!useIsFocused()}
    />
  );
}

function QuestPosted({ route, navigation }: NativeStackScreenProps<Routes, "QuestPosted">) {
  return (
    <Posted
      {...route.params}
      onSeeQuests={() => {
        navigation.popTo("Tabs", { screen: "Quests", params: { side: "posted" } });
      }}
      onHome={() => {
        navigation.popTo("Tabs", { screen: "Home" });
      }}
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
