import { fireEvent, render, screen } from "@testing-library/react-native";
import { useState } from "react";
import { AccessibilityInfo } from "react-native";

import { ThemeProvider } from "../theme/theme";
import { DistancePicker } from "./distance";

jest.mock("@expo-google-fonts/national-park/useFonts", () => ({ useFonts: () => [true, null] }));

afterEach(() => {
  jest.restoreAllMocks();
});

const LABEL = "How far you will go, in miles";
const box = () => screen.getByLabelText(LABEL);
const tap = (name: string) => fireEvent.press(screen.getByRole("button", { name }));
const type = (typed: string) => fireEvent.changeText(box(), typed);

/** The number that would be saved, which can differ from what is on screen while typing. */
let miles = 0;

async function open(start: number) {
  function Picker() {
    const [picked, setPicked] = useState(start);
    miles = picked;
    return <DistancePicker miles={picked} onChange={setPicked} />;
  }
  await render(
    <ThemeProvider>
      <Picker />
    </ThemeProvider>,
  );
}

test("more goes to the next round number, in bigger steps the farther it is", async () => {
  await open(45);
  const stops = [];
  for (let taps = 0; taps < 24; taps += 1) {
    await tap("More distance");
    stops.push(miles);
  }
  expect(stops).toEqual([
    50, 60, 70, 80, 90, 100, 125, 150, 175, 200, 225, 250, 300, 350, 400, 450, 500, 600, 700, 800,
    900, 1000, 1250, 1500,
  ]);
  for (const stop of [...stops.slice(0, -1).reverse(), 45]) {
    await tap("Less distance");
    expect(miles).toBe(stop);
  }
});

test.each([
  [37, 40, 35],
  [101, 125, 100],
  [3, 5, 3],
])("from %i, more goes to %i and less to %i", async (start, up, down) => {
  await open(start);
  await tap("Less distance");
  expect(miles).toBe(down);
  await type(String(start));
  await tap("More distance");
  expect(miles).toBe(up);
});

test("less stops at 5, and a shorter distance can still be typed", async () => {
  await open(10);
  await tap("Less distance");
  expect(miles).toBe(5);
  expect(screen.getByRole("button", { name: "Less distance" })).toBeDisabled();
  await type("1");
  expect(miles).toBe(1);
});

test("a common distance is one tap, and shows which one is picked", async () => {
  await open(25);
  expect(screen.getAllByRole("radio")).toHaveLength(5);
  await fireEvent.press(screen.getByRole("radio", { name: "250 miles" }));
  expect(miles).toBe(250);
  expect(screen.getByRole("radio", { name: "250 miles" })).toBeChecked();
  expect(screen.getByRole("radio", { name: "25 miles" })).not.toBeChecked();
});

test("every common distance has a 44 by 44 minimum even when the row is narrow", async () => {
  await open(25);
  const choices = screen.getAllByRole("radio");
  expect(choices).toHaveLength(5);
  for (const choice of choices) {
    expect(choice).toHaveStyle({ minWidth: 44, minHeight: 44 });
  }
});

test.each([
  ["1250", 1250, "1,250"],
  ["1,2505", 12505, "12,505"],
  ["-40 miles", 40, "40"],
  ["007", 7, "7"],
  ["999999999", 999999999, "999,999,999"],
])("typing %s gives %i", async (typed, number, shown) => {
  await open(25);
  await type(typed);
  expect(miles).toBe(number);
  expect(box()).toHaveDisplayValue(shown);
});

test("a number longer than the server takes is not typed", async () => {
  await open(25);
  await type("999999999");
  await type("9999999990");
  expect(miles).toBe(999999999);
  expect(screen.getByRole("button", { name: "More distance" })).toBeDisabled();
});

test.each(["", "0"])("typing '%s' and leaving brings the last number back", async (typed) => {
  await open(40);
  await type(typed);
  expect(box()).toHaveDisplayValue("");
  expect(miles).toBe(40);
  await fireEvent(box(), "blur");
  expect(box()).toHaveDisplayValue("40");
});

test("a button fills an emptied box, even with the number it had", async () => {
  await open(25);
  await type("");
  await fireEvent.press(screen.getByRole("radio", { name: "25 miles" }));
  expect(box()).toHaveDisplayValue("25");
});

test("the longest number gets smaller, so it fits beside its unit", async () => {
  await open(25);
  const styleOf = () => box().props.style as { fontSize?: number; width?: number }[];
  const read = () => Object.assign({}, ...styleOf()) as { fontSize: number; width: number };
  await fireEvent(screen.getByTestId("typed distance"), "layout", {
    nativeEvent: { layout: { width: 150 } },
  });
  expect(read().fontSize).toBe(26);
  await type("999999999");
  expect(read().fontSize).toBeLessThan(26);
  expect(read().width).toBeLessThan(150);
});

test("a step is read out, because the number is somewhere else on the screen", async () => {
  const say = jest.spyOn(AccessibilityInfo, "announceForAccessibility");
  await open(1000);
  await tap("More distance");
  expect(say).toHaveBeenCalledWith("1,250 miles");
});
