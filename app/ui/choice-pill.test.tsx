import { screen, userEvent } from "@testing-library/react-native";
import { StyleSheet, type TextStyle, useColorScheme, type ViewStyle } from "react-native";

import { themeColors } from "../theme/colors";
import { ChoicePill } from "./choice-pill";
import { CHECK, outlines, show } from "./testing";

jest.mock("@expo-google-fonts/national-park/useFonts", () => ({ useFonts: () => [true, null] }));
jest.mock(
  "react-native-safe-area-context",
  () => jest.requireActual<{ default: object }>("react-native-safe-area-context/jest/mock").default,
);
jest.mock("react-native/Libraries/Utilities/useColorScheme", () => ({
  default: jest.fn(() => "light"),
}));

async function open(isPicked: boolean) {
  const onPress = jest.fn();
  await show(<ChoicePill label="Afton" isPicked={isPicked} onPress={onPress} />);
  const pill = screen.getByRole("radio", { name: "Afton" });
  const box = StyleSheet.flatten(pill.props.style as ViewStyle);
  const words = StyleSheet.flatten(screen.getByText("Afton").props.style as TextStyle);
  return { onPress, pill, box, words };
}

test("a picked choice has the check, and a screen reader hears that it is picked", async () => {
  const { pill } = await open(true);
  expect(pill).toBeChecked();
  expect(outlines("radio", "Afton")).toEqual([CHECK]);
});

test("a choice that is not picked has no check", async () => {
  const { pill } = await open(false);
  expect(pill).not.toBeChecked();
  expect(outlines("radio", "Afton")).toEqual([]);
});

test.each([true, false])("a tap answers once, also when picked is %s", async (isPicked) => {
  const { onPress, pill } = await open(isPicked);
  await userEvent.press(pill); // A real touch: fireEvent would call the prop even if the pill dropped it.
  expect(onPress).toHaveBeenCalledTimes(1);
});

test.each(["light", "dark"] as const)("picking only changes the colors in %s", async (mode) => {
  jest.mocked(useColorScheme).mockReturnValue(mode);
  const colors = themeColors[mode];
  const shape = {
    minHeight: 44,
    paddingHorizontal: 14,
    borderRadius: 22,
    borderWidth: 1,
    justifyContent: "center",
  };
  const picked = await open(true);
  expect(picked.box).toEqual({
    ...shape,
    backgroundColor: colors.accentSoft,
    borderColor: colors.accent,
  });
  expect(picked.words).toMatchObject({
    color: colors.accentText,
    fontFamily: "NationalPark_700Bold",
  });
  await screen.unmount();
  const notPicked = await open(false);
  expect(notPicked.box).toEqual({
    ...shape,
    backgroundColor: colors.surface,
    borderColor: colors.line,
  });
  expect(notPicked.words).toMatchObject({ color: colors.ink, fontFamily: "NationalPark_700Bold" });
});
