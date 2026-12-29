import * as location from "expo-location";

import { readQuietly } from "./read-quietly";

jest.mock("expo-location");

const found = (accuracy: number | null, latitude = 42.7) =>
  ({ coords: { latitude, longitude: -110.9, accuracy }, timestamp: 0 }) as location.LocationObject;

const allow = (granted: boolean) => {
  jest
    .mocked(location.getForegroundPermissionsAsync)
    .mockResolvedValue({ granted } as location.LocationPermissionResponse);
};

beforeEach(() => {
  jest.resetAllMocks();
  allow(true);
  jest.mocked(location.hasServicesEnabledAsync).mockResolvedValue(true);
  jest.mocked(location.getLastKnownPositionAsync).mockResolvedValue(null);
  jest.mocked(location.getCurrentPositionAsync).mockResolvedValue(found(40, 43));
});

afterEach(() => {
  expect(location.requestForegroundPermissionsAsync).not.toHaveBeenCalled();
  expect(location.enableNetworkProviderAsync).not.toHaveBeenCalled();
});

test("a recent reading is enough, and the phone doesn't look again", async () => {
  jest.mocked(location.getLastKnownPositionAsync).mockResolvedValue(found(900));
  expect(await readQuietly()).toEqual({ latitude: 42.7, longitude: -110.9 });
  expect(location.getCurrentPositionAsync).not.toHaveBeenCalled();
});

test("with no recent one it looks once, without the phone's own question", async () => {
  expect(await readQuietly()).toEqual({ latitude: 43, longitude: -110.9 });
  expect(location.getCurrentPositionAsync).toHaveBeenCalledWith(
    expect.objectContaining({ mayShowUserSettingsDialog: false }),
  );
});

test("nothing is read when it isn't allowed, or is turned off", async () => {
  allow(false);
  expect(await readQuietly()).toBeNull();
  allow(true);
  jest.mocked(location.hasServicesEnabledAsync).mockResolvedValue(false);
  expect(await readQuietly()).toBeNull();
  expect(location.getLastKnownPositionAsync).not.toHaveBeenCalled();
  expect(location.getCurrentPositionAsync).not.toHaveBeenCalled();
});

test("a reading that is too rough, or a phone that finds nothing, gives none", async () => {
  jest.mocked(location.getCurrentPositionAsync).mockResolvedValue(found(5000));
  expect(await readQuietly()).toBeNull();
  jest.mocked(location.getCurrentPositionAsync).mockResolvedValue(found(null));
  expect(await readQuietly()).toBeNull();
  jest.mocked(location.getCurrentPositionAsync).mockRejectedValue(new Error("no fix"));
  expect(await readQuietly()).toBeNull();
});
