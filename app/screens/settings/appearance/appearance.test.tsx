// Synthetic callers share the same navigation stack and theme as the Appearance screen.
import { NavigationContainer } from "@react-navigation/native";
import {
  createNativeStackNavigator,
  type NativeStackScreenProps,
} from "@react-navigation/native-stack";
import { fireEvent, render, screen } from "@testing-library/react-native";
import { Appearance, useColorScheme, useWindowDimensions } from "react-native";

import { themeColors } from "../../../theme/colors";
import { Text } from "../../../theme/text";
import { ThemeProvider } from "../../../theme/theme";
import { Button } from "../../../ui/button";
import { AppearanceScreen } from "./appearance";

jest.mock("@expo-google-fonts/national-park/useFonts", () => ({ useFonts: () => [true, null] }));
jest.mock(
  "react-native-safe-area-context",
  () => jest.requireActual<{ default: object }>("react-native-safe-area-context/jest/mock").default,
);
jest.mock("react-native/Libraries/Utilities/useColorScheme", () => ({
  __esModule: true,
  default: jest.fn(),
}));
jest.mock("react-native/Libraries/Utilities/useWindowDimensions", () => ({
  __esModule: true,
  default: jest.fn(),
}));

type Routes = { Profile: undefined; Settings: undefined; Appearance: undefined };
const Stack = createNativeStackNavigator<Routes>();

function Caller({ navigation, route }: NativeStackScreenProps<Routes, "Profile" | "Settings">) {
  return (
    <>
      <Text>{route.name}</Text>
      {route.name === "Profile" && (
        <Button
          label="Settings and help"
          onPress={() => {
            navigation.navigate("Settings");
          }}
        />
      )}
      <Button
        label="Appearance"
        onPress={() => {
          navigation.navigate("Appearance");
        }}
      />
    </>
  );
}

function Fixture() {
  return (
    <ThemeProvider>
      <NavigationContainer>
        <Stack.Navigator screenOptions={{ headerShown: false, animation: "none" }}>
          <Stack.Screen name="Profile" component={Caller} />
          <Stack.Screen name="Settings" component={Caller} />
          <Stack.Screen name="Appearance">
            {({ navigation }: NativeStackScreenProps<Routes, "Appearance">) => (
              <AppearanceScreen onBack={navigation.goBack} />
            )}
          </Stack.Screen>
        </Stack.Navigator>
      </NavigationContainer>
    </ThemeProvider>
  );
}

const tap = (name: string) => fireEvent.press(screen.getByRole("button", { name }));
const radio = (name: string) => screen.getByRole("radio", { name });
const larger = () => screen.getByRole("switch", { name: "Larger text" });
const title = () => screen.getByRole("header", { name: "Make it yours" });
function setScale(fontScale: number) {
  jest
    .mocked(useWindowDimensions)
    .mockReturnValue({ width: 320, height: 640, scale: 2, fontScale });
}

beforeEach(() => {
  jest.spyOn(Appearance, "setColorScheme").mockImplementation(() => undefined);
  jest.mocked(useColorScheme).mockReturnValue("light");
  setScale(1);
});
afterEach(() => {
  jest.restoreAllMocks();
});

test("Auto starts with the phone and updates its explanation and palette while open", async () => {
  await render(<Fixture />);
  await tap("Appearance");
  expect(radio("Auto")).toBeChecked();
  expect(larger()).not.toBeChecked();
  expect(screen.getByText("Matches your phone. Right now that is light.")).toBeVisible();
  expect(title()).toHaveStyle({ color: themeColors.light.ink });
  jest.mocked(useColorScheme).mockReturnValue("dark");
  await screen.rerender(<Fixture />);
  expect(screen.getByText("Matches your phone. Right now that is dark.")).toBeVisible();
  expect(title()).toHaveStyle({ color: themeColors.dark.ink });
});

test("a fixed choice overrides the phone until Auto is picked again", async () => {
  await render(<Fixture />);
  await tap("Appearance");
  await fireEvent.press(radio("Dark"));
  expect(title()).toHaveStyle({ color: themeColors.dark.ink });
  expect(screen.getByText(/Easy on the eyes/)).toBeVisible();
  await fireEvent.press(radio("Dark"));
  expect(Appearance.setColorScheme).toHaveBeenCalledTimes(2);
  await fireEvent.press(radio("Light"));
  jest.mocked(useColorScheme).mockReturnValue("dark");
  await screen.rerender(<Fixture />);
  expect(title()).toHaveStyle({ color: themeColors.light.ink });
  expect(screen.getByText(/Bright and clear/)).toBeVisible();
  await fireEvent.press(radio("Auto"));
  expect(screen.getAllByRole("radio", { checked: true })).toEqual([radio("Auto")]);
  expect(title()).toHaveStyle({ color: themeColors.dark.ink });
});

test("Done returns to Settings with both choices, and reopening shows them", async () => {
  await render(<Fixture />);
  await tap("Settings and help");
  await tap("Appearance");
  await fireEvent.press(larger());
  expect(larger()).toBeChecked();
  await fireEvent.press(radio("Dark"));
  await tap("Done");
  expect(screen.getByText("Settings")).toHaveStyle({
    fontSize: 14 * 1.24,
    color: themeColors.dark.ink,
  });
  await tap("Appearance");
  expect(radio("Dark")).toBeChecked();
  expect(larger()).toBeChecked();
  await fireEvent.press(larger());
  expect(larger()).not.toBeChecked();
  expect(radio("Dark")).toBeChecked();
  await tap("Done");
  expect(screen.getByText("Settings")).toHaveStyle({ fontSize: 14 });
});

test("Back keeps the selection on Profile without multiplying an already larger phone font", async () => {
  setScale(1.6);
  await render(<Fixture />);
  await tap("Appearance");
  await fireEvent.press(radio("Dark"));
  await fireEvent.press(larger());
  await tap("Back");
  expect(screen.getByText("Profile")).toHaveStyle({ color: themeColors.dark.ink, fontSize: 14 });
  await tap("Appearance");
  expect(larger()).toBeChecked();
  expect(radio("Dark")).toBeChecked();
});
