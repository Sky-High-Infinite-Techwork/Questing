// Synthetic Profile and Settings callers exercise the text editor without production routes.
import { NavigationContainer } from "@react-navigation/native";
import {
  createNativeStackNavigator,
  type NativeStackScreenProps,
} from "@react-navigation/native-stack";
import { fireEvent, screen } from "@testing-library/react-native";
import { useState } from "react";
import { ScrollView } from "react-native";

import { Button } from "../../../ui/button";
import { show } from "../../../ui/testing";
import { EditProfile, type ProfileText } from "./edit-profile";

jest.mock("@expo-google-fonts/national-park/useFonts", () => ({ useFonts: () => [true, null] }));
jest.mock(
  "react-native-safe-area-context",
  () => jest.requireActual<{ default: object }>("react-native-safe-area-context/jest/mock").default,
);

const legacy = "Long bio. ".repeat(100);
const saved: ProfileText = {
  firstName: "Ren",
  lastName: "Finch",
  headline: "Painting",
  bio: legacy,
};
const profile = { account: "one", revision: 1, savedAt: new Date(), saved };
const save = jest.fn();
const done = jest.fn();
const props = { profile, status: null, save, done };
const tap = (name: string) => fireEvent.press(screen.getByRole("button", { name }));
const type = (name: string, text: string) =>
  fireEvent.changeText(screen.getByLabelText(name), text);
beforeEach(() => {
  jest.clearAllMocks();
});

type Routes = { Profile: undefined; Settings: undefined; Editor: undefined };
const Stack = createNativeStackNavigator<Routes>();

function Entry() {
  const [current, set] = useState(saved);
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
            <Button
              label="Edit profile"
              onPress={() => {
                navigation.navigate("Editor");
              }}
            />
          )}
        </Stack.Screen>
        <Stack.Screen name="Editor">
          {({ navigation }: NativeStackScreenProps<Routes, "Editor">) => (
            <ScrollView keyboardShouldPersistTaps="handled">
              <Button label="Back" onPress={navigation.goBack} />
              <EditProfile
                profile={{ ...profile, saved: current }}
                status={null}
                done={navigation.goBack}
                save={(patch) => {
                  save(patch);
                  set({ ...current, ...patch });
                }}
              />
            </ScrollView>
          )}
        </Stack.Screen>
      </Stack.Navigator>
    </NavigationContainer>
  );
}

async function open() {
  await show(<Entry />);
  await tap("Settings and help");
  await tap("Edit profile");
}

test("editing just the name preserves all 1,000 saved bio characters across return", async () => {
  await open();
  expect(screen.getByText("RF")).toBeVisible();
  expect(screen.getByLabelText("About you")).toHaveDisplayValue(legacy);
  await type("First name", "  Rue  ");
  await tap("Save");
  expect(save).toHaveBeenCalledTimes(1);
  expect(save).toHaveBeenCalledWith({ firstName: "Rue" });
  await tap("Edit profile");
  expect(screen.getByLabelText("First name")).toHaveDisplayValue("Rue");
  expect(screen.getByLabelText("About you")).toHaveDisplayValue(legacy);
});

test("Back discards and unchanged or reverted edits return without a submission", async () => {
  await open();
  await type("Last name", "Changed");
  await tap("Back");
  await tap("Edit profile");
  expect(screen.getByLabelText("Last name")).toHaveDisplayValue("Finch");
  await type("About you", "draft");
  await type("About you", legacy);
  await type("First name", " Ren ");
  await tap("Save changes");
  await tap("Edit profile");
  await tap("Save");
  expect(screen.getByText("Edit profile")).toBeVisible();
  expect(save).not.toHaveBeenCalled();
});

test("clearing optional fields sends null once and reopening shows empty fields", async () => {
  await open();
  await type("What you do", "  ");
  await type("About you", "");
  await tap("Save changes");
  expect(save).toHaveBeenCalledWith({ headline: null, bio: null });
  await tap("Edit profile");
  expect(screen.getByLabelText("What you do")).toHaveDisplayValue("");
  expect(screen.getByLabelText("About you")).toHaveDisplayValue("");
  await tap("Save");
  expect(save).toHaveBeenCalledTimes(1);
});

test("both names must fit before any changes are applied", async () => {
  await open();
  await type("First name", " ");
  await type("Last name", "");
  await type("What you do", "  Repairs ");
  await tap("Save");
  expect(screen.getByText("Enter your first name.")).toBeVisible();
  expect(screen.getByText("Enter your last name.")).toBeVisible();
  await type("First name", "R");
  await type("Last name", "x".repeat(51));
  await tap("Save changes");
  expect(save).not.toHaveBeenCalled();
  await type("Last name", "x".repeat(50));
  await tap("Save");
  expect(save).toHaveBeenCalledWith({
    firstName: "R",
    lastName: "x".repeat(50),
    headline: "Repairs",
  });
});

test("a changed bio must fit 200 and a headline 80, without clipping the draft", async () => {
  await open();
  await type("About you", "b".repeat(201));
  await tap("Save");
  expect(screen.getByText("Keep this to 200 characters.")).toBeVisible();
  expect(screen.getByLabelText("About you")).toHaveDisplayValue("b".repeat(201));
  await type("About you", "b".repeat(200));
  expect(screen.getByText("200 / 200")).toBeVisible();
  await type("What you do", "a".repeat(81));
  await tap("Save changes");
  expect(save).not.toHaveBeenCalled();
  await type("What you do", "a".repeat(80));
  await tap("Save changes");
  expect(save).toHaveBeenCalledWith({ headline: "a".repeat(80), bio: "b".repeat(200) });
});

test("repeated taps across controls while returning share one submission", async () => {
  await show(<EditProfile {...props} status="noSignal" />);
  await type("Last name", "Gale");
  await tap("Save changes");
  await tap("Save");
  expect(save).toHaveBeenCalledTimes(1);
  expect(save).toHaveBeenCalledWith({ lastName: "Gale" });
  expect(done).toHaveBeenCalledTimes(1);
});

test("a new account never inherits the old draft", async () => {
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
        <EditProfile {...props} profile={{ ...profile, account }} />
      </>
    );
  }
  await show(<Switch />);
  await type("First name", "Someone");
  await tap("Switch");
  expect(screen.getByLabelText("First name")).toHaveDisplayValue("Ren");
  await tap("Save");
  expect(save).not.toHaveBeenCalled();
});

test("missing data and unsigned review details cannot submit", async () => {
  const retry = jest.fn();
  for (const status of ["updating", "failed", "noSignal"] as const) {
    await show(<EditProfile status={status} retry={retry} />);
    expect(screen.queryByLabelText("First name")).toBeNull();
    if (status === "failed") await tap("Try again");
    await screen.unmount();
  }
  expect(retry).toHaveBeenCalledTimes(1);
  await show(<EditProfile {...props} profile={{ ...profile, reviewPending: true }} />);
  expect(screen.getByText("Waiting for sign-off")).toBeVisible();
  expect(screen.queryByRole("button", { name: /Save/ })).toBeNull();
});
