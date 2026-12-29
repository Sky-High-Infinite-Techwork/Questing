// The words on a posted card, for every way a post can stand.
import type { PostCard } from "@questing/shared/actions/posting";

import { aboutWords, standingOf } from "./post-words";

// Tuesday, 10 AM in Mountain Time.
const now = new Date("2026-12-29T17:00:00Z");
const card: PostCard = {
  questId: "11111111-1111-4111-8111-111111111111",
  kind: "paid",
  status: "open",
  title: "Fix my fence",
  jobType: "Fencing",
  pay: { cents: 12_000, unit: "job" },
  startsAt: "2027-01-02T17:00:00Z",
  endsAt: "2027-01-02T20:00:00Z",
  town: "Casper",
  hiringMode: "apply",
  repeats: null,
  audience: "everyone",
  publicAt: null,
  pickedFirstName: null,
  waitingOffers: 0,
  hiredFirstName: null,
  hiredPay: null,
};
const later = (minutes: number) => new Date(now.getTime() + minutes * 60_000).toISOString();
const says = (change: Partial<PostCard>) => standingOf({ ...card, ...change }, now).words;

test("the line under the title", () => {
  expect(aboutWords(card, now)).toBe("Sat · your place · $120");
  expect(
    aboutWords(
      {
        ...card,
        pay: { cents: 3500, unit: "hour" },
        repeats: "every_two_weeks",
        hiringMode: "first_come",
      },
      now,
    ),
  ).toBe("Sat · your place · $35/hr · every 2 weeks · first come");
  expect(aboutWords({ ...card, pay: null }, now)).toBe("Sat · your place · help request");
});

test("an open post says who it waits for", () => {
  expect(says({})).toBe("Live · no offers yet");
  expect(says({ waitingOffers: 1 })).toBe("1 offer");
  expect(says({ waitingOffers: 3 })).toBe("3 offers");
  expect(says({ audience: "regulars", pickedFirstName: "Ruth" })).toBe(
    "Regulars · waiting on Ruth",
  );
  expect(says({ audience: "regulars" })).toBe("Regulars first");
});

test("favorites come first until the post is public, and an offer matters more", () => {
  const favorites = { audience: "favorites_first", publicAt: later(24 * 60) } as const;
  expect(says(favorites)).toBe("Favorites first · public in 1 day");
  expect(says({ ...favorites, pickedFirstName: "Ruth" })).toBe("Ruth first · public in 1 day");
  expect(says({ ...favorites, waitingOffers: 2 })).toBe("2 offers");
  expect(says({ ...favorites, publicAt: later(-1) })).toBe("Live · no offers yet");
});

test.each([
  [0.2, "1 min"],
  [59, "59 min"],
  [60, "1 hour"],
  [61, "2 hours"],
  [23 * 60 + 30, "1 day"],
  [3 * 24 * 60, "3 days"],
  [7 * 24 * 60 - 2, "1 week"],
])("a head start with %s minutes left is public in %s", (minutes, words) => {
  expect(says({ audience: "favorites_first", publicAt: later(minutes) })).toBe(
    `Favorites first · public in ${words}`,
  );
});

test("a post nobody took by its end asks for a new time", () => {
  const change = { startsAt: later(-120), endsAt: later(0), waitingOffers: 2 };
  expect(standingOf({ ...card, ...change }, now)).toEqual({
    words: "The time passed",
    color: "help",
    isPast: true,
  });
  expect(says({ ...change, endsAt: later(1) })).toBe("2 offers");
});

test("booked, private and canceled", () => {
  const maya = { hiredFirstName: "Maya", hiredPay: { cents: 12_000, unit: "job" } } as const;
  expect(says({ status: "booked", ...maya })).toBe("Maya is booked · $120");
  expect(says({ status: "working", ...maya, hiredPay: null })).toBe("Maya is booked");
  // Someone who left Questing has no name here.
  expect(says({ status: "booked" })).toBe("Booked");
  expect(says({ status: "private" })).toBe("Private until a card works");
  expect(says({ status: "canceled" })).toBe("Canceled");
});
