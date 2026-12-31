import { NavigationContainer } from "@react-navigation/native";
import {
  createNativeStackNavigator,
  type NativeStackScreenProps,
} from "@react-navigation/native-stack";
import { fireEvent, screen } from "@testing-library/react-native";
import { useState } from "react";
import { ScrollView } from "react-native";

import { useTheme } from "../../../theme/theme";
import { Button } from "../../../ui/button";
import { show } from "../../../ui/testing";
import { NotificationSettings } from "./notifications";
import { change, fixture, reconcile } from "./preferences";

jest.mock("@expo-google-fonts/national-park/useFonts", () => ({ useFonts: () => [true, null] }));
jest.mock(
  "react-native-safe-area-context",
  () => jest.requireActual<{ default: object }>("react-native-safe-area-context/jest/mock").default,
);

jest.mock("react-native/Libraries/Utilities/useWindowDimensions", () => ({
  __esModule: true,
  default: () => ({ width: 320, height: 640, scale: 2, fontScale: 1 }),
}));

function firstTap(state: ReturnType<typeof fixture>) {
  const [tap] = state.queue;
  if (!tap) throw new Error("Expected a waiting tap");
  return tap;
}

const initial = fixture("Afton", 1250);
type Routes = { Profile: undefined; Sheet: undefined; Settings: undefined };
const Stack = createNativeStackNavigator<Routes>();
const press = (name: string, role: "button" | "switch" | "radio" = "button") =>
  fireEvent.press(screen.getByRole(role, { name }));
const toggle = (name: string) => press(name, "switch");
const selected = (name: string) => screen.getByRole("radio", { name, checked: true });

function Entry({ shortcut = false }) {
  const [state, update] = useState(initial);
  const { changeAppearance } = useTheme();
  const entry = shortcut ? "Notification settings" : "Settings and help";
  const source = shortcut ? "Sheet" : "Profile";
  function open(navigation: NativeStackScreenProps<Routes, "Profile" | "Sheet">["navigation"]) {
    changeAppearance({ largerText: true, colorMode: "dark" });
    navigation.navigate("Settings");
  }
  return (
    <NavigationContainer>
      <Stack.Navigator screenOptions={{ headerShown: false, animation: "none" }}>
        <Stack.Screen name={source}>
          {({ navigation }: NativeStackScreenProps<Routes, "Profile" | "Sheet">) => (
            <Button
              label={entry}
              onPress={() => {
                open(navigation);
              }}
            />
          )}
        </Stack.Screen>
        <Stack.Screen name="Settings">
          {({ navigation }: NativeStackScreenProps<Routes, "Settings">) => (
            <ScrollView>
              <Button label="Back" onPress={navigation.goBack} />
              <NotificationSettings state={state} update={update} status="noSignal" />
            </ScrollView>
          )}
        </Stack.Screen>
      </Stack.Navigator>
    </NavigationContainer>
  );
}

test("Profile opens all four switches on, with the current area and independent offline previews", async () => {
  await show(<Entry />);
  await press("Settings and help");
  expect(screen.getByText("Within 1,250 mi of Afton")).toHaveStyle({ fontSize: 13 * 1.24 });
  expect(screen.getAllByRole("switch", { checked: true })).toHaveLength(4);
  for (const name of ["New quests near me", "Messages", "Favorites", "Payouts"]) {
    await toggle(name);
    expect(screen.getByRole("switch", { name })).not.toBeChecked();
  }
  expect(screen.getAllByText("Waiting to send.")).toHaveLength(4);
  await toggle("Messages");
  await toggle("Messages");
  await press("Back");
  await press("Settings and help");
  expect(screen.getAllByRole("switch", { checked: false })).toHaveLength(5);
});

test("the sheet shortcut reaches the same choices, including remembered quiet hours", async () => {
  await show(<Entry shortcut />);
  await press("Notification settings");
  expect(screen.getByText(/phone’s own settings/)).toBeVisible();
  expect(screen.queryByRole("radio")).toBeNull();
  await toggle("Quiet hours");
  expect(selected("10 PM")).toBeVisible();
  expect(selected("7 AM")).toBeVisible();
  expect(screen.getAllByRole("radio")).toHaveLength(7);
  await press("9 PM", "radio");
  await press("8 AM", "radio");
  await toggle("Quiet hours");
  expect(screen.queryByText("Mountain time")).toBeNull();
  await toggle("Quiet hours");
  expect(screen.getByText("Mountain time")).toBeVisible();
  expect(selected("9 PM")).toBeVisible();
  expect(selected("8 AM")).toBeVisible();
  expect(screen.getByText(/Your last saved hours still apply/)).toBeVisible();
  await press("Back");
  expect(screen.getByText("Notification settings")).toBeVisible();
});

test("queued taps keep their original revision and order, including repeats on the same field", () => {
  const twice = change(change(initial, "notifyMessages", true), "notifyMessages", true);
  let state = change(twice, "notifyMessages", true);
  expect(state.queue.map(({ patch, seen }) => ({ patch, seen }))).toEqual(
    [false, true, false].map((notifyMessages) => ({ patch: { notifyMessages }, seen: 0 })),
  );
  for (const request of state.queue) {
    state = reconcile(
      state,
      request,
      { ...state.saved, ...request.patch, revision: state.saved.revision + 1 },
      "accepted",
    );
    expect(state.current.notifyMessages).toBe(false);
  }
  expect(state.queue).toHaveLength(0);
});

test("another phone wins a waiting conflict without losing a different local edit", () => {
  const first = change(initial, "notifyNearby", true);
  const both = change(first, "notifyPayouts", true);
  const newer = { ...initial.saved, revision: 3, town: "Alpine" };
  const resolved = reconcile(both, firstTap(both), newer, "skipped");
  expect(resolved.current).toMatchObject({
    town: "Alpine",
    notifyNearby: true,
    notifyPayouts: false,
  });
  expect(resolved.queue).toEqual([both.queue[1]]);
  expect(firstTap(resolved)).toMatchObject({ seen: 0, patch: { notifyPayouts: false } });
  expect(reconcile(resolved, firstTap(resolved), initial.saved, "accepted")).toBe(resolved);
  expect(reconcile(resolved, firstTap(both), initial.saved, "accepted")).toBe(resolved);
});

test("an immediate conflict retries only once with the new revision, a refusal restores saved values", async () => {
  const sent = change(initial, "quiet", false);
  const newer = { ...initial.saved, revision: 1 };
  const retry = reconcile(sent, firstTap(sent), newer, "skipped");
  expect(retry.queue[0]).toMatchObject({
    seen: 1,
    patch: { quiet: { on: true, start: 10, end: 7 } },
  });
  expect(reconcile(retry, firstTap(retry), newer, "skipped").queue).toHaveLength(0);
  const refused = reconcile(retry, firstTap(retry), newer, "refused");
  await show(<NotificationSettings state={refused} update={jest.fn()} status="failed" />);
  expect(screen.getByRole("switch", { name: "Quiet hours" })).not.toBeChecked();
  expect(screen.getByText("Couldn’t save this. Try again.")).toBeVisible();
});

test("without a first answer never invent switch values, and allow retry", async () => {
  const retry = jest.fn();
  await show(<NotificationSettings status="updating" retry={retry} />);
  expect(screen.getByRole("progressbar")).toBeVisible();
  await show(<NotificationSettings status="noSignal" retry={retry} />);
  expect(screen.getByText("Connect to load your settings.")).toBeVisible();
  await show(<NotificationSettings status="failed" retry={retry} />);
  expect(screen.queryByRole("switch")).toBeNull();
  await press("Try again");
  expect(retry).toHaveBeenCalledTimes(1);
});
