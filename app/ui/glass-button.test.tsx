import { fireEvent, screen } from "@testing-library/react-native";
import { Text } from "react-native";

import { GlassButton } from "./glass-button";
import { show } from "./testing";

jest.mock("@expo-google-fonts/national-park/useFonts", () => ({ useFonts: () => [true, null] }));
jest.mock(
  "react-native-safe-area-context",
  () => jest.requireActual<{ default: object }>("react-native-safe-area-context/jest/mock").default,
);

test("it is read out by its name, answers a tap, and draws its icon in white", async () => {
  const onPress = jest.fn();
  await show(<GlassButton label="Back" onPress={onPress} icon={(color) => <Text>{color}</Text>} />);
  expect(screen.getByText("#FFFFFF")).toBeOnTheScreen();
  await fireEvent.press(screen.getByRole("button", { name: "Back" }));
  expect(onPress).toHaveBeenCalledTimes(1);
});
