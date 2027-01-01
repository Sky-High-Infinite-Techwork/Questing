import type { QuestDetails } from "@questing/shared/actions/posting";
import { isInServiceArea, type ServiceTown } from "@questing/shared/service-area";
import { Platform } from "react-native";

import { type AddressLookup, phoneLookup } from "../../../location/address-lookup";
import { readOnce } from "../../../location/read-once";
import { askForLocation } from "../../../permissions/ask-phone";

export type Place = QuestDetails["place"];
const longForms = new Map(
  Object.entries({
    n: "north",
    s: "south",
    w: "west",
    e: "east",
    ne: "northeast",
    nw: "northwest",
    se: "southeast",
    sw: "southwest",
    st: "street",
    ave: "avenue",
    rd: "road",
    ln: "lane",
    ct: "court",
    dr: "drive",
    blvd: "boulevard",
    hwy: "highway",
    pl: "place",
    cir: "circle",
  }),
);

function streetWords(value: string) {
  return value
    .toLowerCase()
    .replaceAll(".", "")
    .trim()
    .split(/\s+/)
    .map((word) => longForms.get(word) ?? word)
    .join(" ");
}

export async function findPlace(
  address: string,
  town: ServiceTown,
  source: "here" | "address",
  { geocodeAsync, reverseGeocodeAsync }: AddressLookup = phoneLookup,
): Promise<Place | "permission" | "settings" | "missing" | "unclear"> {
  const entered = { address: address.trim(), town, state: "WY" };
  if (!entered.address || entered.address.length > 200) return "missing";
  if (source === "here") {
    const answer = await readOnce();
    if (answer.status !== "read") return answer.status === "unclear" ? "unclear" : "settings";
    const { latitude, longitude } = answer.reading;
    return isInServiceArea(answer.reading) ? { ...entered, latitude, longitude } : "missing";
  }
  if (Platform.OS === "android" && !(await askForLocation())) return "permission";
  try {
    const [spot] = await geocodeAsync(entered.address + ", " + town + ", WY");
    if (!spot || !isInServiceArea(spot)) return "missing";
    // A successful search can still point at the middle of the town or road.
    const [back] = await reverseGeocodeAsync(spot);
    if (
      !back?.streetNumber?.trim() ||
      !/^\d+/.test(back.streetNumber.trim()) ||
      !back.street?.trim() ||
      back.city?.trim().toLowerCase() !== town.toLowerCase() ||
      (back.region && !["wy", "wyoming"].includes(back.region.toLowerCase())) ||
      streetWords(back.streetNumber + " " + back.street) !== streetWords(entered.address)
    )
      return "missing";
    return { ...entered, latitude: spot.latitude, longitude: spot.longitude };
  } catch {
    return "missing";
  }
}
