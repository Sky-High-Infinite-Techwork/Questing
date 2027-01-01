// The five boxes a person types in while joining: what they say, what taps do, and what is kept.
import { act, fireEvent, screen } from "@testing-library/react-native";
import { useState } from "react";
import { AccessibilityInfo, StyleSheet, TextInput } from "react-native";

import { themeColors } from "../../../theme/colors";
import { show } from "../../../ui/testing";
import { type Contact, ContactStep } from "../onboarding/contact-step";
import { type Details, DetailsStep } from "./details-step";

jest.mock("@expo-google-fonts/national-park/useFonts", () => ({ useFonts: () => [true, null] }));
jest.mock(
  "react-native-safe-area-context",
  () => jest.requireActual<{ default: object }>("react-native-safe-area-context/jest/mock").default,
);

function SignUpBoxes({ isNew = true }: { isNew?: boolean }) {
  const [details, setDetails] = useState<Details>({ firstName: "", lastName: "", phone: "" });
  return (
    <DetailsStep
      isNew={isNew}
      details={details}
      onChange={(change) => {
        setDetails((current) => ({ ...current, ...change }));
      }}
    />
  );
}

function ContactBoxes() {
  const [contact, setContact] = useState<Contact>({ name: "", phone: "", relationship: null });
  return (
    <ContactStep
      contact={contact}
      onChange={(change) => {
        setContact((current) => ({ ...current, ...change }));
      }}
      onBack={jest.fn()}
      onNext={jest.fn()}
      onSkip={jest.fn()}
    />
  );
}

const name = { typed: "Ana María ", shown: "Ana María ", keyboard: undefined, example: undefined };
const number = {
  typed: "+1 307-555-0142",
  shown: "(307) 555-0142",
  keyboard: "tel",
  example: "(307) 555-0100",
};
const boxes = [
  { label: "First name", screenOf: SignUpBoxes, ...name, fill: "given-name", next: "Last name" },
  {
    label: "Last name",
    screenOf: SignUpBoxes,
    ...name,
    fill: "family-name",
    next: "Mobile number",
  },
  { label: "Mobile number", screenOf: SignUpBoxes, ...number, fill: "tel", next: null },
  {
    label: "Name",
    screenOf: ContactBoxes,
    ...name,
    fill: "off",
    example: "Who should we alert?",
    next: "Phone",
  },
  { label: "Phone", screenOf: ContactBoxes, ...number, fill: "off", next: null },
];

// The stand-in for the phone's own box. Each call remembers which box it was asked of.
const focus = jest.mocked(
  (TextInput as unknown as { prototype: { focus: (this: { props: object }) => void } }).prototype
    .focus,
);
const focused = () =>
  focus.mock.contexts.map(
    ({ props }) => (props as { accessibilityLabel: string }).accessibilityLabel,
  );

const box = (label: string) => screen.getByLabelText(label);
const edge = (label: string) =>
  StyleSheet.flatten(screen.getByText(label).parent?.props.style as object);

let say: jest.SpyInstance;

beforeEach(() => {
  jest.useFakeTimers();
  jest.spyOn(AccessibilityInfo, "isReduceMotionEnabled").mockResolvedValue(true);
  say = jest.spyOn(AccessibilityInfo, "announceForAccessibility").mockClear();
  focus.mockClear();
});

afterEach(() => {
  jest.restoreAllMocks();
  jest.useRealTimers();
});

describe.each(boxes)("$label", ({ label, screenOf: Screen, ...expected }) => {
  beforeEach(async () => {
    await show(<Screen />);
  });

  test("a screen reader hears its name once, with nothing added", () => {
    expect(box(label)).not.toHaveProp("accessibilityHint", expect.anything());
    expect(screen.getAllByLabelText(label)).toHaveLength(1);
    expect(screen.getByText(label)).toHaveProp("accessible", false);
    expect(say).not.toHaveBeenCalled();
  });

  test("a tap anywhere on it starts typing in it", async () => {
    await fireEvent.press(screen.getByText(label));
    expect(focused()).toEqual([label]);
  });

  test("the keyboard's button goes to the next box, and the last box stays put", async () => {
    expect(box(label)).toHaveProp("submitBehavior", "submit");
    await fireEvent(box(label), "submitEditing");
    expect(focused()).toEqual(expected.next === null ? [] : [expected.next]);
  });

  test("its edge shows the typing, and nothing moves", async () => {
    const before = edge(label);
    await fireEvent(box(label), "focus", {});
    const { boxShadow, ...during } = edge(label) as { boxShadow?: string };
    expect(during).toEqual({ ...before, borderColor: themeColors.light.accent });
    expect(boxShadow).toBe(`0 0 0 1px ${themeColors.light.accent}`);
    await fireEvent(box(label), "blur", {});
    expect(edge(label)).toEqual(before);
    expect(say).not.toHaveBeenCalled();
  });

  test("pasted words are kept as pasted, and tidied when the person leaves", async () => {
    await fireEvent(box(label), "focus", {});
    await fireEvent.changeText(box(label), expected.typed);
    await fireEvent(box(label), "blur", {});
    expect(box(label)).toHaveDisplayValue(expected.shown);
  });

  test("it asks the phone for the right keyboard and saved words", () => {
    const { autoComplete, inputMode, placeholder, placeholderTextColor } = box(label)
      .props as Record<string, unknown>;
    expect(autoComplete).toBe(expected.fill);
    expect(inputMode).toBe(expected.keyboard);
    expect(placeholder).toBe(expected.example);
    // The design fades the example words, so they don't look typed.
    expect(placeholderTextColor).toBe(`${themeColors.light.muted}CC`);
  });
});

test.each([
  [true, "First name"],
  [false, "Mobile number"],
])("when new is %s, typing starts in %s", async (isNew, first) => {
  await show(<SignUpBoxes isNew={isNew} />);
  const starting = ["First name", "Last name", "Mobile number"].filter(
    (label) =>
      (screen.queryByLabelText(label)?.props as { autoFocus?: boolean } | undefined)?.autoFocus,
  );
  expect(starting).toEqual([first]);
  await act(async () => Promise.resolve());
});
