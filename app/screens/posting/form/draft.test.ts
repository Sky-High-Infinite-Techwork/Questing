import { createPeopleStore } from "../../../store/people-store";
import { newDraft, newPostDraft } from "./draft";

jest.mock("expo-sqlite", () => jest.requireActual<object>("../../../store/fake-sqlite"));
jest.mock("expo-secure-store", () =>
  jest.requireActual<object>("../../../store/fake-secure-store"),
);
jest.mock("expo-file-system", () => jest.requireActual<object>("../../../store/fake-files"));
jest.mock("expo-crypto", () => {
  let made = 0;
  return {
    getRandomBytesAsync: (size: number) => Promise.resolve(new Uint8Array(size).fill(++made)),
  };
});

const people = createPeopleStore(() => Promise.resolve(0));
async function open(account: string) {
  const result = await people.open(account);
  if (!result.ok) throw new Error(result.why);
  return result.store;
}
afterEach(async () => {
  jest.restoreAllMocks();
  await people.lock();
});

const now = new Date("2027-01-01T06:59Z");
test("offline restart restores only this person's unfinished answers, until sign out", async () => {
  const first = newPostDraft(await open("pat"));
  const draft = newDraft(now);
  expect(draft).toMatchObject({ day: "2027-01-01", start: 540, end: 720 });
  draft.place = {
    address: "123 Sample St",
    town: "Afton",
    state: "WY",
    latitude: 42.72,
    longitude: -110.93,
  };
  draft.options.dontShowcase = true;
  draft.jobPay = "";
  expect(await first.save(draft)).toBe("saved");
  const second = newPostDraft(await open("sam"));
  expect(await second.load()).toBeNull();
  expect(await first.save(newDraft(now))).toBe("failed");
  expect(await second.load()).toBeNull();
  expect(await newPostDraft(await open("pat")).load()).toEqual(draft);
  await people.wipe("pat");
  expect(await newPostDraft(await open("pat")).load()).toBeNull();
});

test("clear removes the draft and expiry starts from the last save", async () => {
  const clock = jest.spyOn(Date, "now").mockReturnValue(now.getTime());
  const slot = newPostDraft(await open("lee"));
  const value = newDraft(now);
  await slot.save(value);
  await slot.clear();
  expect(await slot.load()).toBeNull();
  const week = 7 * 86400000;
  clock.mockReturnValue(now.getTime() + 1);
  await slot.save(value);
  clock.mockReturnValue(now.getTime() + week);
  expect(await slot.load()).toEqual(value);
  clock.mockReturnValue(now.getTime() + week + 1);
  expect(await slot.load()).toBeNull();
});

test("a full phone keeps the last saved draft and read errors remain visible", async () => {
  const store = await open("kim");
  const slot = newPostDraft(store);
  const draft = newDraft(now);
  await slot.save(draft);
  jest
    .spyOn(store, "write")
    .mockRejectedValueOnce(new Error("Error code 13: database or disk is full"));
  expect(await slot.save({ ...draft, title: "Fence" })).toBe("full");
  expect(await slot.load()).toEqual(draft);
  await people.lock();
  await expect(slot.load()).rejects.toThrow();
});

test("a bad time cannot overwrite a restorable window", async () => {
  const slot = newPostDraft(await open("jo"));
  const value = { ...newDraft(now), start: 300, end: 1380 };
  expect(await slot.save(value)).toBe("saved");
  for (const [start, end] of [
    [299, 330],
    [300, 329],
    [300, 300],
    [300, 1381],
    [1380, 1440],
  ] as const) {
    expect(await slot.save({ ...value, start, end })).toBe("failed");
  }
  expect(await slot.load()).toEqual(value);
  expect(await slot.save({ ...value, start: 1350 })).toBe("saved");
});
