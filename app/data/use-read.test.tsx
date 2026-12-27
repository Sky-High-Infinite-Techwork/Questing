// Runs what a screen uses to show a read, on a real database and a stand-in server.
import { NavigationContainer, useNavigation } from "@react-navigation/native";
import { createNativeStackNavigator } from "@react-navigation/native-stack";
import { act, fireEvent, screen } from "@testing-library/react-native";
import { useState } from "react";
import { Button, Text } from "react-native";

import { createFakeServer, type FakeServer, refusal } from "../outbox/fake-server";
import { onGoodMoment } from "../outbox/good-moments";
import { type Database, openDatabase } from "../store/database";
import { newFolder } from "../store/fake-sqlite";
import { steps } from "../store/tables";
import { show } from "../ui/testing";
import { openReads, type Reads } from "./open-reads";
import { ReadsContext, useRead, useReads } from "./use-read";

jest.mock("../outbox/good-moments", () => ({ onGoodMoment: jest.fn(() => jest.fn()) }));
jest.mock("expo-sqlite", () => jest.requireActual<object>("../store/fake-sqlite"));
jest.mock("@expo-google-fonts/national-park/useFonts", () => ({ useFonts: () => [true, null] }));
jest.mock(
  "react-native-safe-area-context",
  () => jest.requireActual<{ default: object }>("react-native-safe-area-context/jest/mock").default,
);

const account = {
  accountId: "11111111-1111-4111-8111-111111111111",
  firstName: "Pat",
  town: "Boise",
  findsWork: true,
  postsQuests: false,
  isIdVerified: true,
};
const Stack = createNativeStackNavigator();
let databases: Database[];
let server: FakeServer;

const readsOf = async (accountId: string): Promise<Reads> => {
  const database = await openDatabase(newFolder(), "ab".repeat(32), steps);
  databases.push(database);
  return openReads({
    store: { accountId, read: database.read, write: database.write },
    signIn: { accountId, token: `${accountId}-token` },
    serverUrl: server.address,
    onSignInEnded: jest.fn(),
    onUpdateNeeded: jest.fn(),
  });
};

beforeEach(() => {
  databases = [];
  server = createFakeServer();
  jest.spyOn(globalThis, "fetch").mockImplementation(server.fetch as typeof fetch);
});

afterEach(async () => {
  jest.useRealTimers();
  await Promise.all(databases.map((database) => database.close()));
  jest.restoreAllMocks();
});

const says = (town: string) => {
  server.says({ ok: true, data: { ...account, town } });
};

function Home() {
  const read = useRead("loadMyAccount", {});
  const { refresh } = useReads();
  const { navigate } = useNavigation<{ navigate: (screen: string) => void }>();
  return (
    <>
      <Text>{read.status === "ready" ? `In ${String(read.data.town)}` : read.status}</Text>
      <Text>{`Update ${String(read.status === "ready" && read.update)}`}</Text>
      <Text>{read.isPulled ? "Pulled" : "Quiet"}</Text>
      <Button title="Pull" onPress={read.onPull} />
      <Button title="Refresh" onPress={() => void refresh(["loadMyAccount"])} />
      <Button
        title="Leave"
        onPress={() => {
          navigate("Other");
        }}
      />
    </>
  );
}

function Other() {
  const { goBack } = useNavigation();
  return <Button title="Back" onPress={goBack} />;
}

const screens = (
  <NavigationContainer>
    <Stack.Navigator>
      <Stack.Screen name="Home" component={Home} />
      <Stack.Screen name="Other" component={Other} />
    </Stack.Navigator>
  </NavigationContainer>
);

const open = (reads: Reads) => show(<ReadsContext value={reads}>{screens}</ReadsContext>);
const sees = (text: string) => screen.findByText(text);

test("it loads when the screen comes into sight, and again on the way back", async () => {
  says("Boise");
  await open(await readsOf("pat"));
  await sees("In Boise");
  await fireEvent.press(screen.getByText("Leave"));
  expect(server.asked).toHaveLength(1);
  says("Nampa");
  await fireEvent.press(screen.getByText("Back"));
  await sees("In Nampa");
});

test("it loads again at each good moment, only while in sight", async () => {
  const stop = jest.fn();
  let tryNow: () => void = jest.fn();
  jest.mocked(onGoodMoment).mockImplementation((given) => {
    tryNow = given;
    return stop;
  });
  says("Boise");
  await open(await readsOf("pat"));
  await sees("In Boise");
  says("Nampa");
  await act(() => {
    tryNow();
  });
  await sees("In Nampa");
  expect(stop).not.toHaveBeenCalled();
  await fireEvent.press(screen.getByText("Leave"));
  expect(stop).toHaveBeenCalledTimes(1);
});

test("a screen can load it again after changing it", async () => {
  says("Boise");
  await open(await readsOf("pat"));
  await sees("In Boise");
  says("Nampa");
  await fireEvent.press(screen.getByText("Refresh"));
  await sees("In Nampa");
});

test("a pull shows until its answer, and other tries are quiet", async () => {
  says("Boise");
  await open(await readsOf("pat"));
  await sees("In Boise");
  expect(screen.getByText("Quiet")).toBeOnTheScreen();
  server.holds = true;
  server.says(refusal("server_error"));
  await fireEvent.press(screen.getByText("Pull"));
  await sees("Pulled");
  expect(screen.getByText("Update updating")).toBeOnTheScreen();
  await act(() => {
    server.letGo();
  });
  await sees("Quiet");
  expect(screen.getByText("In Boise")).toBeOnTheScreen();
  expect(screen.getByText("Update failed")).toBeOnTheScreen();
  server.holds = true;
  await fireEvent.press(screen.getByText("Leave"));
  await fireEvent.press(screen.getByText("Back"));
  await sees("Update updating");
  expect(screen.getByText("Quiet")).toBeOnTheScreen();
  await act(() => {
    server.letGo();
  });
});

test("with no signal it tries again by itself, until there is an answer", async () => {
  jest.useFakeTimers({ doNotFake: ["nextTick", "setImmediate", "queueMicrotask"] });
  server.hasSignal = false;
  await open(await readsOf("pat"));
  await sees("failed");
  await fireEvent.press(screen.getByText("Leave"));
  await act(() => jest.advanceTimersByTimeAsync(90_000));
  expect(fetch).toHaveBeenCalledTimes(2); // One try, and the second one at once.
  await fireEvent.press(screen.getByText("Back"));
  await sees("failed");
  server.hasSignal = true;
  says("Boise");
  await act(() => jest.advanceTimersByTimeAsync(30_000));
  await sees("In Boise");
  await act(() => jest.advanceTimersByTimeAsync(90_000));
  expect(server.asked).toHaveLength(1);
});

test("the moment someone else signs in, the first person's answer is off the screen", async () => {
  const pats = await readsOf("pat");
  const sams = await readsOf("sam");
  function App() {
    const [reads, setReads] = useState(pats);
    const change = () => {
      pats.close();
      setReads(sams);
    };
    return (
      <>
        <Button title="Change" onPress={change} />
        <ReadsContext value={reads}>{screens}</ReadsContext>
      </>
    );
  }
  says("Boise");
  await show(<App />);
  await sees("In Boise");
  server.hasSignal = false;
  await fireEvent.press(screen.getByText("Change"));
  expect(screen.queryByText("In Boise")).toBeNull();
  await sees("failed");
});

test("without its context it says so", async () => {
  jest.spyOn(console, "error").mockImplementation();
  await expect(show(screens)).rejects.toThrow("useReads needs a ReadsContext above it.");
});
