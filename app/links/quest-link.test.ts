import { loadedQuest, questLink } from "./quest-link";

const origin = "https://example.test";
const questId = "12345678-90ab-4cde-8123-456789abcdef";
const url = `${origin}/q/${questId}`;

test("opens only the selected quest without passing along link details", () => {
  expect(questLink(url, origin)).toEqual({ at: "quest", questId });
});

test.each([
  origin,
  `${origin}/q/`,
  `${origin}/q/missing`,
  `${url}/extra`,
  `${url}?town=Afton`,
  `${url}#extra`,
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

test("a signed-in viewer's private fields never enter the route", () => {
  const data = { questId, status: "open" as const, exactPlace: "private" };
  expect(loadedQuest({ ok: true, data })).toEqual({ at: "quest", questId });
  expect(loadedQuest({ ok: true, data: { ...data, status: "done" } })).toEqual({ at: "bad-link" });
});
