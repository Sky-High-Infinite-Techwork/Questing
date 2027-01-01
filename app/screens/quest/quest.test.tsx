// Runs Quest details on a real database and a stand-in server.
import { NavigationContainer } from "@react-navigation/native";
import { createNativeStackNavigator } from "@react-navigation/native-stack";
import { act, fireEvent, screen, waitFor } from "@testing-library/react-native";
import type { RefreshControlProps } from "react-native";

import { openReads, type Reads } from "../../data/open-reads";
import { ReadsContext } from "../../data/use-read";
import { readQuietly } from "../../location/read-quietly";
import { createFakeServer, type FakeServer, refusal } from "../../outbox/fake-server";
import { type Database, openDatabase } from "../../store/database";
import { newFolder } from "../../store/fake-sqlite";
import { steps } from "../../store/tables";
import { show } from "../../ui/testing";
import type { Quest as QuestData } from "./places";
import { Quest } from "./quest";
import { testQuest } from "./testing";

jest.mock("../../outbox/good-moments", () => ({ onGoodMoment: jest.fn(() => jest.fn()) }));
jest.mock("../../location/read-quietly", () => ({ readQuietly: jest.fn() }));
jest.mock("expo-sqlite", () => jest.requireActual<object>("../../store/fake-sqlite"));
jest.mock("@expo-google-fonts/national-park/useFonts", () => ({ useFonts: () => [true, null] }));
jest.mock(
  "react-native-safe-area-context",
  () => jest.requireActual<{ default: object }>("react-native-safe-area-context/jest/mock").default,
);

const { questId } = testQuest();
const Stack = createNativeStackNavigator();
let databases: Database[];
let server: FakeServer;
let reads: Reads;
const ownId = "44444444-4444-4444-8444-444444444444";
const onOwn = jest.fn();
const onBack = jest.fn();
const onFindWork = jest.fn();

const says = (changes: Partial<QuestData> = {}) => {
  server.says({ ok: true, data: testQuest(changes) });
};

beforeEach(async () => {
  jest.clearAllMocks();
  jest.mocked(readQuietly).mockResolvedValue(null);
  server = createFakeServer();
  jest.spyOn(globalThis, "fetch").mockImplementation(server.fetch as typeof fetch);
  const database = await openDatabase(newFolder(), "ab".repeat(32), steps);
  databases = [database];
  reads = openReads({
    store: { accountId: "pat", read: database.read, write: database.write },
    signIn: { accountId: "pat", token: "pat-token" },
    serverUrl: server.address,
    onSignInEnded: jest.fn(),
    onUpdateNeeded: jest.fn(),
  });
});

afterEach(async () => {
  await Promise.all(databases.map((database) => database.close()));
  jest.restoreAllMocks();
});

const open = (isPaused = false) =>
  show(
    <ReadsContext value={reads}>
      <NavigationContainer>
        <Stack.Navigator screenOptions={{ headerShown: false }}>
          <Stack.Screen name="Quest">
            {() => (
              <Quest
                questId={questId}
                ownId={ownId}
                onOwn={onOwn}
                onBack={onBack}
                onFindWork={onFindWork}
                isPaused={isPaused}
              />
            )}
          </Stack.Screen>
        </Stack.Navigator>
      </NavigationContainer>
    </ReadsContext>,
  );
const sees = (words: string | RegExp) => screen.findByText(words);
const pull = () => {
  const { refreshControl } = screen.getByTestId("job screen").props as {
    refreshControl: { props: RefreshControlProps };
  };
  return act(async () => {
    await refreshControl.props.onRefresh?.();
  });
};

test("it asks for the quest it was given, and shows the job, its pay and who posted it", async () => {
  says();
  await open();
  await sees("Rebuild a garden fence");
  expect(server.asked).toMatchObject([{ name: "loadQuest", input: { questId } }]);
  for (const words of ["Paid job", "Apply", "$180", "per job", "3 hrs", "Before + after photos"])
    expect(screen.getByText(words)).toBeOnTheScreen();
  expect(screen.getByLabelText("Posted by Dana, ID verified")).toBeOnTheScreen();
  expect(screen.getByText(/^Apply and Dana picks who gets the job/)).toBeOnTheScreen();
  await fireEvent.press(screen.getByRole("button", { name: "Back" }));
  expect(onBack).toHaveBeenCalledTimes(1);
});

test("video proof stays hidden until video is switched on", async () => {
  says({ proof: { photos: false, video: true, note: false } });
  await open();
  await sees("Rebuild a garden fence");
  expect(screen.queryByText("Video walkthrough")).toBeNull();
});

test("the distance shows only when the phone may say where it is", async () => {
  says();
  await open();
  await sees("Where");
  await screen.unmount();
  jest.mocked(readQuietly).mockResolvedValue({ latitude: 43.7549, longitude: -116.2 });
  says();
  await open();
  await sees("10 mi away");
  expect(screen.queryByText("Where")).toBeNull();
});

test("a job next door is 1 mile away, because its spot is only rough", async () => {
  jest.mocked(readQuietly).mockResolvedValue({ latitude: 43.61, longitude: -116.2 });
  says();
  await open();
  await sees("1 mi away");
});

test("out of sight, it doesn't look up where the phone is", async () => {
  says();
  await open(true);
  await sees("Rebuild a garden fence");
  expect(readQuietly).not.toHaveBeenCalled();
});

test("a quest that is gone says so, and leads back to finding work", async () => {
  server.says(refusal("not_found"));
  await open();
  await sees("This quest is no longer up.");
  await fireEvent.press(screen.getByRole("button", { name: "Find work" }));
  expect(onFindWork).toHaveBeenCalledTimes(1);
});

test("it shows bones while it loads, and a problem when that fails", async () => {
  server.holds = true;
  server.says(refusal("server_error"));
  await open();
  expect(await screen.findByLabelText("Loading this quest")).toBeOnTheScreen();
  await act(async () => {
    server.letGo();
    await Promise.resolve();
  });
  await sees(/couldn’t load this quest/i);
});

test("with no signal and nothing saved, it asks for a signal", async () => {
  server.hasSignal = false;
  await open();
  await sees("No signal. Connect to do this.");
});

test("with no signal, it shows the quest this phone saved, and says so", async () => {
  says();
  await open();
  await sees("Rebuild a garden fence");
  await screen.unmount();
  server.hasSignal = false;
  await open();
  await sees("Saved on this phone.");
  expect(screen.getByText("Rebuild a garden fence")).toBeOnTheScreen();
});

test("a pull says it is updating, then shows what changed", async () => {
  says();
  await open();
  await sees("Rebuild a garden fence");
  expect(screen.queryByText("Updating.")).toBeNull();
  server.holds = true;
  says({ title: "Rebuild two fences" });
  await pull();
  await sees("Updating.");
  await act(async () => {
    server.letGo();
    await Promise.resolve();
  });
  await sees("Rebuild two fences");
  await waitFor(() => {
    expect(screen.queryByText("Updating.")).toBeNull();
  });
});

test("the poster's own quest opens as their post, and none of its details show here", async () => {
  says({ posterId: ownId });
  await open();
  await waitFor(() => {
    expect(onOwn).toHaveBeenCalledTimes(1);
  });
  expect(screen.queryByText("Dana")).toBeNull();
  expect(screen.queryByText(testQuest().title)).toBeNull();
});
