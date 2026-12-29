// A made-up quest for tests.
import { loadQuest } from "@questing/shared/actions/posting";

import type { Quest } from "./places";

const quest: Quest = {
  questId: "22222222-2222-4222-8222-222222222222",
  status: "open",
  kind: "paid",
  title: "Rebuild a garden fence",
  description: "Two panels came down in the wind.",
  jobType: "Fencing",
  startsAt: "2027-06-12T16:00:00.000Z",
  endsAt: "2027-06-12T19:00:00.000Z",
  hiring: { mode: "apply", counterOffersAllowed: true },
  repeats: null,
  proof: { photos: true, video: false, note: false },
  idVerifiedOnly: false,
  needsCheck: false,
  materials: "none",
  workerMaterialsAllowed: false,
  tools: [],
  dontShowcase: false,
  pay: { cents: 18_000, unit: "job" },
  town: "Boise",
  roughSpot: { latitude: 43.61, longitude: -116.2 },
  exactPlace: null,
  posterId: "33333333-3333-4333-8333-333333333333",
  posterFirstName: "Dana",
  posterIdVerified: true,
};

/** Checked against the contract, so a changed contract fails here first. */
export const testQuest = (changes: Partial<Quest> = {}): Quest =>
  loadQuest.output.parse({ ...quest, ...changes });
