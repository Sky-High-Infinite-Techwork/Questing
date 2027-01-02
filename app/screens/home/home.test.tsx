// Runs Home on a real database, with the test giving the server's answers.
import { createNavigationContainerRef, NavigationContainer } from "@react-navigation/native";
import { createNativeStackNavigator } from "@react-navigation/native-stack";
import { act, fireEvent, screen } from "@testing-library/react-native";
import type { ReactElement } from "react";
import { AccessibilityInfo, Animated, type RefreshControlProps, Text } from "react-native";

import { inputText, saveAnswer } from "../../data/answers";
import { openReads } from "../../data/open-reads";
import { ReadsContext, useRead } from "../../data/use-read";
import { onGoodMoment } from "../../outbox/good-moments";
import type { Account } from "../../session/phone-store";
import { homePlaces } from "../../shell/home-places";
import type { Routes } from "../../shell/routes";
import { type Database, openDatabase } from "../../store/database";
import { newFolder } from "../../store/fake-sqlite";
import { steps } from "../../store/tables";
import { show } from "../../ui/testing";
import { Home } from "./home";
import type { Places } from "./places";

jest.mock("../../outbox/good-moments", () => ({ onGoodMoment: jest.fn(() => jest.fn()) }));
jest.mock("expo-sqlite", () => jest.requireActual<object>("../../store/fake-sqlite"));
jest.mock("expo-crypto", () => jest.requireActual<object>("../../store/fake-crypto"));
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
const noSignal = "noSignal";
const broken = { ok: false, code: "server_error", message: "Something went wrong." } as const;
const loaded = (change: Partial<Account> = {}) =>
  ({ ok: true, data: { ...rowan, ...change } }) as const;
type Answer = ReturnType<typeof loaded> | typeof broken | typeof noSignal;

const offWords = "No signal. We’ll try again when you’re back online.";
const savedWords = "Saved on this phone. We’ll update this when you’re back online.";
const problemWords = "We couldn’t load your next step.";
const failedWords = "Couldn’t update. Pull down to try again.";
const later = (ms: number) => act(() => jest.advanceTimersByTimeAsync(ms));
const Stack = createNativeStackNavigator<Routes>();
let database: Database;

beforeEach(async () => {
  jest.useFakeTimers({ now: new Date(2027, 0, 14, 9, 30) });
  database = await openDatabase(newFolder(), "ab".repeat(32), steps);
});

afterEach(async () => {
  await database.close();
  jest.restoreAllMocks();
  jest.useRealTimers();
});

interface Opening {
  /** Each load takes the next answer, and the last one repeats. "never" keeps loading. */
  answers: [...Answer[], Answer | "never"];
  /** What the phone saved from this answer last time. */
  saved?: Account | null;
  /** What came with the sign-in. */
  kept?: Account | null;
  reduceMotion?: boolean;
  places?: Places;
}

async function open({
  answers,
  saved = null,
  kept = null,
  reduceMotion = true,
  places = homePlaces,
}: Opening) {
  jest.spyOn(AccessibilityInfo, "isReduceMotionEnabled").mockResolvedValue(reduceMotion);
  const write: Database["write"] = (...rows) => database.write(...rows);
  const store = { accountId: rowan.accountId, read: database.read, write };
  if (saved) {
    const question = { name: "loadMyAccount", input: inputText("loadMyAccount", {}) } as const;
    await saveAnswer(store, question, { data: saved, savedAt: new Date(), openedAt: Date.now() });
  }
  const left = [...answers];
  const load = jest.fn(async (): Promise<Response> => {
    // No real answer is instant. Two asks at the same moment share one.
    await new Promise((resolve) => setTimeout(resolve, 2));
    const answer = left.length > 1 ? left.shift() : left[0];
    if (answer === undefined || answer === "never") return new Promise(() => {});
    if (answer === "noSignal") throw new TypeError("Network request failed");
    return Response.json(answer);
  });
  jest.spyOn(globalThis, "fetch").mockImplementation(load);
  const reads = openReads({
    store,
    signIn: { accountId: rowan.accountId, token: "rowan-token" },
    serverUrl: "https://questing.test",
    onSignInEnded: jest.fn(),
    onUpdateNeeded: jest.fn(),
  });
  const onLoaded = jest.fn();
  const navigation = createNavigationContainerRef<Routes>();
  await show(
    <ReadsContext value={reads}>
      <NavigationContainer ref={navigation}>
        <Stack.Navigator initialRouteName="Tabs">
          <Stack.Screen name="Tabs">
            {() => <Home kept={kept} onLoaded={onLoaded} endSpace={100} places={places} />}
          </Stack.Screen>
          <Stack.Screen name="PostQuest">{() => <Text>Post page</Text>}</Stack.Screen>
          <Stack.Screen name="VerifyId">{() => <Text>ID page</Text>}</Stack.Screen>
          <Stack.Screen name="Account">{() => <Text>Account page</Text>}</Stack.Screen>
        </Stack.Navigator>
      </NavigationContainer>
    </ReadsContext>,
  );
  await later(10);
  return {
    load,
    onLoaded,
    /** Where a tap leads. */
    leadsTo: async (name: string | RegExp) => {
      await tap(name);
      const route = navigation.getCurrentRoute();
      return { name: route?.name, params: route?.params };
    },
    hide: () =>
      act(() => {
        navigation.navigate("Account");
      }),
    show: () =>
      act(() => {
        navigation.goBack();
      }),
    signOut: reads.close,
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
  const { leadsTo } = await open({ answers: [loaded()] });
  expect(screen.getByText("Jobs near Afton are on the map.")).toBeVisible();
  expect(await leadsTo(/Find your first job\./)).toEqual({
    name: "Tabs",
    params: { screen: "Map" },
  });
  expect(await leadsTo(/^Post a quest/)).toMatchObject({ name: "PostQuest" });
});

test("someone who skipped the ID check can do it from Home, and can still look around", async () => {
  const { leadsTo } = await open({ answers: [loaded({ isIdVerified: false })] });
  expect(screen.getByText("Find your first job.")).toBeVisible();
  expect(screen.queryByText("ID verified")).toBeNull();
  expect(await leadsTo("Verify your ID")).toMatchObject({ name: "VerifyId" });
});

test("someone who only posts is set, and can still do either", async () => {
  const { leadsTo } = await open({
    answers: [loaded({ findsWork: false, postsQuests: true })],
  });
  expect(screen.getByText("You’re set for now.")).toBeVisible();
  expect(await leadsTo("Find work")).toEqual({ name: "Tabs", params: { screen: "Map" } });
  expect(await leadsTo("post a quest")).toMatchObject({ name: "PostQuest" });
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
  expect(screen.queryByText(failedWords)).toBeNull();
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
  expect(screen.getByText(failedWords)).toBeVisible();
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
  const { leadsTo } = await open({
    saved: rowan,
    answers: [noSignal, broken, loaded({ town: "Alpine" })],
  });
  expect(screen.getByText(offWords)).toBeVisible();
  await pull();
  await later(10);
  expect(screen.queryByText(offWords)).toBeNull();
  expect(screen.getByText(failedWords)).toBeVisible();
  expect(screen.queryByRole("progressbar")).toBeNull();
  expect(await leadsTo(/Find your first job\./)).toEqual({
    name: "Tabs",
    params: { screen: "Map" },
  });
  await pull();
  await later(10);
  expect(screen.queryByText(failedWords)).toBeNull();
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

test("coming back to the app, or getting a signal, asks again", async () => {
  const { load } = await open({ answers: [loaded()] });
  await act(() => {
    jest.mocked(onGoodMoment).mock.lastCall?.[0]();
  });
  await later(10);
  expect(load).toHaveBeenCalledTimes(2);
});

test("a pull while an answer is on its way does not ask twice", async () => {
  const { load } = await open({ saved: rowan, answers: ["never"] });
  await pull();
  await later(10);
  expect(load).toHaveBeenCalledTimes(1);
});

test("an answer that comes after signing out is dropped", async () => {
  let answer: (value: Response) => void = () => {};
  const { load, onLoaded, signOut, hide, show } = await open({ answers: [loaded()] });
  onLoaded.mockClear();
  load.mockReturnValueOnce(
    new Promise((resolve) => {
      answer = resolve;
    }),
  );
  await hide();
  await show();
  await later(10);
  expect(load).toHaveBeenCalledTimes(2);
  signOut();
  answer(Response.json(loaded({ firstName: "Someone else" })));
  await later(10);
  expect(onLoaded).not.toHaveBeenCalled();
  expect(screen.queryByText(/Someone else/)).toBeNull();
});

test("right after signing in Home greets the person, before its own first answer", async () => {
  await open({ kept: rowan, answers: ["never"] });
  expect(screen.getByRole("header", { name: "Good morning, Rowan" })).toBeVisible();
  expect(screen.getByText("Find your first job.")).toBeVisible();
  expect(screen.queryByText("Updating.")).toBeNull();
});

test.each([
  [noSignal, offWords],
  [broken, failedWords],
] as const)("with only what came with the sign-in it never says saved", async (answer, words) => {
  await open({ kept: rowan, answers: [answer] });
  expect(screen.getByText(words)).toBeVisible();
  expect(screen.getByText("Find your first job.")).toBeVisible();
  expect(screen.queryByText(savedWords)).toBeNull();
  expect(screen.queryByText(problemWords)).toBeNull();
});

test("an answer the phone couldn't save is never called saved", async () => {
  const { load } = await open({ answers: [loaded(), loaded({ town: "Alpine" }), noSignal] });
  jest.spyOn(database, "write").mockRejectedValue(new Error("The phone is full."));
  await pull();
  await later(10);
  await pull();
  await later(10);
  expect(load).toHaveBeenCalledTimes(3);
  expect(screen.getByText("Jobs near Alpine are on the map.")).toBeVisible();
  expect(screen.getByText(offWords)).toBeVisible();
  expect(screen.queryByText(savedWords)).toBeNull();
});

test.each([
  ["paused", "Your account is paused"],
  ["closed", "Your account is closed"],
] as const)("a %s account says so above the next step, and opens why", async (standing, words) => {
  const { leadsTo } = await open({ answers: [loaded({ standing })] });
  const all = screen.getAllByText(/^(Your account is .*|Find your first job\.)$/);
  expect(all.map(({ props }) => props.children as string)).toEqual([words, "Find your first job."]);
  expect(await leadsTo(new RegExp(`^${words}`))).toMatchObject({ name: "Account" });
});

/** A place some section filled, with its own read. */
const placeOf = (name: "loadMyStanding" | "listMyPosts", words: string) => {
  function Show() {
    useRead(name, {});
    return <Text>{words}</Text>;
  }
  return { Show, reads: [name] };
};

test("places show in order, and a pull loads them all again though one fails", async () => {
  const places = {
    ...homePlaces,
    below: {
      ...homePlaces.below,
      currentJob: placeOf("loadMyStanding", "The job"),
      nearYou: placeOf("listMyPosts", "The map"),
    },
  };
  const { load } = await open({ answers: [broken], places });
  const order = screen.getAllByText(/^(The job|Post a quest|The map)$/);
  expect(order.map(({ props }) => props.children as string)).toEqual([
    "The job",
    "Post a quest",
    "The map",
  ]);
  load.mockClear();
  await pull();
  await later(10);
  const asked = (load.mock.calls as unknown as [string][]).map(([url]) => url.split("/").pop());
  expect(asked.sort()).toEqual(["listMyPosts", "loadMyAccount", "loadMyStanding"]);
});

test("a screen reader on iPhone hears how an update went", async () => {
  const say = jest.spyOn(AccessibilityInfo, "announceForAccessibility");
  await open({ saved: rowan, answers: [noSignal] });
  expect(say).toHaveBeenCalledWith(offWords);
});
