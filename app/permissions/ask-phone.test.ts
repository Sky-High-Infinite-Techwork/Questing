import { requestForegroundPermissionsAsync } from "expo-location";
import { requestPermissionsAsync, setNotificationChannelAsync } from "expo-notifications";
import { Platform } from "react-native";

import { askForLocation, askForNotifications } from "./ask-phone";

jest.mock("expo-location", () => ({ requestForegroundPermissionsAsync: jest.fn() }));
jest.mock("expo-notifications", () => ({
  AndroidImportance: { DEFAULT: 5 },
  requestPermissionsAsync: jest.fn(),
  setNotificationChannelAsync: jest.fn(),
}));

const questions = [
  {
    ask: askForLocation,
    phone: jest.mocked<() => Promise<unknown>>(requestForegroundPermissionsAsync),
  },
  { ask: askForNotifications, phone: jest.mocked<() => Promise<unknown>>(requestPermissionsAsync) },
];
const setChannel = jest.mocked(setNotificationChannelAsync);

beforeEach(() => {
  jest.resetAllMocks();
});

afterEach(() => {
  jest.restoreAllMocks();
});

test("gives back what the person answered", async () => {
  for (const { ask, phone } of questions) {
    phone.mockResolvedValue({ granted: true });
    expect(await ask()).toBe(true);
    phone.mockResolvedValue({ granted: false });
    expect(await ask()).toBe(false);
  }
});

test("a phone that cannot ask counts as not allowed", async () => {
  for (const { ask, phone } of questions) {
    phone.mockRejectedValue(new Error("Unavailable"));
    expect(await ask()).toBe(false);
  }
});

test("Android gets its channel before the question, or it would never show one", async () => {
  jest.replaceProperty(Platform, "OS", "android");
  const order: string[] = [];
  setChannel.mockImplementation(() => {
    order.push("channel");
    return Promise.resolve(null);
  });
  jest.mocked<() => Promise<unknown>>(requestPermissionsAsync).mockImplementation(() => {
    order.push("question");
    return Promise.resolve({ granted: true });
  });
  expect(await askForNotifications()).toBe(true);
  expect(order).toEqual(["channel", "question"]);
});

test("an iPhone needs no channel", async () => {
  jest.replaceProperty(Platform, "OS", "ios");
  jest.mocked<() => Promise<unknown>>(requestPermissionsAsync).mockResolvedValue({ granted: true });
  await askForNotifications();
  expect(setChannel).not.toHaveBeenCalled();
});
