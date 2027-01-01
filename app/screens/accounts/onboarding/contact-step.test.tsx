import { emergencyContact } from "@questing/shared/fields";
import { fireEvent, render, screen } from "@testing-library/react-native";
import { useState } from "react";
import { AccessibilityInfo } from "react-native";

import { ThemeProvider } from "../../../theme/theme";
import { CHECK, outlines } from "../../../ui/testing";
import { type Contact, ContactStep } from "./contact-step";

jest.mock("@expo-google-fonts/national-park/useFonts", () => ({ useFonts: () => [true, null] }));
jest.mock(
  "react-native-safe-area-context",
  () => jest.requireActual<{ default: object }>("react-native-safe-area-context/jest/mock").default,
);

beforeEach(() => {
  jest.useFakeTimers();
  jest.spyOn(AccessibilityInfo, "isReduceMotionEnabled").mockResolvedValue(true);
});

afterEach(() => {
  jest.restoreAllMocks();
  jest.useRealTimers();
});

async function open() {
  const onNext = jest.fn<undefined, [Contact]>();
  const onSkip = jest.fn();
  function Step() {
    const [contact, setContact] = useState<Contact>({ name: "", phone: "", relationship: null });
    return (
      <ContactStep
        contact={contact}
        onChange={(change) => {
          setContact((current) => ({ ...current, ...change }));
        }}
        onBack={jest.fn()}
        onNext={() => {
          onNext(contact);
        }}
        onSkip={onSkip}
      />
    );
  }
  await render(
    <ThemeProvider>
      <Step />
    </ThemeProvider>,
  );
  return { onNext, onSkip };
}

const tap = (name: string) => fireEvent.press(screen.getByRole("button", { name }));
const pick = (name: string) => fireEvent.press(screen.getByRole("radio", { name }));
const type = (label: string, typed: string) =>
  fireEvent.changeText(screen.getByLabelText(label), typed);

test("a person adds someone the contract accepts", async () => {
  const { onNext } = await open();
  await type("Name", "Maria Ellis");
  await type("Phone", "+1 307 555 0142");
  expect(screen.getByLabelText("Phone")).toHaveDisplayValue("(307) 555-0142");
  await pick("Friend");
  await pick("Parent");
  expect(screen.getByRole("radio", { name: "Friend" })).not.toBeChecked();
  await tap("Continue");
  const contact = { name: "Maria Ellis", phone: "3075550142", relationship: "Parent" };
  expect(onNext).toHaveBeenCalledWith(contact);
  expect(emergencyContact.safeParse(contact).success).toBe(true);
});

test.each([
  ["no name", "  ", "3075550142", "Add a name and phone number, or skip for now"],
  ["a short number", "Maria", "307555", "Add a name and phone number, or skip for now"],
  ["an impossible number", "Maria", "1111111111", "Add a name and phone number, or skip for now"],
  ["a wrong area code", "Maria", "0755501420", "That number doesn’t look right. Check it again."],
  ["no relationship", "Maria", "3075550142", "Pick how you know them, or skip for now"],
])("%s is asked about", async (_, name, phone, words) => {
  const { onNext } = await open();
  await type("Name", name);
  await type("Phone", phone);
  await tap("Continue");
  expect(screen.getByText(words)).toBeVisible();
  expect(onNext).not.toHaveBeenCalled();
  await pick("Friend");
  expect(screen.queryByText(words)).toBeNull();
});

test("a half-filled contact can still be skipped", async () => {
  const { onNext, onSkip } = await open();
  await type("Name", "Maria");
  await tap("Skip for now");
  expect(onSkip).toHaveBeenCalledTimes(1);
  expect(onNext).not.toHaveBeenCalled();
});

test("only the picked relationship has a check, so it shows without color", async () => {
  await open();
  const all = ["Parent", "Partner", "Friend", "Sibling"];
  for (const name of all) expect(outlines("radio", name)).toEqual([]);
  for (const picked of all) {
    await pick(picked);
    for (const name of all) {
      expect(outlines("radio", name)).toEqual(name === picked ? [CHECK] : []);
    }
  }
});

// The taps on the phones look at a box by its name here, so a name elsewhere on the screen never counts.
test("each box has the name that the phone taps look for", async () => {
  await open();
  expect(screen.getByTestId("contact-name")).toBe(screen.getByLabelText("Name"));
  expect(screen.getByTestId("contact-phone")).toBe(screen.getByLabelText("Phone"));
});
