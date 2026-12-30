import { act, fireEvent, screen } from "@testing-library/react-native";
import { Linking } from "react-native";

import { questLink } from "../../links/quest-link";
import { show } from "../../ui/testing";
import { outage } from "./outage";
import { Recovery } from "./recovery";

jest.mock("@expo-google-fonts/national-park/useFonts", () => ({ useFonts: () => [true, null] }));
jest.mock(
  "react-native-safe-area-context",
  () => jest.requireActual<{ default: object }>("react-native-safe-area-context/jest/mock").default,
);

const button = (name: string) => screen.getByRole("button", { name });
const press = (name: string) => fireEvent.press(button(name));

afterEach(() => {
  jest.clearAllMocks();
  jest.restoreAllMocks();
});

test("a broken link offers a way back without displaying the incoming link", async () => {
  const onHome = jest.fn();
  const onMap = jest.fn();
  const route = questLink("https://example.test/q/private-address", "https://example.test");
  if (route.at !== "bad-link") throw new Error("Expected a bad link");
  await show(<Recovery {...route} onHome={onHome} onMap={onMap} />);
  expect(screen.getByRole("header")).toHaveTextContent("That link doesn’t work");
  expect(screen.getByText("The quest may be finished or taken down.")).toBeVisible();
  expect(screen.queryByText(/private-address|example.test/)).toBeNull();
  expect(screen.getAllByRole("button")).toHaveLength(2);
  await press("Go to Home");
  expect(onHome).toHaveBeenCalledTimes(1);
  expect(onMap).not.toHaveBeenCalled();
  await press("Find work near me");
  expect(onMap).toHaveBeenCalledTimes(1);
});

test.each(["down", "planned"] as const)(
  "the %s screen keeps help available and only probes on request",
  async (at) => {
    const end = new Date(2030, 1, 1, 3, 17);
    const route = await outage(
      { online: true, answered: false },
      () =>
        Promise.resolve(at === "planned" ? { endsAt: end.toISOString(), extra: "private" } : null),
      end.getTime() - 60000,
    );
    if (route?.at !== at) throw new Error("Unexpected outage state");
    const onCheck = jest.fn().mockResolvedValue(undefined);
    const onSafety = jest.fn();
    const open = jest.spyOn(Linking, "openURL").mockResolvedValue();
    await show(<Recovery {...route} onCheck={onCheck} onSafety={onSafety} />);
    expect(screen.getByRole("header")).toHaveTextContent(
      at === "down" ? "Questing is down for a moment" : "Back at 3:17 AM",
    );
    expect(
      screen.getByText(
        at === "down"
          ? "It’s not your phone or your signal, and we’re on it. Anything waiting to send is safe on this phone."
          : "We’re doing planned work tonight. Quests, chats and pay are safe.",
      ),
    ).toBeVisible();
    expect(screen.queryByText(/private|No signal/)).toBeNull();
    await press("Safety");
    expect(onSafety).toHaveBeenCalledTimes(1);
    expect(open).not.toHaveBeenCalled();
    await press("Call 911");
    expect(open).toHaveBeenCalledWith("tel:911");
    expect(onCheck).not.toHaveBeenCalled();
    await press("Try again");
    expect(onCheck).toHaveBeenCalledTimes(1);
    expect(onCheck).toHaveBeenCalledWith();
  },
);

test("a slow probe blocks repeat taps, keeps Safety usable and recovers after failure", async () => {
  let fail: () => void;
  const pending = new Promise<void>((_, reject) => {
    fail = () => {
      reject(new Error("private diagnostic"));
    };
  });
  const onCheck = jest.fn().mockReturnValueOnce(pending);
  const onSafety = jest.fn();
  await show(<Recovery at="down" onCheck={onCheck} onSafety={onSafety} />);
  await press("Try again");
  expect(button("Trying…")).toBeDisabled();
  await press("Trying…");
  expect(onCheck).toHaveBeenCalledTimes(1);
  await press("Safety");
  expect(onSafety).toHaveBeenCalledTimes(1);
  await act(async () => {
    fail();
    await Promise.resolve();
  });
  expect(screen.queryByText(/private/)).toBeNull();
  await press("Try again");
  expect(onCheck).toHaveBeenCalledTimes(2);
});

test("without Safety access a failed dial still gives instructions", async () => {
  jest.spyOn(Linking, "openURL").mockRejectedValue(new Error("private"));
  await show(<Recovery at="down" onCheck={jest.fn()} onSafety={null} />);
  expect(screen.queryByRole("button", { name: "Safety" })).toBeNull();
  await press("Call 911");
  expect(
    await screen.findByText("We couldn’t open the phone app. Dial 911 yourself."),
  ).toBeVisible();
});
