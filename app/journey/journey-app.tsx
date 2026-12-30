// The app the simulated phone run opens, and never any other build. It is the usual app, always in early
// January, until the run asks to see someone's account. No screen in the app uses saved answers yet, so this one stands in.
import { NavigationContainer } from "@react-navigation/native";
import { createNativeStackNavigator } from "@react-navigation/native-stack";
import { useEffect, useState, useSyncExternalStore } from "react";
import { ScrollView } from "react-native";
import { SafeAreaProvider, useSafeAreaInsets } from "react-native-safe-area-context";

import App from "../App";
import { ReadsContext, useRead } from "../data/use-read";
import { FixedLookContext } from "../look/use-view";
import { Text } from "../theme/text";
import { ThemeProvider, useTheme } from "../theme/theme";
import { SkeletonRows } from "../ui/skeleton";
import { LoadProblem } from "../ui/states";
import { StatusLine } from "../ui/status-line";
import { askForMap, keptMapSetup, MapProof } from "./map-proof";
import { lookAtShownReads, watchShownReads } from "./outbox-check";
import "./probe";

/** Snow falls in full, day and night. In some looks only the grass sways, too little to always show in pictures. */
const EARLY_JANUARY = 0;

const Stack = createNativeStackNavigator<Record<"Account", undefined>>();

export default function JourneyApp() {
  const reads = useSyncExternalStore(watchShownReads, lookAtShownReads);
  const [showsMap, setShowsMap] = useState(() => keptMapSetup() !== null);
  useEffect(() => {
    void askForMap().then((isAsked) => {
      if (isAsked) setShowsMap(true);
    });
  }, []);
  if (showsMap) return <MapProof />;
  if (!reads)
    return (
      <FixedLookContext value={EARLY_JANUARY}>
        <App />
      </FixedLookContext>
    );
  return (
    <ThemeProvider>
      <SafeAreaProvider>
        <ReadsContext value={reads}>
          <NavigationContainer>
            <Stack.Navigator screenOptions={{ headerShown: false }}>
              <Stack.Screen name="Account" component={AccountScreen} />
            </Stack.Navigator>
          </NavigationContainer>
        </ReadsContext>
      </SafeAreaProvider>
    </ThemeProvider>
  );
}

function AccountScreen() {
  const { colors } = useTheme();
  const { top } = useSafeAreaInsets();
  return (
    <ScrollView
      style={{ backgroundColor: colors.background }}
      contentContainerStyle={{ paddingTop: top + 16, paddingHorizontal: 18, gap: 12 }}
    >
      <Text kind="screenTitle" accessibilityRole="header">
        Saved answers
      </Text>
      <Account />
    </ScrollView>
  );
}

function Account() {
  const account = useRead("loadMyAccount", {});
  switch (account.status) {
    case "opening":
      return null;
    case "loading":
      return <SkeletonRows label="Loading your account" count={1} />;
    case "failed":
      return <LoadProblem what="your account" onRetry={account.onPull} />;
    case "gone":
      return <Text>{account.message}</Text>;
    case "ready":
      return (
        <>
          <StatusLine
            status={account.update}
            {...(account.savedAt && { savedAt: account.savedAt })}
          />
          <Text>{`${account.data.firstName} in ${account.data.town ?? "no town"}`}</Text>
        </>
      );
  }
}
