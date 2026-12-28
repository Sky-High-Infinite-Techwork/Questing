import { fireEvent, render, screen } from "@testing-library/react-native";
import { useState } from "react";

import { TypedInput } from "./typed-input";

/** What the app has taken from the box. */
let taken = "";

interface BoxProps {
  isNumber?: boolean;
  color?: string;
  show?: (text: string) => string;
  take?: (typed: string) => string;
}

function Box({ isNumber, color = "black", show = same, take = same }: BoxProps) {
  const [text, setText] = useState("");
  return (
    <TypedInput
      accessibilityLabel="Box"
      value={show(text)}
      isNumber={isNumber}
      onChangeText={(typed) => {
        taken = take(typed);
        setText(taken);
      }}
      style={{ color }}
    />
  );
}

const same = (text: string) => text;
const digits = (text: string) => text.replace(/\D/g, "").slice(0, 4);
const dashed = (text: string) => text.replace(/^(..)(.)/, "$1-$2");

const box = () => screen.getByLabelText("Box");
const type = (text: string) => fireEvent.changeText(box(), text);

/** The text React Native is given. When it changes, it writes in the box. */
const told = () => (box().props.value ?? box().props.defaultValue) as string;

test("nothing is written in the box while a person types", async () => {
  await render(<Box />);
  await fireEvent(box(), "focus");
  for (const text of ["R", "Ro", "Rob"]) {
    await type(text);
    expect(taken).toBe(text);
    expect(told()).toBe("");
  }
  await fireEvent(box(), "blur");
  expect(box()).toHaveDisplayValue("Rob");
});

test("a number gets its dashes when the person leaves the box", async () => {
  await render(<Box isNumber show={dashed} take={digits} />);
  await fireEvent(box(), "focus");
  for (const text of ["1", "12", "123", "1234"]) {
    await type(text);
    expect(taken).toBe(text);
    expect(told()).toBe("");
  }
  await fireEvent(box(), "blur");
  expect(told()).toBe("12-34");
  await fireEvent(box(), "focus");
  await type("12-3");
  expect(taken).toBe("123");
  expect(told()).toBe("12-34");
  await fireEvent(box(), "blur");
  expect(told()).toBe("12-3");
});

test("what the app doesn't take leaves the box at once", async () => {
  await render(<Box isNumber show={dashed} take={digits} />);
  await fireEvent(box(), "focus");
  await type("1234");
  await type("12345");
  expect(taken).toBe("1234");
  expect(told()).toBe("12-34");
});

test("a new look keeps what was typed", async () => {
  await render(<Box />);
  await fireEvent(box(), "focus");
  await type("Rob");
  await screen.rerender(<Box color="white" />);
  expect(told()).toBe("Rob");
});
