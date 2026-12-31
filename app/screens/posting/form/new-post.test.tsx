import { act, fireEvent, render, screen } from "@testing-library/react-native";
import { SafeAreaProvider } from "react-native-safe-area-context";

import { createPeopleStore, type Store } from "../../../store/people-store";
import { newDraft, newPostDraft } from "./draft";
import { StoreContext } from "../../../store/use-kept";
import { ThemeProvider } from "../../../theme/theme";
import { ToastProvider } from "../../../ui/toast";
import { words } from "../../../ui/words";
import { NewPost } from "./new-post";
import { findPlace } from "./place-lookup";

jest.mock("./place-lookup", () => ({ findPlace: jest.fn() }));
jest.mock("@expo-google-fonts/national-park/useFonts", () => ({ useFonts: () => [true, null] }));
jest.mock(
  "react-native-safe-area-context",
  () => jest.requireActual<{ default: object }>("react-native-safe-area-context/jest/mock").default,
);

const saved = {
  address: "123 Sample St",
  town: "Afton",
  state: "WY",
  latitude: 42.72,
  longitude: -110.93,
};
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

const tap = (name: string) => fireEvent.press(screen.getByRole("button", { name }));
const form = (store: Store, online = false) => (
  <ThemeProvider>
    <SafeAreaProvider>
      <StoreContext value={store}>
        <ToastProvider>
          <NewPost online={online} />
        </ToastProvider>
      </StoreContext>
    </SafeAreaProvider>
  </ThemeProvider>
);
async function enter(store: Store, online = false) {
  await render(form(store, online));
  await screen.findByText("When");
}
async function choose(address: string) {
  await tap(screen.queryByText("Change") ? "Change" : "Add the address");
  await fireEvent.changeText(screen.getByLabelText("Address"), address);
  await tap("Town");
  await tap("Afton");
  jest.mocked(findPlace).mockResolvedValueOnce({ ...saved, address });
  await tap("Save");
  expect(screen.getByText("Your place · Afton")).toBeVisible();
}

test("offline edits survive closing and keep the rest of the draft until Start over", async () => {
  const store = await open("pat");
  const slot = newPostDraft(store);
  await slot.save({
    ...newDraft(new Date()),
    title: "Fence",
    jobPay: "",
    extraWorkId: "11111111-1111-4111-8111-111111111111",
  });
  await enter(store);
  await tap("Today");
  await tap("Starts 30 minutes later");
  await screen.unmount();
  await enter(store);
  expect(screen.getByRole("button", { name: "Today" })).toBeSelected();
  expect(screen.getByText("9:30 AM")).toBeVisible();
  expect(await slot.load()).toMatchObject({ title: "Fence", jobPay: "", start: 570 });
  await tap("Start over");
  expect(await slot.load()).toBeNull();
  expect(screen.getByText("9:00 AM")).toBeVisible();
  expect(screen.queryByText("Start over")).toBeNull();
  await tap("Ends 30 minutes later");
  expect(await slot.load()).toMatchObject({ title: "", extraWorkId: null, end: 750 });
});

test("three distinct places, newest first, survive reset and offline reuse only on this account", async () => {
  const store = await open("lee");
  await enter(store, true);
  for (const address of ["1 Sample", "2 Sample", "3 Sample", "4 Sample"]) await choose(address);
  await screen.unmount();
  await enter(store);
  await tap("Start over");
  expect(screen.getByText("Your place · Afton")).toBeVisible();
  await tap("Change");
  expect(screen.getAllByText(/Sample, Afton/).map((item) => String(item.props.children))).toEqual([
    "4 Sample, Afton",
    "3 Sample, Afton",
    "2 Sample, Afton",
  ]);
  await tap("2 Sample, Afton");
  expect((await newPostDraft(store).load())?.place?.address).toBe("2 Sample");
  await tap("Change");
  expect(screen.getAllByText(/Sample, Afton/).map((item) => String(item.props.children))).toEqual([
    "2 Sample, Afton",
    "4 Sample, Afton",
    "3 Sample, Afton",
  ]);
  await screen.rerender(form(await open("sam")));
  await screen.findByText("When");
  expect(screen.queryByLabelText("Address")).toBeNull();
  expect(screen.queryByText(/Your place/)).toBeNull();
  await tap("Add the address");
  expect(screen.queryByText(/Sample/)).toBeNull();
  await screen.unmount();
  await people.wipe("lee");
  await enter(await open("lee"));
  expect(screen.getByText("Add the address")).toBeVisible();
  expect(screen.queryByText("Start over")).toBeNull();
});

test("opening alone never renews a draft or creates one", async () => {
  const store = await open("jo");
  const slot = newPostDraft(store);
  const now = Date.now();
  const clock = jest.spyOn(Date, "now").mockReturnValue(now);
  await slot.save({ ...newDraft(new Date()), start: 600 });
  clock.mockReturnValue(now + 6 * 86400000);
  await enter(store);
  expect(screen.getByText("10:00 AM")).toBeVisible();
  await screen.unmount();
  clock.mockReturnValue(now + 7 * 86400000);
  await enter(store);
  expect(screen.getByText("9:00 AM")).toBeVisible();
  expect(await slot.load()).toBeNull();
});

test("read failure blocks editing, failed save keeps input, failed reset preserves answers", async () => {
  const store = await open("kim");
  const slot = newPostDraft(store);
  await slot.save({ ...newDraft(new Date()), start: 600 });
  jest.spyOn(store, "read").mockRejectedValueOnce(new Error("read"));
  await render(form(store));
  await screen.findByText("Try again");
  expect(screen.queryByText("When")).toBeNull();
  await tap("Try again");
  await screen.findByText("10:00 AM");
  const write = jest.spyOn(store, "write");
  write.mockRejectedValueOnce(new Error("Error code 13: database or disk is full"));
  await tap("Starts 30 minutes later");
  expect(screen.getByText(words.phoneFull)).toBeVisible();
  expect(screen.getByText("10:30 AM")).toBeVisible();
  expect((await slot.load())?.start).toBe(600);
  await tap("Ends 30 minutes later");
  expect((await slot.load())?.start).toBe(630);
  expect(screen.queryByText(words.phoneFull)).toBeNull();
  write.mockRejectedValueOnce(new Error("write"));
  await tap("Start over");
  expect(screen.getByText(words.actionFailed)).toBeVisible();
  expect(screen.getByText("10:30 AM")).toBeVisible();
  expect((await slot.load())?.start).toBe(630);
  await tap("Start over");
  expect(await slot.load()).toBeNull();
});

test("a late read cannot replace another account’s fields", async () => {
  const store = await open("first");
  let release: () => void = () => {
    throw new Error("Expected a pending read");
  };
  const wait = new Promise<void>((resolve) => {
    release = resolve;
  });
  jest.spyOn(store, "read").mockImplementationOnce(async () => {
    await wait;
    return [{ value: JSON.stringify({ ...newDraft(new Date()), place: saved }) }];
  });
  await render(form(store));
  expect(screen.queryByText("When")).toBeNull();
  await screen.rerender(form(await open("second")));
  await screen.findByText("When");
  await act(async () => {
    release();
    await wait;
  });
  expect(screen.getByText("Add the address")).toBeVisible();
  expect(screen.queryByText("Start over")).toBeNull();
});
