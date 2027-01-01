import { act, fireEvent, screen } from "@testing-library/react-native";
import { impactAsync } from "expo-haptics";
import { AccessibilityInfo, StyleSheet } from "react-native";

import { themeColors } from "../theme/colors";
import { Button } from "./button";
import { Field } from "./field";
import { show } from "./testing";

jest.mock("@expo-google-fonts/national-park/useFonts", () => ({ useFonts: () => [true, null] }));
jest.mock(
  "react-native-safe-area-context",
  () => jest.requireActual<{ default: object }>("react-native-safe-area-context/jest/mock").default,
);

jest.mock("expo-haptics", () => ({
  impactAsync: jest.fn(() => Promise.reject(new Error("This phone can't."))),
  ImpactFeedbackStyle: { Light: "light" },
}));

const onPress = jest.fn();

beforeEach(() => {
  onPress.mockClear();
});

afterEach(() => {
  jest.restoreAllMocks();
});

const styleOf = (name: string) =>
  StyleSheet.flatten(screen.getByRole("button", { name }).props.style as object);

test("a button that is missing something looks dim and still answers a tap", async () => {
  await show(<Button label="Post it" onPress={onPress} isReady={false} />);
  expect(styleOf("Post it")).toMatchObject({ backgroundColor: themeColors.light.disabled });
  await fireEvent.press(screen.getByRole("button", { name: "Post it" }));
  expect(onPress).toHaveBeenCalledTimes(1);
});

test("a busy button takes no second tap, and says it is busy", async () => {
  await show(<Button label="Sending…" onPress={onPress} isBusy />);
  await fireEvent.press(screen.getByText("Sending…"));
  expect(onPress).not.toHaveBeenCalled();
  expect(screen.getByRole("button", { busy: true, disabled: true })).toBeVisible();
});

test("only a button that asks for it taps the hand, and it works on a phone that can't", async () => {
  jest.mocked(impactAsync).mockClear();
  await show(
    <>
      <Button label="Not yet" onPress={onPress} />
      <Button label="I’m in" onPress={onPress} hasTap />
    </>,
  );
  await fireEvent.press(screen.getByRole("button", { name: "Not yet" }));
  expect(impactAsync).not.toHaveBeenCalled();
  await fireEvent.press(screen.getByRole("button", { name: "I’m in" }));
  expect(impactAsync).toHaveBeenCalledTimes(1);
  expect(impactAsync).toHaveBeenCalledWith("light");
  expect(onPress).toHaveBeenCalledTimes(2);
});

test("a note shows under the button and is read with it, once", async () => {
  await show(<Button label="Book again" onPress={onPress} note="No signal." />);
  expect(screen.getByRole("button", { name: "Book again" })).toHaveProp(
    "accessibilityHint",
    "No signal.",
  );
  expect(screen.getByText("No signal.", { includeHiddenElements: true })).toBeTruthy();
  expect(screen.queryByText("No signal.")).toBeNull();
});

test.each(["main", "second", "danger", "plain"] as const)(
  "a %s button is at least 44 tall in both sizes and never a fixed height",
  async (kind) => {
    await show(
      <>
        <Button label="Big" kind={kind} onPress={onPress} />
        <Button label="Small" kind={kind} size="small" onPress={onPress} />
      </>,
    );
    for (const name of ["Big", "Small"]) {
      const { height, minHeight } = styleOf(name) as { height?: number; minHeight: number };
      expect(minHeight).toBeGreaterThanOrEqual(44);
      expect(height).toBeUndefined();
    }
  },
);

const empty = { value: "", onChangeText: () => undefined };

test("a field's problem takes the place of its help, and is read out", async () => {
  const say = jest.spyOn(AccessibilityInfo, "announceForAccessibility").mockClear();
  await show(<Field label="Pay" {...empty} help="Whole dollars." />);
  expect(screen.getByLabelText("Pay")).toHaveProp("accessibilityHint", "Whole dollars.");
  expect(say).not.toHaveBeenCalled();

  await show(<Field label="Pay" {...empty} help="Whole dollars." problem="Enter the pay." />);
  expect(screen.queryByText("Whole dollars.")).toBeNull();
  expect(screen.getByText("Enter the pay.")).toBeVisible();
  expect(screen.getByLabelText("Pay")).toHaveProp("accessibilityHint", "Enter the pay.");
  expect(say).toHaveBeenCalledWith("Enter the pay.");
});

test("a field shows that a person is typing in it, and still tells the screen", async () => {
  const onFocus = jest.fn();
  const onBlur = jest.fn();
  await show(<Field label="Title" {...empty} onFocus={onFocus} onBlur={onBlur} />);
  const edge = () =>
    screen.getByText("Title").parent?.props.style as { borderColor: string } | undefined;
  await fireEvent(screen.getByLabelText("Title"), "focus", {});
  expect(StyleSheet.flatten(edge())?.borderColor).toBe(themeColors.light.accent);
  await fireEvent(screen.getByLabelText("Title"), "blur", {});
  expect(StyleSheet.flatten(edge())?.borderColor).toBe(themeColors.light.line);
  expect([onFocus, onBlur].map((heard) => heard.mock.calls.length)).toEqual([1, 1]);
  await act(async () => Promise.resolve());
});

test("a field's name is bigger than 12, so it is easy to read", async () => {
  await show(<Field label="Title" {...empty} />);
  expect(screen.getByText("Title")).toHaveStyle({ fontSize: 13 });
});
