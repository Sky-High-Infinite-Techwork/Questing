import { act, fireEvent, render, screen } from "@testing-library/react-native";
import type { ReactElement } from "react";
import { Linking } from "react-native";

import { ThemeProvider } from "../../theme/theme";
import { CannotOpen, OlderApp, UpdateNeeded } from "./cannot-go-on";

jest.mock("@expo-google-fonts/national-park/useFonts", () => ({ useFonts: () => [true, null] }));
jest.mock(
  "react-native-safe-area-context",
  () => jest.requireActual<{ default: object }>("react-native-safe-area-context/jest/mock").default,
);
jest.mock("expo-constants", () => ({
  __esModule: true,
  default: { expoConfig: { extra: { updateUrl: "https://example.com/app" } } },
}));

const nothing = () => undefined;
const show = (message: ReactElement) => render(<ThemeProvider>{message}</ThemeProvider>);
const press = (name: string) => fireEvent.press(screen.getByRole("button", { name }));

afterEach(() => {
  jest.restoreAllMocks();
});

test.each([
  ["update needed", "Update Questing", <UpdateNeeded key="1" isSignedIn />],
  ["older version", "older version of Questing", <OlderApp key="2" isSignedIn={false} />],
  [
    "can't open",
    "can’t open what’s saved",
    <CannotOpen key="3" isSignedIn onRetry={nothing} onStartFresh={nothing} />,
  ],
])("%s says so, and Call 911 opens the phone", async (_name, words, message) => {
  const openURL = jest.spyOn(Linking, "openURL").mockResolvedValue();
  await show(message);
  expect(screen.getByRole("header")).toHaveTextContent(new RegExp(words));
  await press("Call 911");
  expect(openURL).toHaveBeenCalledWith("tel:911");
});

test("a phone that can't open the call says to dial it", async () => {
  jest.spyOn(Linking, "openURL").mockRejectedValue(new Error("No phone app"));
  await show(<OlderApp isSignedIn />);
  await press("Call 911");
  await act(async () => {
    await Promise.resolve();
  });
  expect(screen.getByText("We couldn’t open the phone app. Dial 911 yourself.")).toBeVisible();
});

test("Update opens the address from the app config, and says when it could not", async () => {
  const openURL = jest.spyOn(Linking, "openURL").mockRejectedValue(new Error("No browser"));
  await show(<UpdateNeeded isSignedIn />);
  await press("Update");
  expect(openURL).toHaveBeenCalledWith("https://example.com/app");
  expect(await screen.findByText("That didn’t open. Try again.")).toBeVisible();
});

test("Start fresh asks once more, with Call 911 still there, and Go back deletes nothing", async () => {
  const onRetry = jest.fn();
  const onStartFresh = jest.fn();
  await show(<CannotOpen isSignedIn onRetry={onRetry} onStartFresh={onStartFresh} />);
  await press("Try again");
  expect(onRetry).toHaveBeenCalledTimes(1);

  await press("Start fresh");
  expect(screen.getByText("Anything that hasn’t sent will be deleted.")).toBeVisible();
  expect(screen.getByRole("button", { name: "Call 911" })).toBeVisible();
  await press("Go back");
  expect(onStartFresh).not.toHaveBeenCalled();

  await press("Start fresh");
  await press("Start fresh");
  expect(onStartFresh).toHaveBeenCalledTimes(1);
});
