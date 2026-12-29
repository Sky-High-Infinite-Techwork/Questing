// Reads the location with a stand-in for the phone's own location service.
import { startQuest } from "@questing/shared/actions/hiring";
import * as location from "expo-location";
import { Platform } from "react-native";

import { readOnce } from "./read-once";

jest.mock("expo-location");
jest.mock("expo-notifications", () => ({})); // It comes along with `askForLocation`.

const phone = jest.mocked(location);
const now = new Date("2027-01-04T19:00:00.000Z");
const at = { latitude: 42.725, longitude: -110.932 };

const off = { status: "off", say: "Turn on location to check in here." };
const rough = {
  status: "rough",
  say: "Questing needs your exact spot to check you in. Turn on Precise Location.",
};
const unclear = {
  status: "unclear",
  say: "We couldn’t get a good fix on where you are. Step outside and try again.",
};

type Allowed = Partial<location.LocationPermissionResponse>;

function allow(answer: Allowed) {
  const full = {
    granted: true,
    status: location.PermissionStatus.GRANTED,
    canAskAgain: true,
    expires: "never" as const,
    ...answer,
  };
  phone.requestForegroundPermissionsAsync.mockResolvedValue(full);
  phone.getForegroundPermissionsAsync.mockResolvedValue(full);
}

function found(accuracy: number | null, secondsAgo = 0): location.LocationObject {
  const rest = { altitude: null, altitudeAccuracy: null, heading: null, speed: null };
  return { coords: { ...at, accuracy, ...rest }, timestamp: now.getTime() - secondsAgo * 1000 };
}

const iphone = (accuracy: "full" | "reduced"): Allowed => ({
  ios: { scope: "whenInUse", accuracy },
});
const android = (accuracy: "fine" | "coarse"): Allowed => ({ android: { accuracy } });

beforeEach(() => {
  jest.resetAllMocks();
  jest.useFakeTimers({ now });
  jest.replaceProperty(Platform, "OS", "ios");
  allow(iphone("full"));
  phone.hasServicesEnabledAsync.mockResolvedValue(true);
  phone.getCurrentPositionAsync.mockResolvedValue(found(8));
});

afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
});

test("gives one reading that the server takes, and stops", async () => {
  const answer = await readOnce();
  const reading = { ...at, accuracyMeters: 8, readAt: now.toISOString() };
  expect(answer).toEqual({ status: "read", reading });
  const questId = "0b8f7f0e-3d57-4c55-9f0e-1f2a3b4c5d6e";
  expect(startQuest.input.parse({ questId, at, reading }).reading).toEqual(reading);
  expect(phone.getCurrentPositionAsync).toHaveBeenCalledTimes(1);
  expect(phone.watchPositionAsync).not.toHaveBeenCalled();
  expect(jest.getTimerCount()).toBe(0);
});

test("says location is off when the person says no, and never reads", async () => {
  allow({ granted: false });
  expect(await readOnce()).toEqual(off);
  expect(phone.getCurrentPositionAsync).not.toHaveBeenCalled();
});

test("an iPhone with location off for everything says so", async () => {
  phone.hasServicesEnabledAsync.mockResolvedValue(false);
  expect(await readOnce()).toEqual(off);
  expect(phone.enableNetworkProviderAsync).not.toHaveBeenCalled();
});

test("Android offers to turn location on, and reads only after a yes", async () => {
  jest.replaceProperty(Platform, "OS", "android");
  allow(android("fine"));
  phone.hasServicesEnabledAsync.mockResolvedValue(false);
  phone.enableNetworkProviderAsync.mockRejectedValueOnce(new Error("Settings unsatisfied"));
  expect(await readOnce()).toEqual(off);
  expect(phone.getCurrentPositionAsync).not.toHaveBeenCalled();
  expect((await readOnce()).status).toBe("read");
});

test("a rough area only is its own answer on both phones, and is never read", async () => {
  allow(iphone("reduced"));
  expect(await readOnce()).toEqual(rough);
  jest.replaceProperty(Platform, "OS", "android");
  allow(android("coarse"));
  expect(await readOnce()).toEqual(rough);
  expect(phone.getCurrentPositionAsync).not.toHaveBeenCalled();
});

test("a reading that is too rough, or that can't say how exact it is, is unclear", async () => {
  for (const accuracy of [100.1, 0, -1, null]) {
    phone.getCurrentPositionAsync.mockResolvedValue(found(accuracy));
    expect(await readOnce()).toEqual(unclear);
  }
  phone.getCurrentPositionAsync.mockResolvedValue(found(100));
  expect((await readOnce()).status).toBe("read");
});

test("an iPhone's old reading is unclear", async () => {
  phone.getCurrentPositionAsync.mockResolvedValue(found(8, 121));
  expect(await readOnce()).toEqual(unclear);
  phone.getCurrentPositionAsync.mockResolvedValue(found(8, 120));
  expect((await readOnce()).status).toBe("read");
});

test("an Android phone with a wrong clock can still check in", async () => {
  jest.replaceProperty(Platform, "OS", "android");
  allow(android("fine"));
  phone.getCurrentPositionAsync.mockResolvedValue(found(8, 600));
  const readAt = now.toISOString();
  expect(await readOnce()).toMatchObject({ status: "read", reading: { readAt } });
});

test("minutes spent on the phone's own question don't make the reading old", async () => {
  phone.requestForegroundPermissionsAsync.mockImplementation(async () => {
    jest.setSystemTime(now.getTime() + 5 * 60_000);
    return phone.getForegroundPermissionsAsync();
  });
  phone.getCurrentPositionAsync.mockResolvedValue(found(8, -5 * 60));
  expect((await readOnce()).status).toBe("read");
});

test("a phone that finds nothing is unclear, and the next try can work", async () => {
  phone.getCurrentPositionAsync.mockRejectedValueOnce(new Error("Location unavailable"));
  expect(await readOnce()).toEqual(unclear);
  expect((await readOnce()).status).toBe("read");
});

test("stops waiting after 20 seconds, and a late failure does no harm", async () => {
  let fail: (error: Error) => void = () => undefined;
  phone.getCurrentPositionAsync.mockReturnValue(
    new Promise((_, reject) => {
      fail = reject;
    }),
  );
  let answer: unknown;
  const reading = readOnce().then((result) => {
    answer = result;
  });
  await jest.advanceTimersByTimeAsync(19_999);
  expect(answer).toBeUndefined();
  await jest.advanceTimersByTimeAsync(1);
  await reading;
  expect(answer).toEqual(unclear);
  fail(new Error("Too late"));
  await jest.advanceTimersByTimeAsync(0);
});
