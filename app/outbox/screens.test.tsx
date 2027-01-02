// Runs what a screen uses of the outbox, on a real database and a stand-in server.
import { act, fireEvent, renderHook, screen, waitFor } from "@testing-library/react-native";
import { Directory } from "expo-file-system";
import { AppState, Text } from "react-native";

import { createSend } from "../actions/send";
import { type Database, openDatabase } from "../store/database";
import { newFolder } from "../store/fake-sqlite";
import { steps } from "../store/tables";
import { show } from "../ui/testing";
import { ToastProvider } from "../ui/toast";
import { createFakeServer, type FakeServer, refusal } from "./fake-server";
import { openOutbox, type Outbox } from "./outbox";
import { SendContext, useAction } from "./use-action";
import { OutboxProvider, useWaiting } from "./use-outbox";
import { WaitingLine } from "./waiting-line";

jest.mock("./while-closed", () => ({ wakeWhileWaiting: () => jest.fn() }));
jest.mock("expo-network", () => ({ addNetworkStateListener: () => ({ remove: jest.fn() }) }));
jest.mock("expo-sqlite", () => jest.requireActual<object>("../store/fake-sqlite"));
jest.mock("@expo-google-fonts/national-park/useFonts", () => ({ useFonts: () => [true, null] }));
jest.mock(
  "react-native-safe-area-context",
  () => jest.requireActual<{ default: object }>("react-native-safe-area-context/jest/mock").default,
);
jest.mock("expo-file-system", () => jest.requireActual<object>("../store/fake-files"));
jest.mock("expo-crypto", () => {
  const { randomUUID } = jest.requireActual<{ randomUUID: () => string }>("node:crypto");
  return { randomUUID };
});

const fence = "11111111-1111-4111-8111-111111111111";
const lawn = "22222222-2222-4222-8222-222222222222";
let database: Database;
let server: FakeServer;
let outbox: Outbox;

beforeEach(async () => {
  server = createFakeServer();
  jest.spyOn(globalThis, "fetch").mockImplementation(server.fetch as typeof fetch);
  database = await openDatabase(newFolder(), "ab".repeat(32), steps);
  outbox = await openOutbox({
    store: {
      accountId: "pat",
      folder: new Directory(newFolder()),
      read: database.read,
      write: database.write,
    },
    signIn: { accountId: "pat", token: "pat-token" },
    serverUrl: server.address,
    refresh: () => Promise.resolve(),
    onSignInEnded: jest.fn(),
    onUpdateNeeded: jest.fn(),
  });
});

afterEach(async () => {
  outbox.close();
  await database.close();
  jest.restoreAllMocks();
});

const save = (questId: string, name: string) =>
  act(() => outbox.enqueue("saveQuest", { questId }, { questId, words: { name }, refreshes: [] }));

const onOpenFirst = jest.fn();
const onFix = jest.fn();

function Things({ questId }: { questId: string }) {
  const waiting = useWaiting({ questId });
  return (
    <>
      <Text>{`${String(waiting.length)} waiting`}</Text>
      {waiting.map((one) => (
        <WaitingLine key={one.id} waiting={one} onFix={onFix} onOpenFirst={onOpenFirst} />
      ))}
    </>
  );
}

const open = () =>
  show(
    <ToastProvider>
      <OutboxProvider outbox={outbox}>
        <Things questId={fence} />
      </OutboxProvider>
    </ToastProvider>,
  );

test("a screen shows its own quest's things, and they leave once they went through", async () => {
  server.hasSignal = false;
  await save(fence, "your save");
  await save(lawn, "your other save");
  const listen = jest.spyOn(AppState, "addEventListener");
  await open();
  expect(screen.getByText("1 waiting")).toBeOnTheScreen();
  expect(screen.getByText("Waiting to send.")).toBeOnTheScreen();

  server.hasSignal = true;
  const onChange = listen.mock.calls.find(([event]) => event === "change")?.[1];
  await act(() => onChange?.("active"));
  await waitFor(() => {
    expect(screen.getByText("0 waiting")).toBeOnTheScreen();
  });
  expect(server.ran).toHaveLength(2);
});

test("a refused one gives its reason, holds the next one, and its buttons work", async () => {
  server.says(refusal("not_found", "This quest is gone."));
  await save(fence, "your save");
  await open();
  await waitFor(() => {
    expect(screen.getByText("That didn’t send. This quest is gone.")).toBeOnTheScreen();
  });
  await save(fence, "your second save");
  await fireEvent.press(screen.getByText("Fix the one before this first."));
  expect(onOpenFirst).toHaveBeenCalledWith(1);

  server.says(refusal("not_found", "Still gone."));
  await fireEvent.press(screen.getByText("Try again"));
  await waitFor(() => {
    expect(screen.getByText("That didn’t send. Still gone.")).toBeOnTheScreen();
  });
  await fireEvent.press(screen.getByText("Remove"));
  await waitFor(() => {
    expect(screen.getByText("0 waiting")).toBeOnTheScreen();
  });
  expect(server.ran).toHaveLength(1);
});

test("a button that couldn't do its job says why", async () => {
  server.says(refusal("not_found", "This quest is gone."));
  await save(fence, "your save");
  await open();
  await waitFor(() => {
    expect(screen.getByText("Remove")).toBeOnTheScreen();
  });
  jest.spyOn(outbox, "remove").mockResolvedValue("too late");
  await fireEvent.press(screen.getByText("Remove"));
  expect(await screen.findByText("This already went through.")).toBeOnTheScreen();
});

test("one that waits for the check can be changed or removed, with a signal", async () => {
  server.stops.set("saveQuest", "not_checked_yet");
  await save(fence, "your save");
  await open();
  expect(await screen.findByText("Waiting for sign-off")).toBeOnTheScreen();
  await fireEvent.press(screen.getByText("Change"));
  expect(onFix).toHaveBeenCalledTimes(1);

  await save(fence, "your second save");
  await fireEvent.press(screen.getByRole("button", { name: "Waiting for sign-off" }));
  expect(onOpenFirst).toHaveBeenLastCalledWith(1);

  server.hasSignal = false;
  await fireEvent.press(screen.getByText("Remove"));
  const problem = "Not changed. Try again when you have a signal.";
  expect(await screen.findByText(problem)).toBeOnTheScreen();
  expect(screen.getByText("2 waiting")).toBeOnTheScreen();
});

async function openAction() {
  const send = createSend({
    serverUrl: server.address,
    readSessionToken: () => Promise.resolve("pat-token"),
  });
  const { result } = await renderHook(() => useAction("saveQuest"), {
    wrapper: ({ children }) => <SendContext value={send}>{children}</SendContext>,
  });
  return (...questIds: string[]) =>
    act(() => Promise.all(questIds.map((questId) => result.current.run({ questId }))));
}

test("trying again after no answer is the same request, and it runs once", async () => {
  const run = await openAction();
  server.losesAnswers = true;
  expect(await run(fence)).toMatchObject([{ ok: false, code: "no_signal" }]);
  server.losesAnswers = false;
  for (const code of ["still_running", "not_checked_yet", "check_not_agreed"]) {
    server.says(refusal(code));
    expect(await run(fence)).toMatchObject([{ code }]);
  }
  expect(await run(fence)).toMatchObject([{ ok: true }]);
  expect(server.ran).toHaveLength(1);
  expect(new Set(server.asked.map(({ requestId }) => requestId)).size).toBe(1);
});

test("a success, a refusal or another input starts a new request", async () => {
  const run = await openAction();
  await run(fence);
  server.says(refusal("not_found"));
  await run(fence);
  server.losesAnswers = true;
  await run(fence);
  server.losesAnswers = false;
  await run(lawn);
  expect(new Set(server.asked.map(({ requestId }) => requestId)).size).toBe(4);
});

test("two quick taps are one request", async () => {
  const run = await openAction();
  const [first, second] = await run(fence, fence);
  expect(second).toEqual(first);
  expect(server.asked).toHaveLength(1);
});
