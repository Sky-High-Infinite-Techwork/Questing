import type { QuestDetails } from "@questing/shared/actions/posting";
import { postQuest } from "@questing/shared/actions/posting";

import { newDraft } from "./draft";
import { keepLocked } from "./locks";
import { fromQuest, toQuest } from "./to-quest";

jest.mock("expo-crypto", () => jest.requireActual<object>("../../../store/fake-crypto"));

const keys = { postKey: "11111111-1111-4111-8111-111111111111", extraWorkId: null };
const paid: QuestDetails = {
  title: "Stack my firewood",
  description: "Two cords by the shed.",
  jobType: "Firewood",
  kind: "paid",
  payCents: 8000,
  payUnit: "job",
  // 9 AM to noon in Denver.
  startsAt: "2027-01-08T16:00:00.000Z",
  endsAt: "2027-01-08T19:00:00.000Z",
  place: {
    address: "1 Elm Street",
    town: "Casper",
    state: "WY",
    latitude: 42.8,
    longitude: -106.3,
  },
  hiring: { mode: "apply", counterOffersAllowed: false },
  audience: { kind: "everyone" },
  repeats: null,
  tools: [],
  proof: { photos: true, video: false, note: false },
  needsCheck: false,
  materials: "none",
  workerMaterialsAllowed: false,
  dontShowcase: false,
};
const { kind: _kind, payCents: _payCents, payUnit: _payUnit, ...rest } = paid;
const help: QuestDetails = { ...rest, kind: "help" };

test.each<[string, QuestDetails]>([
  ["a paid job", paid],
  ["hourly pay", { ...paid, payUnit: "hour", payCents: 2500 }],
  ["pay with cents", { ...paid, payCents: 29 }],
  ["first come", { ...paid, hiring: { mode: "first_come", claimRangeMinutes: 20 } }],
  [
    "first come with no claiming",
    { ...paid, hiring: { mode: "first_come", claimRangeMinutes: null } },
  ],
  ["a help request", help],
  ["every option", { ...paid, needsCheck: true, dontShowcase: true }],
])("%s comes back the same after opening it to edit", (_name, quest) => {
  const draft = fromQuest(quest, keys);
  const sent = draft && toQuest(draft);
  expect(sent).toEqual(quest);
  // And the server's own contract takes it.
  expect(
    postQuest.input.safeParse({ postKey: keys.postKey, fromExtraWorkId: null, quest: sent })
      .success,
  ).toBe(true);
});

test("a kind of work this app doesn't know can't be edited here", () => {
  expect(fromQuest({ ...paid, jobType: "Moon mining" }, keys)).toBeNull();
});

test("a form with no kind of work or no place isn't a quest yet", () => {
  const draft = { ...newDraft(new Date()), title: "Rake" };
  expect(toQuest(draft)).toBeNull();
  expect(toQuest({ ...draft, jobType: "Firewood" })).toBeNull();
});

test("spaces around the words are left off", () => {
  const draft = fromQuest({ ...paid }, keys);
  if (!draft) throw new Error("It should open.");
  expect(toQuest({ ...draft, title: "  Stack my firewood ", description: " " })).toMatchObject({
    title: "Stack my firewood",
    description: "",
  });
});

describe("what can't change on a quest that is up", () => {
  const first = fromQuest(paid, keys);
  if (!first) throw new Error("It should open.");
  const wanted = { ...first, kind: "help", hiringMode: "first_come", payUnit: "hour" } as const;

  test("only paid or help with no offers", () => {
    expect(keepLocked(wanted, { first, hasOffers: false })).toEqual({ ...wanted, kind: "paid" });
  });

  test("also how they pick, the pay unit and the check once people offered", () => {
    const options = { ...first.options, needsCheck: true };
    const kept = keepLocked({ ...wanted, options, jobPay: "90" }, { first, hasOffers: true });
    expect(kept).toEqual({ ...first, jobPay: "90" });
  });

  test("with offers, work that always needs a check can't replace work that doesn't", () => {
    const kept = (jobType: "Childcare" | "Yard cleanup") =>
      keepLocked({ ...first, jobType }, { first, hasOffers: true }).jobType;
    expect(kept("Childcare")).toBe("Firewood");
    expect(kept("Yard cleanup")).toBe("Yard cleanup");
  });

  test("first come stays first come", () => {
    const firstCome = { ...first, hiringMode: "first_come" } as const;
    expect(keepLocked(first, { first: firstCome, hasOffers: false }).hiringMode).toBe("first_come");
  });
});
