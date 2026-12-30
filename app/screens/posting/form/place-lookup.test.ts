import * as phone from "expo-location";
import { Platform } from "react-native";

import { readOnce } from "../../../location/read-once";
import { askForLocation } from "../../../permissions/ask-phone";
import { findPlace } from "./place-lookup";

jest.mock("expo-location");
jest.mock("expo-notifications", () => ({}));
jest.mock("../../../location/read-once");
jest.mock("../../../permissions/ask-phone");

const spot = { latitude: 42.72, longitude: -110.93 };
const match = {
  city: "AFTON",
  streetNumber: "123",
  street: "North Sample Street",
  region: "Wyoming",
  name: null,
  district: null,
  subregion: null,
  country: null,
  postalCode: null,
  isoCountryCode: null,
  timezone: null,
  formattedAddress: null,
};
const address = "123 N. Sample St";
const lookup = () => findPlace(address, "Afton", "address");

beforeEach(() => {
  jest.replaceProperty(Platform, "OS", "ios");
  jest.mocked(phone.geocodeAsync).mockResolvedValue([spot]);
  jest.mocked(phone.reverseGeocodeAsync).mockResolvedValue([match]);
});
afterEach(() => {
  jest.restoreAllMocks();
  jest.resetAllMocks();
});

test("checks the exact street, number and town without asking for iPhone location", async () => {
  expect(await lookup()).toEqual({ ...spot, address, town: "Afton", state: "WY" });
  expect(phone.geocodeAsync).toHaveBeenCalledWith(address + ", Afton, WY");
  expect(askForLocation).not.toHaveBeenCalled();
  expect(readOnce).not.toHaveBeenCalled();
});

test.each([
  { streetNumber: null },
  { streetNumber: "12" },
  { street: null },
  { street: "Sample Street" },
  { city: "Alpine" },
  { city: null },
  { region: "Idaho" },
])("refuses a partial or wrong result %j", async (change) => {
  jest.mocked(phone.reverseGeocodeAsync).mockResolvedValue([{ ...match, ...change }]);
  expect(await lookup()).toBe("missing");
  expect(readOnce).not.toHaveBeenCalled();
});

test("rejects an outside spot and a failed service without guessing", async () => {
  jest
    .mocked(phone.geocodeAsync)
    .mockResolvedValueOnce([{ ...spot, latitude: 0 }])
    .mockRejectedValueOnce(new Error());
  expect(await lookup()).toBe("missing");
  expect(await lookup()).toBe("missing");
  expect(phone.reverseGeocodeAsync).not.toHaveBeenCalled();
});

test("Android refusal stops before either lookup", async () => {
  jest.replaceProperty(Platform, "OS", "android");
  jest.mocked(askForLocation).mockResolvedValueOnce(false).mockResolvedValueOnce(true);
  expect(await lookup()).toBe("permission");
  expect(phone.geocodeAsync).not.toHaveBeenCalled();
  expect(await lookup()).toMatchObject(spot);
});

test("the separate tap takes one reading and keeps only coordinates", async () => {
  jest.mocked(readOnce).mockResolvedValueOnce({
    status: "read",
    reading: { ...spot, accuracyMeters: 5, readAt: new Date().toISOString() },
  });
  expect(await findPlace(address, "Afton", "here")).toEqual({
    ...spot,
    address,
    town: "Afton",
    state: "WY",
  });
  expect(readOnce).toHaveBeenCalledTimes(1);
  expect(phone.geocodeAsync).not.toHaveBeenCalled();
});
