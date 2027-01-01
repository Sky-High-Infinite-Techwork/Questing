import { screen } from "@testing-library/react-native";
import { StyleSheet, View } from "react-native";

import { PickedMark } from "./picked-mark";
import { show } from "./testing";

jest.mock("@expo-google-fonts/national-park/useFonts", () => ({ useFonts: () => [true, null] }));
jest.mock(
  "react-native-safe-area-context",
  () => jest.requireActual<{ default: object }>("react-native-safe-area-context/jest/mock").default,
);

test("the mark takes no room in the choice, and no taps", async () => {
  await show(
    <View testID="choice">
      <PickedMark />
    </View>,
  );
  const [mark] = screen.getByTestId("choice").children;
  if (mark === undefined || typeof mark === "string") throw new Error("The mark is not there");
  expect(StyleSheet.flatten(mark.props.style)).toMatchObject({ position: "absolute" });
  expect(mark).toHaveProp("pointerEvents", "none");
});
