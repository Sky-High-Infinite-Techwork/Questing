import { act, fireEvent, screen } from "@testing-library/react-native";
import {
  AccessibilityInfo,
  Animated,
  type RefreshControlProps,
  type StyleProp,
  StyleSheet,
  Text,
  type ViewStyle,
} from "react-native";

import { show } from "../ui/testing";
import { JobScreen } from "./job-screen";

jest.mock("@expo-google-fonts/national-park/useFonts", () => ({ useFonts: () => [true, null] }));
jest.mock(
  "react-native-safe-area-context",
  () => jest.requireActual<{ default: object }>("react-native-safe-area-context/jest/mock").default,
);
jest.mock("../ui/job-picture", () => ({
  JobPicture: ({ jobType }: { jobType: string }) => {
    const { Text: Words } = jest.requireActual<typeof import("react-native")>("react-native");
    return <Words>{`Picture of ${jobType}`}</Words>;
  },
}));

beforeEach(() => {
  jest.useFakeTimers();
});

afterEach(() => {
  jest.restoreAllMocks();
  jest.useRealTimers();
});

async function open({
  reduceMotion = false,
  ...props
}: { reduceMotion?: boolean } & Partial<Parameters<typeof JobScreen>[0]> = {}) {
  jest.spyOn(AccessibilityInfo, "isReduceMotionEnabled").mockResolvedValue(reduceMotion);
  const loop = jest.spyOn(Animated, "loop");
  await show(
    <JobScreen
      jobType="Fencing"
      title={<Text>Back</Text>}
      isPaused={false}
      refresh={{ isRunning: false, onPull: jest.fn() }}
      {...props}
    >
      <Text>Fix a fence</Text>
    </JobScreen>,
  );
  await act(async () => {
    await jest.advanceTimersByTimeAsync(10);
  });
  return loop;
}

const picture = (jobType: string) =>
  screen.queryByText(`Picture of ${jobType}`, { includeHiddenElements: true });

test("it opens on the picture of its kind of work, which a screen reader skips", async () => {
  await open();
  expect(picture("Fencing")).toBeOnTheScreen();
  expect(screen.queryByText("Picture of Fencing")).toBeNull();
  expect(screen.getByText("Fix a fence")).toBeOnTheScreen();
  expect(screen.getByText("Back")).toBeOnTheScreen();
});

test.each([null, "Moon mining"])(
  "with %s for a kind of work it opens on plain sky",
  async (job) => {
    await open({ jobType: job });
    expect(screen.queryByText(/Picture of/, { includeHiddenElements: true })).toBeNull();
    expect(screen.getByText("Fix a fence")).toBeOnTheScreen();
  },
);

test("snow falls only on a snow job, in sight, with motion allowed", async () => {
  expect(await open()).not.toHaveBeenCalled();
  jest.restoreAllMocks();
  await screen.unmount();
  expect(await open({ jobType: "Snow removal" })).toHaveBeenCalled();
  jest.restoreAllMocks();
  await screen.unmount();
  expect(await open({ jobType: "Snow removal", reduceMotion: true })).not.toHaveBeenCalled();
  jest.restoreAllMocks();
  await screen.unmount();
  expect(await open({ jobType: "Snow removal", isPaused: true })).not.toHaveBeenCalled();
});

test("the words can always scroll clear of the buttons, however tall those are", async () => {
  await open({ buttons: <Text>Apply</Text> });
  await fireEvent(screen.getByTestId("held buttons"), "layout", {
    nativeEvent: { layout: { height: 210 } },
  });
  const sheet = screen.getByTestId("sheet").props.style as StyleProp<ViewStyle>;
  expect(StyleSheet.flatten(sheet)?.paddingBottom).toBeGreaterThan(210);
});

test("without buttons, nothing is held at the bottom", async () => {
  await open();
  expect(screen.queryByTestId("held buttons")).toBeNull();
});

test("pulling it down asks for a new load", async () => {
  const onPull = jest.fn();
  await open({ refresh: { isRunning: false, onPull } });
  const { refreshControl } = screen.getByTestId("job screen").props as {
    refreshControl: { props: RefreshControlProps };
  };
  await refreshControl.props.onRefresh?.();
  expect(onPull).toHaveBeenCalledTimes(1);
});
