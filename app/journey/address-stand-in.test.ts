import { findPlace } from "../screens/posting/form/place-lookup";
import { addressStandIn } from "./address-stand-in";

jest.mock("expo-location");
jest.mock("expo-notifications", () => ({}));

// The journey only sees the same words for each bad one, so this proves each is bad in its own way.
test.each([
  ["12", 1, { latitude: 42.73, longitude: -110.94 }],
  ["14", 1, { streetNumber: null, street: null, city: "Afton" }],
  ["16", 1, { streetNumber: "16", street: "Other Lane" }],
  ["18", 0, null],
  ["20", "throws", null],
])("%s Test Lane gets its own answer", async (number, found, detail) => {
  const address = `${number} Test Lane`;
  const spots = await addressStandIn
    .geocodeAsync(`${address}, Afton, WY`)
    .catch(() => "throws" as const);
  expect(spots === "throws" ? spots : spots.length).toBe(found);
  const place = await findPlace(address, "Afton", "address", addressStandIn);
  if (number === "12") {
    expect(place).toMatchObject({ address, town: "Afton", ...detail });
    return;
  }
  expect(place).toBe("missing");
  const [spot] = spots === "throws" ? [] : spots;
  const back = spot ? await addressStandIn.reverseGeocodeAsync(spot) : [];
  if (detail) expect(back[0]).toMatchObject(detail);
  else expect(back).toEqual([]);
});
