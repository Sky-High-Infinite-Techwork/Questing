import { act, fireEvent, screen } from "@testing-library/react-native";
import { AccessibilityInfo, Animated, StyleSheet } from "react-native";

import { type Sending, SendingLine } from "./sending-line";
import { Bone, Skeleton, SkeletonRows } from "./skeleton";
import { Empty, LoadProblem } from "./states";
import { StatusLine } from "./status-line";
import { show } from "./testing";
import { ageWords, sinceWords } from "./words";

jest.mock("@expo-google-fonts/national-park/useFonts", () => ({ useFonts: () => [true, null] }));
jest.mock(
  "react-native-safe-area-context",
  () => jest.requireActual<{ default: object }>("react-native-safe-area-context/jest/mock").default,
);

afterEach(() => {
  jest.restoreAllMocks();
  jest.useRealTimers();
});

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
/** A Saturday, in the middle of the day. */
const now = new Date(2026, 11, 26, 12);
const ago = (time: number) => new Date(now.getTime() - time);

test.each([
  [-HOUR, "Updated just now"],
  [59_999, "Updated just now"],
  [MINUTE, "Updated 1 min ago"],
  [HOUR - 1, "Updated 59 min ago"],
  [HOUR, "Updated 1 h ago"],
  [DAY - 1, "Updated 23 h ago"],
  [DAY, "Updated 1 day ago"],
  [2 * DAY, "Updated 2 days ago"],
])("saved %d ms ago reads %j", (time, words) => {
  expect(ageWords(ago(time), now)).toBe(words);
});

test("since names the weekday, and the date once a weekday could be the wrong week", () => {
  expect(sinceWords(ago(4 * DAY), now)).toBe("Tuesday");
  expect(sinceWords(ago(7 * DAY), now)).toBe("December 19");
});

test("the age counts up, and is not read out again", async () => {
  jest.useFakeTimers({ now });
  const say = jest.spyOn(AccessibilityInfo, "announceForAccessibility").mockClear();
  await show(<StatusLine status="noSignal" savedAt={ago(5 * MINUTE)} />);
  expect(screen.getByText("Updated 5 min ago")).toBeVisible();
  await act(async () => {
    await jest.advanceTimersByTimeAsync(2 * MINUTE);
  });
  expect(screen.getByText("Updated 7 min ago")).toBeVisible();
  expect(say.mock.calls).toEqual([["No signal. We’ll try again when you’re back online."]]);
});

test("while it updates there is no age, and when all is well there is no line", async () => {
  await show(<StatusLine status="updating" savedAt={ago(DAY)} />);
  expect(screen.getByText("Updating.")).toBeVisible();
  expect(screen.queryByText(/ago/)).toBeNull();
  await show(<StatusLine status={null} savedAt={ago(DAY)} />);
  expect(screen.queryByText(/Updat/)).toBeNull();
});

const tap = {
  onRetry: jest.fn(),
  onRemove: jest.fn(),
  onFix: jest.fn(),
  onChange: jest.fn(),
  onSend: jest.fn(),
  onOpenFirst: jest.fn(),
};

const sendings: [string, Sending, [string, jest.Mock][]][] = [
  ["Waiting to send.", { at: "waiting" }, []],
  [
    "Waiting to send. Not applied yet.",
    { at: "waiting", own: "Waiting to send. Not applied yet." },
    [],
  ],
  ["Sending…", { at: "sending" }, []],
  ["This may have gone through. We’ll check when you’re back online.", { at: "unsure" }, []],
  [
    "Waiting for your video to send first.",
    { at: "behind", first: { name: "your video" }, onOpenFirst: tap.onOpenFirst },
    [["Waiting for your video to send first.", tap.onOpenFirst]],
  ],
  [
    "Fix the one before this first.",
    { at: "behind", first: "refused", onOpenFirst: tap.onOpenFirst },
    [["Fix the one before this first.", tap.onOpenFirst]],
  ],
  [
    "Waiting for sign-off",
    { at: "unchecked", ...tap },
    [
      ["Change", tap.onChange],
      ["Remove", tap.onRemove],
    ],
  ],
  ["Waiting for sign-off", { at: "needs yes", onRemove: tap.onRemove }, [["Remove", tap.onRemove]]],
  [
    "Waiting for sign-off",
    { at: "behind", first: "unchecked", onOpenFirst: tap.onOpenFirst },
    [["Waiting for sign-off", tap.onOpenFirst]],
  ],
  [
    "That didn’t send. It’s still on this phone. Try again.",
    { at: "failed", ...tap },
    [
      ["Try again", tap.onRetry],
      ["Remove", tap.onRemove],
    ],
  ],
  [
    "That didn’t send. This quest is full.",
    { at: "refused", reason: "This quest is full.", ...tap },
    [
      ["Fix it", tap.onFix],
      ["Try again", tap.onRetry],
      ["Remove", tap.onRemove],
    ],
  ],
  [
    "This has been waiting since Tuesday. Still want to send it?",
    { at: "late", since: ago(4 * DAY), ...tap },
    [
      ["Send it", tap.onSend],
      ["Remove", tap.onRemove],
    ],
  ],
];

test.each(sendings)("%s", async (words, sending, buttons) => {
  jest.useFakeTimers({ now });
  await show(<SendingLine sending={sending} />);
  expect(screen.getByText(words)).toBeVisible();
  expect(screen.queryAllByRole("button")).toHaveLength(buttons.length);
  for (const [name, heard] of buttons) {
    heard.mockClear();
    await fireEvent.press(screen.getByRole("button", { name }));
    expect(heard).toHaveBeenCalledTimes(1);
  }
});

test("a refused thing with nothing to fix offers no Fix it", async () => {
  const { onRetry, onRemove } = tap;
  await show(<SendingLine sending={{ at: "refused", reason: "It’s full.", onRetry, onRemove }} />);
  expect(screen.queryByRole("button", { name: "Fix it" })).toBeNull();
});

test("loading shapes say what is loading, and only shine without Reduce Motion", async () => {
  const loop = jest.spyOn(Animated, "loop");
  const setting = jest.spyOn(AccessibilityInfo, "isReduceMotionEnabled").mockResolvedValue(true);
  await show(<SkeletonRows label="Loading your quests" count={3} />);
  expect(screen.getByRole("progressbar", { name: "Loading your quests" })).toBeVisible();
  expect(loop).not.toHaveBeenCalled();

  setting.mockResolvedValue(false);
  await show(<SkeletonRows label="Loading your quests" count={3} />);
  expect(loop).toHaveBeenCalled();
});

test("a shape's light stays hidden until its size is known, then crosses all of it", async () => {
  await show(
    <Skeleton label="Loading your next step">
      <Bone height={78} />
    </Skeleton>,
  );
  const [bone] = screen.getByRole("progressbar").children;
  if (typeof bone !== "object") throw new Error("The shape is missing.");
  const light = () => {
    const [part] = bone.children;
    return StyleSheet.flatten(typeof part === "object" ? (part.props.style as object) : {});
  };
  expect(light()).toMatchObject({ opacity: 0 });
  await fireEvent(bone, "layout", { nativeEvent: { layout: { width: 354 } } });
  expect(light()).toMatchObject({ opacity: 1, transform: [{ translateX: -354 }] });
});

test("a first load that failed says how to try again", async () => {
  await show(<LoadProblem what="your quests" />);
  expect(screen.getByRole("alert")).toHaveTextContent(
    "Couldn’t load your quests.Pull down to try again.",
  );
  await show(<LoadProblem what="notifications" onRetry={tap.onRetry} />);
  tap.onRetry.mockClear();
  await fireEvent.press(screen.getByRole("button", { name: "Try again" }));
  expect(tap.onRetry).toHaveBeenCalledTimes(1);
  expect(screen.queryByText("Pull down to try again.")).toBeNull();
});

test("an empty list offers the next step", async () => {
  const onPress = jest.fn();
  await show(<Empty title="No quests yet." action={{ label: "Find work", onPress }} />);
  await fireEvent.press(screen.getByRole("button", { name: "Find work" }));
  expect(onPress).toHaveBeenCalledTimes(1);
});
