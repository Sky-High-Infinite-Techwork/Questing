import { BackgroundTaskResult, registerTaskAsync, unregisterTaskAsync } from "expo-background-task";
import { defineTask } from "expo-task-manager";

import type { Outbox } from "./outbox";
import type { Waiting } from "./states";
import { setUpWakeUps, wakeWhileWaiting } from "./while-closed";

const mockRegistered = new Set<string>();
jest.mock("expo-background-task", () => ({
  BackgroundTaskResult: { Success: 1, Failed: 2 },
  registerTaskAsync: jest.fn((name: string) => Promise.resolve(mockRegistered.add(name))),
  unregisterTaskAsync: jest.fn((name: string) => Promise.resolve(mockRegistered.delete(name))),
}));
jest.mock("expo-task-manager", () => ({
  defineTask: jest.fn(),
  isTaskRegisteredAsync: (name: string) => Promise.resolve(mockRegistered.has(name)),
}));

beforeEach(() => {
  mockRegistered.clear();
  jest.clearAllMocks();
});

/** An outbox with one thing in it. Trying sends it, when there is a signal. */
function createOutbox({ hasSignal = true } = {}) {
  let states: Waiting["state"][] = [{ at: "waiting" }];
  let onChange = () => {};
  const set = (state?: Waiting["state"]) => {
    states = state ? [state] : [];
    onChange();
  };
  const outbox: Outbox = {
    list: () => states.map((state) => ({ state }) as Waiting),
    hasNoSignal: () => !hasSignal,
    subscribe: (listener: () => void) => {
      onChange = listener;
      return () => (onChange = () => {});
    },
    tryNow: () => {
      if (hasSignal) set();
    },
    enqueue: jest.fn(),
    change: jest.fn(),
    remove: jest.fn(),
    retry: jest.fn(),
    saidYes: jest.fn(),
    close: jest.fn(),
  };
  return { outbox, set };
}

const settle = () => new Promise<void>((resolve) => setImmediate(resolve));

/** What the phone does when it wakes the app. */
function wake(findOutbox: () => Promise<Outbox | null>) {
  setUpWakeUps(findOutbox);
  const run = jest.mocked(defineTask).mock.calls[0]?.[1] as unknown as () => Promise<unknown>;
  return run();
}

test("the phone is asked to wake the app only while something can still be sent", async () => {
  const { outbox, set } = createOutbox();
  wakeWhileWaiting(outbox);
  set({ at: "waiting" });
  await settle();
  expect(registerTaskAsync).toHaveBeenCalledTimes(1);
  set({ at: "refused", reason: "This quest is full." });
  await settle();
  expect(mockRegistered.size).toBe(0);
});

test("a wake-up sends what waits, and then there are no more", async () => {
  const { outbox } = createOutbox();
  wakeWhileWaiting(outbox);
  await settle();
  expect(mockRegistered.size).toBe(1);
  expect(await wake(() => Promise.resolve(outbox))).toBe(BackgroundTaskResult.Success);
  expect(outbox.list()).toHaveLength(0);
  expect(mockRegistered.size).toBe(0);
});

test("with no signal the next wake-up stays", async () => {
  const { outbox } = createOutbox({ hasSignal: false });
  await wake(() => Promise.resolve(outbox));
  expect(outbox.list()).toHaveLength(1);
  expect(mockRegistered.size).toBe(1);
});

test("with nobody signed in, the wake-ups end", async () => {
  mockRegistered.add("send-what-waits");
  await wake(() => Promise.resolve(null));
  expect(unregisterTaskAsync).toHaveBeenCalled();
  expect(mockRegistered.size).toBe(0);
});

test("a wake-up that fails says so, and the next one stays", async () => {
  mockRegistered.add("send-what-waits");
  const result = await wake(() => Promise.reject(new Error("The store didn't open.")));
  expect(result).toBe(BackgroundTaskResult.Failed);
  expect(mockRegistered.size).toBe(1);
});

test("a phone that doesn't allow it changes nothing else", async () => {
  jest.mocked(registerTaskAsync).mockRejectedValueOnce(new Error("Not allowed"));
  const { outbox } = createOutbox();
  wakeWhileWaiting(outbox);
  await settle();
  expect(outbox.list()).toHaveLength(1);
});
