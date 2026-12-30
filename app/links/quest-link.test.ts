import { loadedQuest, questLink } from "./quest-link";

const origin = "https://example.test";
const questId = "12345678-90ab-4cde-8123-456789abcdef";
const url = `${origin}/q/${questId}`;

test("opens only the selected quest without passing along link details", () => {
  expect(questLink(url, origin)).toEqual({ at: "quest", questId });
});

test.each([`${url}/`, `${url}?fbclid=abc/def`, `${url}/?utm_source=text#top`, `${url}#extra`])(
  "what other apps add to a shared link is dropped: %s",
  (link) => {
    expect(questLink(link, origin)).toEqual({ at: "quest", questId });
  },
);

test.each([
  origin,
  `${origin}/q/`,
  `${origin}/q/missing`,
  `${url}/extra`,
  `${url}//`,
  `${url}/extra?town=Afton`,
  `${origin}/q/?quest=${questId}`,
  "https://other.test/q/" + questId,
])("unusable link goes to the bad link screen: %s", (link) => {
  expect(questLink(link, origin)).toEqual({ at: "bad-link" });
});

test.each(["not_allowed", "not_found"] as const)(
  "a quest that can't be shown has the same destination for %s",
  (code) => {
    expect(loadedQuest({ ok: false, code })).toEqual({ at: "bad-link" });
  },
);

test("connection loss is not a broken link", () => {
  expect(loadedQuest({ ok: false, code: "no_signal" })).toEqual({
    at: "failure",
    code: "no_signal",
  });
});

test.each(["open", "booked", "done", "canceled"] as const)(
  "a %s quest the server lets someone see opens, with only its ID in the route",
  (status) => {
    const data = { questId, status, exactPlace: "private" };
    expect(loadedQuest({ ok: true, data })).toEqual({ at: "quest", questId });
  },
);
