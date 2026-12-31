// Exercise the section in a real stack with synthetic callers while shell registration waits.
import { NavigationContainer } from "@react-navigation/native";
import {
  createNativeStackNavigator,
  type NativeStackScreenProps,
} from "@react-navigation/native-stack";
import { act, fireEvent, screen } from "@testing-library/react-native";
import { AppState, Linking } from "react-native";

import { BuildInfoProvider } from "../../build-info/build-info";
import { Button } from "../../ui/button";
import { show } from "../../ui/testing";
import { Settings, type SettingsPage } from "./settings";

jest.mock("@expo-google-fonts/national-park/useFonts", () => ({ useFonts: () => [true, null] }));
jest.mock(
  "react-native-safe-area-context",
  () => jest.requireActual<{ default: object }>("react-native-safe-area-context/jest/mock").default,
);
jest.mock("expo-constants", () => ({
  __esModule: true,
  default: { expoConfig: { extra: { site: "test", commit: "local" } } },
}));
const mockCamera = jest.fn<Promise<{ granted: boolean; status?: string }>, []>();
jest.mock("expo-image-picker", () => ({
  getCameraPermissionsAsync: () => mockCamera(),
  getMediaLibraryPermissionsAsync: () =>
    Promise.resolve({ granted: true, accessPrivileges: "limited" }),
}));
jest.mock("expo-location", () => ({
  getForegroundPermissionsAsync: () =>
    Promise.resolve({ granted: true, ios: { accuracy: "reduced" } }),
}));
jest.mock("expo-notifications", () => ({
  getPermissionsAsync: () => Promise.resolve({ status: "undetermined" }),
}));

type Routes = { Caller: undefined; Page: { page: SettingsPage } };
const Stack = createNativeStackNavigator<Routes>();
async function enter(from: "Profile" | "Notifications" = "Profile", openSupport?: () => boolean) {
  const entry = from === "Profile" ? "Settings and help" : "Notification settings";
  await show(
    <BuildInfoProvider>
      <NavigationContainer>
        <Stack.Navigator screenOptions={{ headerShown: false, animation: "none" }}>
          <Stack.Screen name="Caller">
            {({ navigation }: NativeStackScreenProps<Routes, "Caller">) => (
              <Button
                label={entry}
                onPress={() => {
                  navigation.navigate("Page", { page: from === "Profile" ? "Settings" : from });
                }}
              />
            )}
          </Stack.Screen>
          <Stack.Screen name="Page" getId={({ params }) => params.page}>
            {({ navigation, route }: NativeStackScreenProps<Routes, "Page">) => (
              <Settings
                page={route.params.page}
                onBack={navigation.goBack}
                open={(page) => {
                  navigation.navigate("Page", { page });
                }}
                openSupport={openSupport}
                openReport={() => false}
                offline={from === "Notifications"}
              />
            )}
          </Stack.Screen>
        </Stack.Navigator>
      </NavigationContainer>
    </BuildInfoProvider>,
  );
  await tap(entry);
}
const tap = (name: string) => fireEvent.press(screen.getByRole("button", { name }));
afterEach(() => {
  jest.restoreAllMocks();
});

test("Profile to Help searches answers locally, folds and keeps the result through a failed route", async () => {
  const open = jest.fn().mockReturnValueOnce(false).mockReturnValue(true);
  await enter("Profile", open);
  await tap("Help and support");
  const search = screen.getByLabelText("Search help");
  await fireEvent.changeText(search, "  ANONYMOUS ");
  const question = "How does my public score work?";
  await tap(question);
  expect(screen.getByText(/anonymous/)).toBeVisible();
  await tap("Chat with our team");
  await tap("Try again");
  expect(open).toHaveBeenCalledTimes(2);
  expect(screen.getByText(/anonymous/)).toBeVisible();
  await tap(question);
  expect(screen.queryByText(/anonymous/)).toBeNull();
  await fireEvent.changeText(search, "xyz");
  expect(screen.getByText(/Nothing matches “xyz”/)).toBeVisible();
  expect(screen.getByText(/App local/)).toBeVisible();
  await fireEvent.changeText(search, "");
  await fireEvent.changeText(search, "get paid?");
  await tap("When do I get paid?");
  expect(screen.getByText(/Check Payouts/)).toBeVisible();
  expect(screen.queryByRole("button", { name: "Call the trust line" })).toBeNull();
  await tap("Report a problem");
  expect(screen.getByText(/Couldn’t open this/)).toBeVisible();
  await tap("Back");
  await tap("Back");
  expect(screen.getByText("Settings and help")).toBeVisible();
});

test("notification shortcut lands at unavailable preferences without guessing switch values", async () => {
  await enter("Notifications");
  expect(screen.getByRole("header", { name: "Notifications" })).toBeVisible();
  expect(screen.queryByRole("switch")).toBeNull();
  expect(screen.getByText("Connect to load your settings.")).toBeVisible();
  await tap("Back");
  expect(screen.getByText("Notification settings")).toBeVisible();
});

test("About links keep legal details held and Back returns one level", async () => {
  await enter();
  const about = screen.getByRole("button", { name: "About Questing" });
  await fireEvent.press(about);
  await fireEvent.press(about);
  for (const page of ["Terms of Service", "Privacy Policy"]) {
    await tap(page);
    expect(screen.getByText("Waiting for sign-off")).toBeVisible();
    await tap("Back");
  }
  await tap("Open source licenses");
  expect(screen.getByText(/National Park/)).toBeVisible();
  await tap("Back");
  await tap("Community guidelines");
  await tap("Copyright complaints");
  expect(screen.getByText("Waiting for sign-off")).toBeVisible();
  await tap("Back");
  await tap("Back");
  await tap("Back");
  expect(screen.getByRole("header", { name: "Settings" })).toBeVisible();
});

test("read permissions without prompting, keep denial and recheck on return", async () => {
  mockCamera.mockResolvedValue({ granted: false, status: "denied" });
  const open = jest.spyOn(Linking, "openSettings").mockRejectedValueOnce(new Error("no link"));
  const events = jest.spyOn(AppState, "addEventListener");
  await enter();
  await tap("Phone permissions");
  for (const state of ["Off", "Approximate", "Selected photos", "Not asked yet"])
    expect(screen.getByText(state)).toBeVisible();
  expect(open).not.toHaveBeenCalled();
  await tap("Camera");
  await tap("Open Settings");
  expect(screen.getByText(/Open your phone’s settings/)).toBeVisible();
  mockCamera.mockResolvedValue({ granted: true });
  await act(() => {
    for (const [event, listener] of events.mock.calls) if (event === "change") listener("active");
  });
  expect(screen.getByText("On")).toBeVisible();
});

test("a failed permission read gives no false state and retry reads the phone again", async () => {
  mockCamera.mockRejectedValueOnce(new Error("not ready")).mockResolvedValue({ granted: true });
  await enter();
  await tap("Phone permissions");
  expect(screen.queryByText("Off")).toBeNull();
  await tap("Try again");
  expect(screen.getByText("On")).toBeVisible();
});
