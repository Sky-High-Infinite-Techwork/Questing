// Runs the hook in a screen, on a real database and a stand-in server.
import { NavigationContainer } from "@react-navigation/native";
import { createNativeStackNavigator } from "@react-navigation/native-stack";
import { screen, waitFor } from "@testing-library/react-native";
import { Text } from "react-native";

import { openReads } from "../data/open-reads";
import { ReadsContext } from "../data/use-read";
import { createFakeServer, type FakeServer, refusal } from "../outbox/fake-server";
import { type Database, openDatabase } from "../store/database";
import { newFolder } from "../store/fake-sqlite";
import { steps } from "../store/tables";
import { show } from "../ui/testing";
import { useFeature } from "./use-feature";

jest.mock("../outbox/good-moments", () => ({ onGoodMoment: jest.fn(() => jest.fn()) }));
jest.mock("expo-sqlite", () => jest.requireActual<object>("../store/fake-sqlite"));
jest.mock("@expo-google-fonts/national-park/useFonts", () => ({ useFonts: () => [true, null] }));
jest.mock(
  "react-native-safe-area-context",
  () => jest.requireActual<{ default: object }>("react-native-safe-area-context/jest/mock").default,
);

const Stack = createNativeStackNavigator();
let folder: string;
let server: FakeServer;
let open: Database[];

beforeEach(() => {
  folder = newFolder();
  server = createFakeServer();
  open = [];
  jest.spyOn(globalThis, "fetch").mockImplementation(server.fetch as typeof fetch);
});

afterEach(async () => {
  await Promise.all(open.map((database) => database.close()));
  jest.restoreAllMocks();
});

const says = (flags: Record<string, boolean>) => {
  server.says({ ok: true, data: { flags } });
};

function Post() {
  return <Text>{useFeature("video") ? "Video on" : "Video off"}</Text>;
}

/** Opens the app like after a restart, with what the phone saved before. Gives how to close it. */
async function openApp(): Promise<() => Promise<void>> {
  const database = await openDatabase(folder, "ab".repeat(32), steps);
  open.push(database);
  const reads = openReads({
    store: { accountId: "pat", read: database.read, write: database.write },
    signIn: { accountId: "pat", token: "pat-token" },
    serverUrl: server.address,
    onSignInEnded: jest.fn(),
    onUpdateNeeded: jest.fn(),
  });
  const { unmount } = await show(
    <ReadsContext value={reads}>
      <NavigationContainer>
        <Stack.Navigator>
          <Stack.Screen name="Post" component={Post} />
        </Stack.Navigator>
      </NavigationContainer>
    </ReadsContext>,
  );
  return async () => {
    reads.close();
    await unmount();
  };
}

/** Opens the app once with video on, and closes it, so that answer is on the phone. */
async function openOnceWithVideo() {
  says({ video: true });
  const close = await openApp();
  await screen.findByText("Video on");
  await close();
}

/** With no signal, each time counts twice, because the app tries once more. */
const isAsked = (times: number) =>
  waitFor(() => {
    expect(fetch).toHaveBeenCalledTimes(times);
  });

test("it is off until the server says it is on", async () => {
  server.holds = true;
  says({ video: true });
  await openApp();
  await isAsked(1);
  expect(screen.getByText("Video off")).toBeOnTheScreen();
  server.letGo();
  await screen.findByText("Video on");
});

test("a name the server leaves out is off, and one this app doesn't know changes nothing", async () => {
  says({ fromANewerServer: true });
  await openApp();
  await isAsked(1);
  await expect(screen.findByText("Video on", {}, { timeout: 200 })).rejects.toThrow();
});

test("with nothing saved, no signal or a failing server leaves it off", async () => {
  server.hasSignal = false;
  const close = await openApp();
  await isAsked(2);
  await expect(screen.findByText("Video on", {}, { timeout: 200 })).rejects.toThrow();
  await close();
  server.hasSignal = true;
  server.says(refusal("server_error"));
  await openApp();
  await isAsked(3);
  await expect(screen.findByText("Video on", {}, { timeout: 200 })).rejects.toThrow();
});

test("with no signal, the answer saved before the app closed still counts", async () => {
  await openOnceWithVideo();
  server.hasSignal = false;
  await openApp();
  await screen.findByText("Video on");
  await isAsked(3);
  expect(screen.getByText("Video on")).toBeOnTheScreen();
});

test("switched off on the server, it goes off here and stays off with no signal", async () => {
  await openOnceWithVideo();
  says({ video: false });
  const close = await openApp();
  await isAsked(2);
  await screen.findByText("Video off");
  await close();
  server.hasSignal = false;
  await openApp();
  await isAsked(4);
  await expect(screen.findByText("Video on", {}, { timeout: 200 })).rejects.toThrow();
});

test("a server that no longer knows the question turns it off", async () => {
  await openOnceWithVideo();
  server.says(refusal("not_found"));
  await openApp();
  await isAsked(2);
  await screen.findByText("Video off");
});
