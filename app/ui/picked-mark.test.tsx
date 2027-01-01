import { screen } from "@testing-library/react-native";
import { processColor, StyleSheet, useColorScheme, View, type ViewStyle } from "react-native";

import { themeColors } from "../theme/colors";
import { PickedMark } from "./picked-mark";
import { show } from "./testing";

jest.mock("@expo-google-fonts/national-park/useFonts", () => ({ useFonts: () => [true, null] }));
jest.mock(
  "react-native-safe-area-context",
  () => jest.requireActual<{ default: object }>("react-native-safe-area-context/jest/mock").default,
);
jest.mock("react-native/Libraries/Utilities/useColorScheme", () => ({
  default: jest.fn(() => "light"),
}));

type Drawn = ReturnType<typeof screen.getByTestId>;

async function open(): Promise<Drawn> {
  await show(
    <View testID="choice">
      <PickedMark />
    </View>,
  );
  const [mark] = screen.getByTestId("choice").children;
  if (mark === undefined || typeof mark === "string") throw new Error("The mark is not there");
  return mark;
}

function styleOf(mark: Drawn): ViewStyle {
  return StyleSheet.flatten(mark.props.style as ViewStyle) ?? {};
}

test("the mark takes no room in the choice, and no taps", async () => {
  const mark = await open();
  expect(styleOf(mark)).toMatchObject({ position: "absolute" });
  expect(mark).toHaveProp("pointerEvents", "none");
});

// Checked in a browser: in this spot it clears the words on a small phone with large text.
test("the mark hangs over the top right corner, clear of the words", async () => {
  const { top, right, left, bottom, width, height } = styleOf(await open());
  expect({ top, right, left, bottom, width, height }).toEqual({
    top: -8,
    right: -6,
    left: undefined,
    bottom: undefined,
    width: 20,
    height: 20,
  });
});

// The ring keeps the badge apart from a choice filled with the same color, such as "Allow".
test("the mark is a round badge with a ring, and its check fits inside", async () => {
  const mark = await open();
  expect(styleOf(mark)).toMatchObject({ borderWidth: 2, borderRadius: 10 });
  const [check] = mark.children;
  expect(check).toHaveProp("width", 12);
  expect(check).toHaveProp("height", 12);
});

test.each(["light", "dark"] as const)("the check stands out from its badge in %s", async (mode) => {
  jest.mocked(useColorScheme).mockReturnValue(mode);
  const colors = themeColors[mode];
  const mark = await open();
  expect(styleOf(mark)).toMatchObject({
    backgroundColor: colors.accent,
    borderColor: colors.surface,
  });
  const lines = mark.queryAll((part) => typeof part.props.d === "string");
  expect(lines.map((line) => line.props.stroke as unknown)).toEqual([
    { type: 0, payload: processColor(colors.onAccent) },
  ]);
  expect(colors.onAccent).not.toBe(colors.accent);
});
