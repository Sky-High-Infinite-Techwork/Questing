import { extraJobDraft } from "./extra-job";
import type { ExtraJob } from "./extra-job-facts";

const extra: ExtraJob = {
  extraWorkId: "55555555-5555-4555-8555-555555555555",
  description: "Split the kindling",
  addedPayCents: 2000,
  kind: "paid",
  jobType: "Snow",
  place: {
    address: "1 Elm Street",
    town: "Casper",
    state: "WY",
    latitude: 42.8,
    longitude: -106.3,
  },
};
const now = new Date("2027-01-01T18:00:00Z");
const draftOf = (changes: Partial<ExtraJob> = {}) => extraJobDraft({ ...extra, ...changes }, now);

test("it starts from the words, the pay and the place, and says which extra work it came from", () => {
  expect(draftOf()).toMatchObject({
    title: "Split the kindling",
    description: "",
    kind: "paid",
    payUnit: "job",
    jobPay: "20",
    place: extra.place,
    extraWorkId: extra.extraWorkId,
  });
});

test("the kind of work is guessed from the words, or stays the same as the first quest", () => {
  expect(draftOf({ description: "Stack the firewood" })).toMatchObject({
    jobType: "Firewood",
    suggestedType: true,
  });
  expect(draftOf({ description: "One more thing", jobType: "Firewood" })).toMatchObject({
    jobType: "Firewood",
    suggestedType: false,
  });
  expect(draftOf({ description: "One more thing", jobType: "Gone" }).jobType).toBeNull();
});

test("$5 of extra work becomes the least a quest can pay", () => {
  expect(draftOf({ addedPayCents: 500 }).jobPay).toBe("10");
});

test.each([
  ["ends at a word", `${"word ".repeat(15)}longer words`, "word ".repeat(15).trim()],
  ["is cut when it is one long word", "x".repeat(90), "x".repeat(80)],
  ["has no line breaks", "Sweep\n\nthe porch", "Sweep the porch"],
])("a long title %s, and the full words become the details", (_, description, title) => {
  expect(draftOf({ description })).toMatchObject({ title, description });
});
