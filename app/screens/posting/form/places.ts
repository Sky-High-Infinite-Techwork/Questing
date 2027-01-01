// The last three places a person used, kept on the phone so they can pick one again.
import { jobPlace } from "@questing/shared/fields";
import { z } from "zod";

import { keep } from "../../../store/kept";
import type { Store } from "../../../store/people-store";
import { type Draft, newDraft } from "./draft";
import type { Place } from "./place-lookup";

export const places = "posting.places";
export const recent = z.array(jobPlace).max(3);
// Places last until displaced or the account store is wiped. Only the draft ages out.
const lifetimeDays = 90_000_000;

export function remember(place: Place, saved: Place[]) {
  const key = (p: Place) => JSON.stringify([p.address.trim(), p.town, p.state]).toLowerCase();
  return [place, ...saved.filter((p) => key(p) !== key(place))].slice(0, 3);
}

export const keepPlaces = (store: Store, saved: Place[]) =>
  keep(store, places, saved, lifetimeDays);

/** An empty post, at the place they used last. */
export function fresh(saved: Place[]): Draft {
  return { ...newDraft(new Date()), place: saved[0] ?? null };
}
