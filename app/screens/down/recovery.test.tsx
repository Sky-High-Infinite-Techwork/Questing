import { fireEvent, screen } from "@testing-library/react-native";

import { show } from "../../ui/testing";
import { Recovery } from "./recovery";

jest.mock("@expo-google-fonts/national-park/useFonts", () => ({ useFonts: () => [true, null] }));
jest.mock(
  "react-native-safe-area-context",
  () => jest.requireActual<{ default: object }>("react-native-safe-area-context/jest/mock").default,
);

test("a broken link offers a way back without displaying the incoming link", async () => {
  const onHome = jest.fn();
  const onMap = jest.fn();
  await show(<Recovery at="bad-link" onHome={onHome} onMap={onMap} />);
  expect(screen.getByText("Waiting for sign-off")).toBeTruthy();
  await fireEvent.press(screen.getByRole("button", { name: "Go to Home" }));
  expect(onHome).toHaveBeenCalledTimes(1);
  await fireEvent.press(screen.getByRole("button", { name: "Find work near me" }));
  expect(onMap).toHaveBeenCalledTimes(1);
});

test.each(["down", "planned"] as const)(
  "the %s screen only rechecks availability on request",
  async (at) => {
    const onCheck = jest.fn();
    await show(<Recovery at={at} onCheck={onCheck} />);
    expect(onCheck).not.toHaveBeenCalled();
    await fireEvent.press(screen.getByRole("button", { name: "Try again" }));
    expect(onCheck).toHaveBeenCalledTimes(1);
  },
);
