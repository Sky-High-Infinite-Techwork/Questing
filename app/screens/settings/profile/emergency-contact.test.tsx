// Synthetic Settings and Safety callers share one in-memory contact row.
import { fireEvent, screen } from "@testing-library/react-native";
import { useState } from "react";

import { ThemeProvider } from "../../../theme/theme";
import { Button } from "../../../ui/button";
import { show } from "../../../ui/testing";
import { EmergencyContact, type Change } from "./emergency-contact";

jest.mock("@expo-google-fonts/national-park/useFonts", () => ({ useFonts: () => [true, null] }));
jest.mock(
  "react-native-safe-area-context",
  () => jest.requireActual<{ default: object }>("react-native-safe-area-context/jest/mock").default,
);

const confirmed = { name: "Ren", phone: "+13075550100", relationship: "Sibling" };
const other = { name: "Sky", phone: "+13075550101", relationship: "Friend" };
const saved = { account: "a", revision: 1, savedAt: new Date(), confirmed };
const stage = jest.fn<boolean, [Change]>(() => true);
const retry = jest.fn();
const props = { account: "a", saved, status: null, retry, stage };
const tap = (name: string) => fireEvent.press(screen.getByRole("button", { name }));
const type = (label: string, text: string) =>
  fireEvent.changeText(screen.getByLabelText(label), text);
const choose = (name: string) => fireEvent.press(screen.getByRole("radio", { name }));
const picker = "Pick from my contacts";
beforeEach(() => {
  jest.clearAllMocks();
});

function Entry({ empty = false }) {
  const [page, open] = useState("");
  const [pending, set] = useState<Change>();
  function link(label: string) {
    function navigate() {
      open(label === "Back" ? "" : label);
    }
    return <Button label={label} onPress={navigate} />;
  }
  function queue(change: Change) {
    if (!stage(change)) return false;
    set(change);
    return true;
  }
  const snapshot = { ...saved, confirmed: empty ? null : confirmed, pending };
  return page ? (
    <>
      {link("Back")}
      <EmergencyContact {...props} status="noSignal" saved={snapshot} stage={queue} />
    </>
  ) : (
    <>
      {link("Settings and help")}
      {link("Safety and SOS")}
    </>
  );
}

test("Settings adds only a whole valid contact and Safety still shows it waiting", async () => {
  await show(<Entry empty />);
  await tap("Settings and help");
  await tap("Add");
  await tap("Save contact");
  expect(screen.getByText("Waiting for sign-off")).toBeVisible();
  await type("Name", "  Sky  ");
  await type("Mobile number", "(307) 555-0101");
  await tap("Save contact");
  expect(screen.getByText("Pick how you know them.")).toBeVisible();
  await choose("Friend");
  await tap("Save contact");
  await tap("Back");
  await tap("Safety and SOS");
  expect(screen.getByText("Waiting to send. You don’t have a saved contact yet.")).toBeVisible();
  expect(screen.getByText(/Sky/)).toBeVisible();
  expect(stage.mock.calls).toEqual([[{ emergencyContact: other }]]);
});

test("Settings shows both missing fields on Save and clears each correction separately", async () => {
  await show(<Entry empty />);
  await tap("Settings and help");
  await tap("Add");
  await type("Name", "   ");
  await tap("Save contact");
  expect(screen.getByText("Add a name")).toBeVisible();
  expect(screen.getByLabelText("Name")).toHaveProp("accessibilityHint", "Add a name");
  expect(screen.getByText("Enter all 10 digits")).toBeVisible();
  expect(screen.getByLabelText("Mobile number")).toHaveProp(
    "accessibilityHint",
    "Enter all 10 digits",
  );
  await type("Name", "Sky");
  expect(screen.queryByText("Add a name")).toBeNull();
  expect(screen.getByText("Enter all 10 digits")).toBeVisible();
  await type("Mobile number", other.phone);
  expect(screen.queryByText("Enter all 10 digits")).toBeNull();
  expect(stage).not.toHaveBeenCalled();
  await choose("Friend");
  await tap("Save contact");
  expect(stage.mock.calls).toEqual([[{ emergencyContact: other }]]);
});

test("Safety distinguishes incomplete numbers from malformed ones without staging either", async () => {
  await show(<Entry />);
  await tap("Safety and SOS");
  await tap("Edit");
  const digits = "3075550101";
  for (let length = 0; length < digits.length; length++) {
    await type("Mobile number", digits.slice(0, length));
    await tap("Save contact");
    expect(screen.getByText("Enter all 10 digits")).toBeVisible();
  }
  for (const phone of ["(307) 555-010", "+1 307-555-010"]) {
    await type("Mobile number", phone);
    await tap("Save contact");
    expect(screen.getByText("Enter all 10 digits")).toBeVisible();
  }
  for (const phone of ["1234567890", "3071550101", "+3075550101", "30755501012", "3075550101x"]) {
    await type("Mobile number", phone);
    await tap("Save contact");
    expect(screen.getByText("That number doesn’t look right. Check it again.")).toBeVisible();
    expect(screen.queryByText("Enter all 10 digits")).toBeNull();
  }
  expect(stage).not.toHaveBeenCalled();
  await type("Mobile number", digits);
  await tap("Save contact");
  expect(stage.mock.calls).toEqual([[{ emergencyContact: { ...confirmed, phone: other.phone } }]]);
});

test("Safety prefills all fields, Close discards and removal needs confirmation", async () => {
  await show(<Entry />);
  await tap("Safety and SOS");
  await tap("Edit");
  await type("Name", "Sky");
  await tap("Close");
  await tap("Edit");
  expect(screen.getByLabelText("Name")).toHaveDisplayValue("Ren");
  expect(screen.getByLabelText("Mobile number")).toHaveDisplayValue(confirmed.phone);
  expect(screen.getByRole("radio", { name: "Sibling" })).toBeChecked();
  await tap("Remove contact");
  await tap("Cancel");
  expect(stage).not.toHaveBeenCalled();
  await tap("Remove contact");
  await tap("Remove");
  await tap("Back");
  await tap("Settings and help");
  expect(screen.getByText(/Ren/)).toBeVisible();
  expect(screen.getByText("Remove contact")).toBeVisible();
  expect(screen.getByText("Waiting to send. Alerts still go to your saved contact.")).toBeVisible();
  expect(stage.mock.calls).toEqual([[{ emergencyContact: null }]]);
});

test("a refused replacement retains the draft for retry, with no partial or repeated save", async () => {
  stage.mockReturnValueOnce(false);
  await show(<EmergencyContact {...props} pick={() => other} />);
  await tap("Edit");
  await tap(picker);
  await tap("Save contact");
  expect(stage).not.toHaveBeenCalled();
  await choose("Friend");
  await tap("Save contact");
  expect(screen.getByText("Couldn’t save this. Try again.")).toBeVisible();
  expect(screen.getByLabelText("Name")).toHaveDisplayValue("Sky");
  await tap("Save contact");
  expect(stage).toHaveBeenCalledTimes(2);
  expect(stage).toHaveBeenLastCalledWith({ emergencyContact: other });
});

test("cancel, denied access and no US number leave manual entry intact", async () => {
  const pick = jest
    .fn()
    .mockReturnValueOnce(null)
    .mockReturnValueOnce("denied")
    .mockReturnValueOnce({ ...other, phone: "+44 207 555 01" });
  await show(<EmergencyContact {...props} pick={pick} />);
  await tap("Edit");
  await type("Name", "Draft");
  await tap(picker);
  await tap(picker);
  expect(screen.getByText(/Couldn’t open/)).toBeVisible();
  await tap(picker);
  expect(screen.getByText(/No US phone/)).toBeVisible();
  expect(screen.getByLabelText("Name")).toHaveDisplayValue("Draft");
  await type("Mobile number", "307-555-0101");
  await tap("Save contact");
  expect(stage).toHaveBeenCalledWith({
    emergencyContact: { ...confirmed, name: "Draft", phone: other.phone },
  });
});

test("no truncated or foreign numbers, blank names, overlong names or unchanged saves", async () => {
  await show(<EmergencyContact {...props} />);
  await tap("Edit");
  for (const phone of ["+3075550101", "30755501012", "3075550100 ext 1", "1234567890", ""]) {
    await type("Mobile number", phone);
    await tap("Save contact");
  }
  await type("Mobile number", "3075550100");
  for (const name of [" ", "x".repeat(101), " Ren "]) {
    await type("Name", name);
    await tap("Save contact");
  }
  expect(stage).not.toHaveBeenCalled();
});

test("pending replacement stays separate until a new confirmed revision arrives", async () => {
  const next = { ...saved, revision: 2, confirmed: other };
  const pending = { emergencyContact: other };
  await show(<EmergencyContact {...props} saved={{ ...saved, pending }} />);
  expect(screen.getByText(/Ren/)).toBeVisible();
  expect(screen.getByText(/Sky/)).toBeVisible();
  expect(screen.queryByText("Edit")).toBeNull();
  await screen.rerender(
    <ThemeProvider>
      <EmergencyContact {...props} saved={next} />
    </ThemeProvider>,
  );
  expect(screen.queryByText(/Ren|Waiting to send/)).toBeNull();
  await tap("Edit");
  expect(screen.getByLabelText("Name")).toHaveDisplayValue("Sky");
  await tap("Remove contact");
  await screen.rerender(
    <ThemeProvider>
      <EmergencyContact {...props} saved={{ ...saved, revision: 3 }} />
    </ThemeProvider>,
  );
  expect(screen.queryByText("Remove")).toBeNull();
  expect(stage).not.toHaveBeenCalled();
});

test("a missing or different account cannot disclose or edit a saved contact", async () => {
  for (const status of ["failed", "updating", "noSignal"] as const) {
    await show(<EmergencyContact {...props} account="b" status={status} />);
    expect(screen.queryByText(/Ren|Edit|Add/)).toBeNull();
    if (status === "failed") await tap("Try again");
    await screen.unmount();
  }
  expect(retry).toHaveBeenCalledTimes(1);
});
