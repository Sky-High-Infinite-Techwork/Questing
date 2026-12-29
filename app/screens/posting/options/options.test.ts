import { questDetails } from "@questing/shared/actions/posting";

import { type Job, newOptions, type Options, optionsToSend, toolsFor } from "./options";

const job: Job = { jobType: "Yard cleanup", kind: "paid", hiringMode: "apply" };
const send = (options: Partial<Options>, change: Partial<Job> = {}) =>
  optionsToSend({ ...newOptions, ...options }, { ...job, ...change });

test("a new post starts the way the plan says", () => {
  expect(send({})).toEqual({
    proof: { photos: true, video: false, note: true },
    counterOffersAllowed: true,
    needsCheck: false,
    materials: "none",
    workerMaterialsAllowed: false,
    tools: [{ name: "Rake", source: "worker_brings" }],
    dontShowcase: false,
  });
});

test.each<[string, Partial<Job>]>([
  ["a help request", { kind: "help" }],
  ["a first come job", { hiringMode: "first_come" }],
])("%s has no price to counter, so counter-offers are sent as off", (_, change) => {
  expect(send({ counterOffersAllowed: true }, change).counterOffersAllowed).toBe(false);
});

test("Childcare always needs the check, and leaving it brings back the person's own answer", () => {
  expect(send({ needsCheck: false }, { jobType: "Childcare" }).needsCheck).toBe(true);
  expect(send({ needsCheck: false }, { jobType: "Cleaning" }).needsCheck).toBe(false);
  expect(send({ needsCheck: true }, { jobType: "Cleaning" }).needsCheck).toBe(true);
});

test("workers bring their own materials only when the job needs some", () => {
  expect(send({ materials: "worker_buys" }).workerMaterialsAllowed).toBe(true);
  expect(
    send({ materials: "poster_supplies", workerMaterialsAllowed: false }).workerMaterialsAllowed,
  ).toBe(false);
});

test("the tools follow the kind of work until the person changes them", () => {
  const names = (options: Options, jobType: Job["jobType"]) =>
    toolsFor(options, { ...job, jobType }).map((tool) => tool.name);
  expect(names(newOptions, "Firewood")).toEqual(["Splitting maul"]);
  expect(names(newOptions, "Tech help")).toEqual([]);
  expect(names({ ...newOptions, tools: [] }, "Firewood")).toEqual([]);
  const own: Options = { ...newOptions, tools: [{ name: "Ladder", source: "poster_has" }] };
  expect(names(own, "Firewood")).toEqual(["Ladder"]);
});

test.each<Job>([
  { jobType: "Childcare", kind: "help", hiringMode: "apply" },
  { jobType: "Moving", kind: "paid", hiringMode: "apply" },
])("the server's contract takes what is sent for a $kind job", (posted) => {
  const { counterOffersAllowed, ...rest } = optionsToSend(newOptions, posted);
  const quest = {
    ...rest,
    kind: posted.kind,
    ...(posted.kind === "paid" && { payCents: 4500, payUnit: "job" }),
    title: "Give a hand",
    description: "",
    jobType: posted.jobType,
    startsAt: "2027-01-14T16:00:00.000Z",
    endsAt: "2027-01-14T18:00:00.000Z",
    hiring: { mode: "apply", counterOffersAllowed },
    audience: { kind: "everyone" },
    repeats: null,
    idVerifiedOnly: false,
  };
  const { error } = questDetails.safeParse(quest);
  // Only the place is missing. It is asked for in step 1.
  expect(error?.issues.map((issue) => issue.path)).toEqual([["place"]]);
});
