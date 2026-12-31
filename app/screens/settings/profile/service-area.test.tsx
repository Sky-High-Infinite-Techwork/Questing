// Profile and Settings callers share one in-memory area and a native stack.
import { serviceTowns } from "@questing/shared/service-area";
import { NavigationContainer } from "@react-navigation/native";
import {
  createNativeStackNavigator,
  type NativeStackScreenProps,
} from "@react-navigation/native-stack";
import { fireEvent, screen } from "@testing-library/react-native";
import { useState } from "react";
import { ScrollView } from "react-native";

import { Text } from "../../../theme/text";
import { Button } from "../../../ui/button";
import { show } from "../../../ui/testing";
import { ServiceArea, type Area } from "./service-area";

jest.mock("@expo-google-fonts/national-park/useFonts", () => ({ useFonts: () => [true, null] }));
jest.mock(
  "react-native-safe-area-context",
  () => jest.requireActual<{ default: object }>("react-native-safe-area-context/jest/mock").default,
);

const saved = { town: "Afton", travelRadiusMiles: 25, revision: 1, savedAt: new Date() };
const area: Area = { account: "one", saved };
type Routes = {
  Profile: undefined;
  Settings: undefined;
  Editor: { distanceOnly: boolean };
};
const Stack = createNativeStackNavigator<Routes>();
const tap = (name: string) => fireEvent.press(screen.getByRole("button", { name }));
const radio = (name: string) => screen.getByRole("radio", { name });
const box = () => screen.getByLabelText("How far you will go, in miles");
const submit = jest.fn();
const retry = jest.fn();
const onboard = jest.fn();
beforeEach(() => {
  jest.clearAllMocks();
});

function Entry({ initial = area, offline = false }: { initial?: Area; offline?: boolean }) {
  const [state, set] = useState(initial);
  const current = { ...state.saved, ...state.pending };
  return (
    <NavigationContainer>
      <Stack.Navigator screenOptions={{ headerShown: false, animation: "none" }}>
        <Stack.Screen name="Profile">
          {({ navigation }: NativeStackScreenProps<Routes, "Profile">) => (
            <Button
              label="Settings and help"
              onPress={() => {
                navigation.navigate("Settings");
              }}
            />
          )}
        </Stack.Screen>
        <Stack.Screen name="Settings">
          {({ navigation }: NativeStackScreenProps<Routes, "Settings">) => (
            <>
              <Text>
                {current.town} · {current.travelRadiusMiles} mi
              </Text>
              {(["Edit profile", "Service area", "How far you’ll go"] as const).map((label) => (
                <Button
                  key={label}
                  label={label}
                  onPress={() => {
                    navigation.navigate("Editor", { distanceOnly: label === "How far you’ll go" });
                  }}
                />
              ))}
            </>
          )}
        </Stack.Screen>
        <Stack.Screen name="Editor">
          {({ navigation, route }: NativeStackScreenProps<Routes, "Editor">) => (
            <ScrollView keyboardShouldPersistTaps="handled">
              <Button label="Back" onPress={navigation.goBack} />
              <ServiceArea
                area={state}
                distanceOnly={route.params.distanceOnly}
                status={offline ? "noSignal" : null}
                onboard={onboard}
                done={navigation.goBack}
                save={(patch) => {
                  submit(patch);
                  set(
                    offline
                      ? { ...initial, pending: patch }
                      : { account: initial.account, saved: { ...initial.saved, ...patch } },
                  );
                }}
              />
            </ScrollView>
          )}
        </Stack.Screen>
      </Stack.Navigator>
    </NavigationContainer>
  );
}

async function open(entry = "Service area", initial = area, offline = false) {
  await show(<Entry initial={initial} offline={offline} />);
  await tap("Settings and help");
  await tap(entry);
}

test("both profile paths share the saved area, Back discards drafts, unchanged Save just returns", async () => {
  await open("Edit profile");
  for (const town of serviceTowns) expect(radio(town)).toBeVisible();
  await fireEvent.press(radio("Alpine"));
  await tap("Back");
  await tap("Service area");
  expect(radio("Afton")).toBeChecked();
  await tap("Save");
  expect(submit).not.toHaveBeenCalled();
  await tap("Edit profile");
  await fireEvent.press(radio("Star Valley Ranch"));
  await fireEvent.changeText(box(), "1250");
  await tap("Save");
  expect(submit).toHaveBeenCalledTimes(1);
  expect(submit).toHaveBeenCalledWith({ town: "Star Valley Ranch", travelRadiusMiles: 1250 });
  expect(screen.getByText("Star Valley Ranch · 1250 mi")).toBeVisible();
  await tap("How far you’ll go");
  expect(box()).toHaveDisplayValue("1,250");
  expect(screen.queryByRole("radio", { name: "Alpine" })).toBeNull();
});

test("presets and steps send only miles and keep the offline preview on return", async () => {
  await open("How far you’ll go", area, true);
  await fireEvent.press(radio("500 miles"));
  await tap("More distance");
  await tap("Save");
  expect(submit).toHaveBeenCalledWith({ travelRadiusMiles: 600 });
  await tap("Service area");
  expect(screen.getByText("Waiting to send.")).toBeVisible();
  expect(screen.getByText(/600/)).toBeVisible();
  expect(screen.queryByRole("button", { name: "Save" })).toBeNull();
});

test("no first town bypass, and an outside town must be corrected", async () => {
  await open("Service area", { ...area, saved: { ...saved, town: null } });
  await tap("Finish signing up");
  expect(onboard).toHaveBeenCalledTimes(1);
  expect(screen.queryByText("Save")).toBeNull();
  await screen.unmount();
  await open("Service area", { ...area, saved: { ...saved, town: "Elsewhere" } });
  await tap("Save");
  expect(screen.getByText("Questing isn’t open in that town yet.")).toBeVisible();
  expect(submit).not.toHaveBeenCalled();
  await fireEvent.press(radio("Bedford"));
  await tap("Save");
  expect(submit).toHaveBeenCalledWith({ town: "Bedford" });
});

test("a conflict starts again from the accepted area, a refusal keeps the draft", async () => {
  await open("Service area", { ...area, conflict: true });
  await tap("Change it again");
  expect(radio("Afton")).toBeChecked();
  await tap("Save");
  expect(submit).not.toHaveBeenCalled();
  await screen.unmount();
  await open("Edit profile", { ...area, refused: { town: "Bedford" } });
  expect(radio("Bedford")).toBeChecked();
  expect(screen.getByText("Couldn’t save this. Try again.")).toBeVisible();
  await tap("Save");
  expect(submit).toHaveBeenCalledWith({ town: "Bedford" });
});

test("loading, no connection and retry never substitute defaults", async () => {
  for (const status of ["updating", "noSignal", "failed"] as const) {
    await show(<ServiceArea status={status} retry={retry} />);
    expect(screen.queryByText("Save")).toBeNull();
    if (status === "failed") await tap("Try again");
    await screen.unmount();
  }
  expect(retry).toHaveBeenCalledTimes(1);
});

test("a raw native edit cannot turn a fraction into miles or save an old value", async () => {
  await open();
  await fireEvent.press(radio("Alpine"));
  const stopPropagation = jest.fn();
  await fireEvent(box(), "changeCapture", { nativeEvent: { text: "1.5" }, stopPropagation });
  expect(stopPropagation).toHaveBeenCalled();
  expect(box()).toHaveDisplayValue("1.5");
  for (const text of ["", "0", "-1", "2.5", "2,5", "2147483648"]) {
    await fireEvent.changeText(box(), text);
    await tap("Save");
    expect(screen.getByText("Enter a whole number of miles, starting at 1.")).toBeVisible();
  }
  expect(submit).not.toHaveBeenCalled();
  await fireEvent.changeText(box(), "2147483647");
  await tap("Save");
  expect(submit).toHaveBeenCalledWith({ town: "Alpine", travelRadiusMiles: 2147483647 });
});

test("new accounts discard drafts and two Save taps return only once", async () => {
  const done = jest.fn();
  const props = { status: "failed", distanceOnly: false, onboard, save: submit, done } as const;
  function Switch() {
    const [account, change] = useState("one");
    return (
      <>
        <Button
          label="Switch"
          onPress={() => {
            change("two");
          }}
        />
        <ServiceArea {...props} area={{ ...area, account }} />
      </>
    );
  }
  await show(<Switch />);
  await fireEvent.press(radio("Alpine"));
  await tap("Switch");
  expect(radio("Afton")).toBeChecked();
  await fireEvent.changeText(box(), "1");
  await tap("Save");
  await tap("Save");
  expect(submit).toHaveBeenCalledTimes(1);
  expect(submit).toHaveBeenCalledWith({ travelRadiusMiles: 1 });
  expect(done).toHaveBeenCalledTimes(1);
});
