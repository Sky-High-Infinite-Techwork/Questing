import { act, fireEvent, render, screen } from "@testing-library/react-native";
import { type ComponentProps, type ReactElement, useState } from "react";
import { AccessibilityInfo, Animated, AppState, type RefreshControlProps } from "react-native";

import { ThemeProvider } from "../../theme/theme";
import { Home } from "./home";
import type { Account, LoadAccount } from "./use-account";

jest.mock("@expo-google-fonts/national-park/useFonts", () => ({ useFonts: () => [true, null] }));
jest.mock(
  "react-native-safe-area-context",
  () => jest.requireActual<{ default: object }>("react-native-safe-area-context/jest/mock").default,
);

const rowan: Account = {
  accountId: "5f0c2f3e-7f0b-4a55-9d55-0f6b0c1d2e3f",
  firstName: "Rowan",
  town: "Afton",
  findsWork: true,
  postsQuests: false,
  isIdVerified: true,
};
const noSignal = { ok: false, code: "no_signal", message: "No answer came back." } as const;
const broken = { ok: false, code: "server_error", message: "Something went wrong." } as const;
const loaded = (change: Partial<Account> = {}) =>
  ({ ok: true, data: { ...rowan, ...change } }) as const;
type Answer = Awaited<ReturnType<LoadAccount>>;

const offWords = "No signal. We’ll try again when you’re back online.";
const savedWords = "Saved on this phone. We’ll update this when you’re back online.";
const problemWords = "We couldn’t load your next step.";
const later = (ms: number) => act(() => jest.advanceTimersByTimeAsync(ms));

beforeEach(() => {
  jest.useFakeTimers({ now: new Date(2027, 0, 14, 9, 30) });
});

afterEach(() => {
  jest.restoreAllMocks();
  jest.useRealTimers();
});

interface Opening {
  /** Each load takes the next answer, and the last one repeats. "never" keeps loading. */
  answers: [...Answer[], Answer | "never"];
  saved?: Account | null;
  reduceMotion?: boolean;
}

async function open({ answers, saved = null, reduceMotion = true }: Opening) {
  jest.spyOn(AccessibilityInfo, "isReduceMotionEnabled").mockResolvedValue(reduceMotion);
  const left = [...answers];
  const load = jest.fn<ReturnType<LoadAccount>, Parameters<LoadAccount>>(() => {
    const answer = left.length > 1 ? left.shift() : left[0];
    return answer === undefined || answer === "never"
      ? new Promise(() => {})
      : Promise.resolve(answer);
  });
  const did = {
    onLoaded: jest.fn(),
    onFindWork: jest.fn(),
    onPostQuest: jest.fn(),
    onVerifyId: jest.fn(),
  };
  function Saver(props: Partial<ComponentProps<typeof Home>>) {
    const [account, setAccount] = useState(saved);
    return (
      <ThemeProvider>
        <Home
          {...did}
          account={account}
          load={load}
          onLoaded={(next) => {
            did.onLoaded(next);
            setAccount(next);
          }}
          endSpace={100}
          isPaused={false}
          {...props}
        />
      </ThemeProvider>
    );
  }
  const view = await render(<Saver />);
  await later(10);
  return {
    ...did,
    load,
    unmount: view.unmount,
    show: () => view.rerender(<Saver />),
    hide: () => view.rerender(<Saver isPaused />),
  };
}

const tap = (name: string | RegExp) => fireEvent.press(screen.getByRole("button", { name }));
const spinner = () =>
  (screen.getByTestId("sky screen").props.refreshControl as ReactElement<RefreshControlProps>)
    .props;
const pull = () => act(() => spinner().onRefresh?.());

test("greets the person, with the day, their town and their badges", async () => {
  await open({ answers: [loaded()] });
  expect(screen.getByRole("header", { name: "Good morning, Rowan" })).toBeVisible();
  expect(screen.getByText("Thursday, January 14 in Afton")).toBeVisible();
  expect(screen.getByText("New on Questing")).toBeVisible();
  expect(screen.getByText("ID verified")).toBeVisible();
  expect(screen.queryByRole("button", { name: "Verify your ID" })).toBeNull();
});

test.each([
  [3, "Good evening"],
  [4, "Good morning"],
  [12, "Good afternoon"],
  [17, "Good evening"],
])("at %i o'clock it says %s", async (hour, words) => {
  jest.setSystemTime(new Date(2027, 0, 14, hour));
  await open({ answers: [loaded()] });
  expect(screen.getByRole("header", { name: `${words}, Rowan` })).toBeVisible();
});

test("a new person is sent to the map to find work", async () => {
  const { onFindWork, onPostQuest } = await open({ answers: [loaded()] });
  expect(screen.getByText("Jobs near Afton are on the map.")).toBeVisible();
  await tap(/Find your first job\./);
  expect(onFindWork).toHaveBeenCalledTimes(1);
  await tap(/^Post a quest/);
  expect(onPostQuest).toHaveBeenCalledTimes(1);
});

test("someone who skipped the ID check can do it from Home, and can still look around", async () => {
  const { onVerifyId } = await open({ answers: [loaded({ isIdVerified: false })] });
  expect(screen.getByText("Find your first job.")).toBeVisible();
  expect(screen.queryByText("ID verified")).toBeNull();
  await tap("Verify your ID");
  expect(onVerifyId).toHaveBeenCalledTimes(1);
});

test("someone who only posts is set, and can still do either", async () => {
  const { onFindWork, onPostQuest } = await open({
    answers: [loaded({ findsWork: false, postsQuests: true })],
  });
  expect(screen.getByText("You’re set for now.")).toBeVisible();
  await tap("Find work");
  expect(onFindWork).toHaveBeenCalledTimes(1);
  await tap("post a quest");
  expect(onPostQuest).toHaveBeenCalledTimes(1);
});

test("the first load shows a grey card and no made-up name", async () => {
  await open({ answers: ["never"] });
  expect(screen.getByLabelText("Loading your next step")).toBeVisible();
  expect(screen.getByRole("header", { name: "Good morning" })).toBeVisible();
  expect(screen.queryByText("New on Questing")).toBeNull();
  expect(screen.queryByText("Updating.")).toBeNull();
});

test("the grey card is still with Reduce Motion on", async () => {
  const loops = jest.spyOn(Animated, "timing");
  await open({ answers: ["never"], reduceMotion: true });
  const sweeps = () => loops.mock.calls.filter(([, { duration }]) => duration === 1400);
  expect(sweeps()).toHaveLength(0);
  await screen.unmount();
  await open({ answers: ["never"], reduceMotion: false });
  expect(sweeps().length).toBeGreaterThan(0);
});

test("a first load that fails says so once, and pulling down tries again", async () => {
  const { load, onLoaded } = await open({ answers: [broken, loaded()] });
  expect(screen.getByText(problemWords)).toBeVisible();
  expect(screen.queryByText("Couldn’t update. Pull down to try again.")).toBeNull();
  await pull();
  await later(10);
  expect(load).toHaveBeenCalledTimes(2);
  expect(onLoaded).toHaveBeenCalledWith(rowan);
  expect(screen.queryByText(problemWords)).toBeNull();
  expect(screen.getByText("Find your first job.")).toBeVisible();
});

test("pulling down says it is updating until the answer is in", async () => {
  await open({ answers: [loaded(), "never"] });
  expect(spinner().refreshing).toBe(false);
  await pull();
  expect(spinner().refreshing).toBe(true);
  expect(screen.getByText("Updating.")).toBeVisible();
  expect(screen.getByText("Find your first job.")).toBeVisible();
});

test("an update that fails keeps what was there", async () => {
  await open({ saved: rowan, answers: [broken] });
  expect(screen.getByText("Couldn’t update. Pull down to try again.")).toBeVisible();
  expect(screen.getByText("Find your first job.")).toBeVisible();
  expect(screen.queryByText(savedWords)).toBeNull();
});

test("with no signal Home shows what this phone saved, and updates by itself later", async () => {
  const { load } = await open({ saved: rowan, answers: [noSignal, noSignal, loaded()] });
  expect(screen.getByRole("header", { name: "Good morning, Rowan" })).toBeVisible();
  expect(screen.getByText(offWords)).toBeVisible();
  expect(screen.getByText(savedWords)).toBeVisible();
  await later(30_000);
  expect(load).toHaveBeenCalledTimes(2);
  expect(screen.getByText(offWords)).toBeVisible();
  await later(30_000);
  expect(load).toHaveBeenCalledTimes(3);
  expect(screen.queryByText(offWords)).toBeNull();
  expect(screen.queryByText(savedWords)).toBeNull();
  await later(120_000);
  expect(load).toHaveBeenCalledTimes(3);
});

test("no signal and nothing saved says both", async () => {
  await open({ answers: [noSignal] });
  expect(screen.getByText(problemWords)).toBeVisible();
  expect(screen.getByText(offWords)).toBeVisible();
});

test("a pull with no saved answer replaces the first error with one loading card", async () => {
  await open({ answers: [noSignal, "never"] });
  await pull();
  expect(screen.getByRole("progressbar", { name: "Loading your next step" })).toBeVisible();
  expect(screen.getByText("Updating.")).toBeVisible();
  expect(screen.queryByText(problemWords)).toBeNull();
  expect(screen.queryByText(offWords)).toBeNull();
});

test("pulling again after a failed offline retry clears the warning and updates Home", async () => {
  const { onFindWork } = await open({
    saved: rowan,
    answers: [noSignal, broken, loaded({ town: "Alpine" })],
  });
  expect(screen.getByText(offWords)).toBeVisible();
  await pull();
  await later(10);
  expect(screen.queryByText(offWords)).toBeNull();
  const warning = "Couldn’t update. Pull down to try again.";
  expect(screen.getByText(warning)).toBeVisible();
  expect(screen.queryByRole("progressbar")).toBeNull();
  await tap(/Find your first job\./);
  expect(onFindWork).toHaveBeenCalledTimes(1);
  await pull();
  await later(10);
  expect(screen.queryByText(warning)).toBeNull();
  expect(screen.getByText("Jobs near Alpine are on the map.")).toBeVisible();
});

test("out of sight it stops asking, and asks again when it is back", async () => {
  const { load, hide, show } = await open({ saved: rowan, answers: [noSignal] });
  await hide();
  await later(120_000);
  expect(load).toHaveBeenCalledTimes(1);
  await show();
  await later(10);
  expect(load).toHaveBeenCalledTimes(2);
});

test("coming back to the app asks again", async () => {
  const listen = jest.spyOn(AppState, "addEventListener");
  const { load } = await open({ answers: [loaded()] });
  await act(() => {
    listen.mock.calls.forEach(([, change]) => {
      change("background");
      change("active");
    });
  });
  expect(load).toHaveBeenCalledTimes(2);
});

test("a pull while an answer is on its way does not ask twice", async () => {
  const { load } = await open({ saved: rowan, answers: ["never"] });
  await pull();
  await later(10);
  expect(load).toHaveBeenCalledTimes(1);
});

test("an answer that comes after signing out is dropped", async () => {
  let answer: (value: Answer) => void = () => {};
  const { load, onLoaded, unmount, hide, show } = await open({ answers: [loaded()] });
  onLoaded.mockClear();
  load.mockReturnValueOnce(
    new Promise((resolve) => {
      answer = resolve;
    }),
  );
  await hide();
  await show();
  await unmount();
  answer(loaded({ firstName: "Someone else" }));
  await later(10);
  expect(onLoaded).not.toHaveBeenCalled();
});

test("a screen reader on iPhone hears how an update went", async () => {
  const say = jest.spyOn(AccessibilityInfo, "announceForAccessibility");
  await open({ saved: rowan, answers: [noSignal] });
  expect(say).toHaveBeenCalledWith(offWords);
});
