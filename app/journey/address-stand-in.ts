// Answers address lookups in the phone run, one way for each address the journeys type.
import type { AddressLookup } from "../location/address-lookup";

/** In Afton, but not where the phone run puts the phone, so a journey can tell the two apart. */
const spot = { latitude: 42.73, longitude: -110.94 };
const townOnly = { latitude: 42.72, longitude: -110.93 };
const otherStreet = { latitude: 42.74, longitude: -110.95 };

/** "18 Test Lane" isn't here, so nothing is found for it. */
const spots = new Map([
  ["12 Test Lane, Afton, WY", spot],
  ["14 Test Lane, Afton, WY", townOnly],
  ["16 Test Lane, Afton, WY", otherStreet],
]);

const unknown = {
  city: "Afton",
  region: "Wyoming",
  streetNumber: null,
  street: null,
  name: null,
  district: null,
  subregion: null,
  country: null,
  postalCode: null,
  isoCountryCode: null,
  timezone: null,
  formattedAddress: null,
};

export const addressStandIn: AddressLookup = {
  geocodeAsync: (address) => {
    if (address === "20 Test Lane, Afton, WY") return Promise.reject(new Error("Too many lookups"));
    const found = spots.get(address);
    return Promise.resolve(found ? [found] : []);
  },
  reverseGeocodeAsync: ({ latitude }) => {
    if (latitude === spot.latitude)
      return Promise.resolve([{ ...unknown, streetNumber: "12", street: "Test Lane" }]);
    if (latitude === otherStreet.latitude)
      return Promise.resolve([{ ...unknown, streetNumber: "16", street: "Other Lane" }]);
    return Promise.resolve([unknown]);
  },
};
