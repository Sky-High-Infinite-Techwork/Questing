// The app the simulated phone run opens, and never any other build. It is the usual app, always in early
// January, and its addresses are looked up in a list of our own. No screen in the app uses saved answers yet, so when the run asks, one stands in for Home.
import { NavigationContainer } from "@react-navigation/native";
import { createNativeStackNavigator } from "@react-navigation/native-stack";
import { useEffect, useState, useSyncExternalStore } from "react";
import { ScrollView } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import App from "../App";
import { useRead } from "../data/use-read";
import { AddressLookupContext } from "../location/address-lookup";
import { FixedLookContext } from "../look/use-view";
import { Text } from "../theme/text";
import { useTheme } from "../theme/theme";
import { SkeletonRows } from "../ui/skeleton";
import { LoadProblem } from "../ui/states";
import { StatusLine } from "../ui/status-line";
import { addressStandIn } from "./address-stand-in";
import { lookAtStandIn, people, watchStandIn } from "./outbox-check";
import "./probe";
import { storeIsFree } from "./store-check";

/** Snow falls in full, day and night. In some looks only the grass sways, too little to always show in pictures. */
const EARLY_JANUARY = 0;

const Stack = createNativeStackNavigator<Record<"Account", undefined>>();

export default function JourneyApp() {
  const isStandInShown = useSyncExternalStore(watchStandIn, lookAtStandIn);
  const [isFree, setIsFree] = useState(false);
  useEffect(() => {
    void storeIsFree.then(() => {
      setIsFree(true);
    });
  }, []);
  if (!isFree) return null;
  return (
    <FixedLookContext value={EARLY_JANUARY}>
      <AddressLookupContext value={addressStandIn}>
        <App phonePeople={people} {...(isStandInShown && { home: <StandIn /> })} />
      </AddressLookupContext>
    </FixedLookContext>
  );
}

function StandIn() {
  return (
    <NavigationContainer>
      <Stack.Navigator screenOptions={{ headerShown: false }}>
        <Stack.Screen name="Account" component={AccountScreen} />
      </Stack.Navigator>
    </NavigationContainer>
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
