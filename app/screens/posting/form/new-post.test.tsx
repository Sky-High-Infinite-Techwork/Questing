import { act, fireEvent, render, screen } from "@testing-library/react-native";
import { type ComponentProps, type ReactNode, useState } from "react";
import { Text } from "react-native";
import { SafeAreaProvider } from "react-native-safe-area-context";

import { countUnsent } from "../../../outbox/things";
import { keep } from "../../../store/kept";
import { createPeopleStore, type Store } from "../../../store/people-store";
import { type Draft, newDraft, newPostDraft } from "./draft";
import { StoreContext } from "../../../store/use-kept";
import { ThemeProvider } from "../../../theme/theme";
import { Sheet } from "../../../ui/sheet";
import { ToastProvider } from "../../../ui/toast";
import { words } from "../../../ui/words";
import { NewPost } from "./new-post";
import { places } from "./job-fields";
import { Preview } from "./preview";
import * as reach from "./reach";
import { findPlace } from "./place-lookup";

jest.mock("../../../flags/use-feature", () => ({ useFeature: () => false }));
jest.mock("./place-lookup", () => ({ findPlace: jest.fn() }));
jest.mock("@react-navigation/native", () => ({ useIsFocused: () => true }));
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
  let uuids = 0;
  return {
    randomUUID: () => `00000000-0000-4000-8000-${String(++uuids).padStart(12, "0")}`,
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
function prefill(store: Store, title = "Existing quest") {
  const draft = { ...newDraft(new Date()), title };
  return { accountId: store.accountId, id: title, draft, posted: { hasOffers: false } };
}

const form = (
  store: Store,
  online = false,
  existing?: ReturnType<typeof prefill>,
  incoming?: ReturnType<typeof offer>,
) => postView(store, { online, existing, incoming });

/** The last button's answer. Null is a post that worked. */
const send = jest.fn<Promise<string | null>, [Draft]>();
beforeEach(() => {
  send.mockReset().mockResolvedValue(null);
});

function postView(
  store: Store,
  props: Omit<ComponentProps<typeof NewPost>, "onSend">,
  sheet?: ReactNode,
) {
  return (
    <ThemeProvider>
      <SafeAreaProvider>
        <StoreContext value={store}>
          <ToastProvider>
            <NewPost {...props} onSend={send} />
            {sheet}
          </ToastProvider>
        </StoreContext>
      </SafeAreaProvider>
    </ThemeProvider>
  );
}

function withIdCheck(
  store: Store,
  online: boolean,
  idCheck: ComponentProps<typeof NewPost>["idCheck"],
  sheet?: ReactNode,
) {
  return postView(store, { online, idCheck }, sheet);
}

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

test("the empty P12 slot sits between Details and Job type in step 1", async () => {
  const store = await open("p12-slot");
  await render(<places.P12Slot />);
  expect(screen.toJSON()).toBeNull();
  await screen.unmount();

  const slot = jest.spyOn(places, "P12Slot").mockReturnValue(<Text>Sample slot</Text>);
  await render(form(store));
  await screen.findByText("Sample slot");
  expect(slot).toHaveBeenCalled();
  expect(screen.getAllByText(/^(Details|Sample slot|Job type)$/).slice(-3)).toEqual([
    screen.getAllByText("Details").at(-1),
    screen.getByText("Sample slot"),
    screen.getByText("Job type"),
  ]);
});

test("offline edits survive closing and keep the rest of the draft until Start over", async () => {
  // Noon in Wyoming. Late at night there is no time left today, and then Today is off.
  jest.useFakeTimers({ now: new Date("2027-01-04T19:00Z") });
  try {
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
  } finally {
    jest.useRealTimers();
  }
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

const typeIn = (label: string, value: string) =>
  fireEvent.changeText(screen.getByLabelText(label), value);
const button = (name: string) => screen.getByRole("button", { name });
const question = "You have an unfinished quest.";
function offer(store: Store) {
  return {
    accountId: store.accountId,
    requestId: "offer",
    draft: {
      ...newDraft(new Date()),
      title: "New fence",
      extraWorkId: "11111111-1111-4111-8111-111111111111",
    },
    onDismiss: jest.fn(),
  };
}

test("dismiss and Keep it leave the unfinished quest and its expiry alone", async () => {
  const store = await open("keep-new");
  const unfinished = { ...newDraft(new Date()), title: "Garden", jobPay: "4." };
  await newPostDraft(store).save(unfinished);
  const write = jest.spyOn(store, "write");
  const incoming = offer(store);
  await render(form(store, false, undefined, incoming));
  await screen.findByText(question);
  expect(screen.getByText("Keep it, or start this one?")).toBeVisible();
  expect(screen.queryByText("When")).toBeNull();
  await tap("Close");
  expect(incoming.onDismiss).toHaveBeenCalledTimes(1);
  await screen.unmount();
  await render(form(store, false, undefined, incoming));
  await screen.findByText(question);
  await tap("Keep it");
  expect(screen.getByDisplayValue("Garden")).toBeVisible();
  expect(button("Start over")).toBeVisible();
  expect(write).not.toHaveBeenCalled();
  expect(await newPostDraft(store).load()).toEqual(unfinished);
});

test("Start this one replaces only on a successful save and survives offline reopen", async () => {
  const store = await open("start-new");
  const slot = newPostDraft(store);
  const old = { ...newDraft(new Date()), title: "Garden" };
  await slot.save(old);
  const incoming = offer(store);
  await render(form(store, false, undefined, incoming));
  await screen.findByText(question);
  const write = jest.spyOn(store, "write");
  write.mockRejectedValueOnce(new Error("Error code 13: database or disk is full"));
  await tap("Start this one");
  expect(screen.getByText(words.phoneFull)).toBeVisible();
  expect(await slot.load()).toEqual(old);
  await tap("Start this one");
  expect(write).toHaveBeenCalledTimes(2);
  expect(screen.getByDisplayValue("New fence")).toBeVisible();
  expect(await slot.load()).toEqual(incoming.draft);
  await screen.unmount();
  await enter(store);
  expect(screen.getByDisplayValue("New fence")).toBeVisible();
  await tap("Start over");
  expect(await slot.load()).toBeNull();
});

test("new prefill needs its own account, then starts directly in an empty slot", async () => {
  const store = await open("new-owner");
  const incoming = offer(store);
  await render(form(store, false, undefined, incoming));
  expect(await screen.findByDisplayValue("New fence")).toBeVisible();
  expect(await newPostDraft(store).load()).toEqual(incoming.draft);
  await typeIn("What needs doing", "Edited");
  await screen.rerender(form(store, true, undefined, offer(store)));
  expect((await newPostDraft(store).load())?.title).toBe("Edited");
  const other = await open("new-other");
  const otherRead = jest.spyOn(other, "read");
  await screen.rerender(form(other, false, undefined, incoming));
  expect(otherRead).not.toHaveBeenCalled();
  expect(screen.queryByDisplayValue("New fence")).toBeNull();
  expect(await newPostDraft(other).load()).toBeNull();
});

test("prefilled edits leave the unfinished quest intact on offline reopen", async () => {
  const store = await open("prefill");
  const unfinished = {
    ...newDraft(new Date()),
    title: "Still writing",
    jobPay: "4.",
    place: saved,
  };
  await newPostDraft(store).save(unfinished);
  const write = jest.spyOn(store, "write");
  await render(form(store, false, prefill(store)));
  await screen.findByDisplayValue("Existing quest");
  expect(screen.queryByText("Start over")).toBeNull();
  await typeIn("What needs doing", "Changed locally");
  expect(screen.getByDisplayValue("Changed locally")).toBeVisible();
  await screen.unmount();
  expect(write).not.toHaveBeenCalled();
  await enter(store);
  expect(screen.getByDisplayValue("Still writing")).toBeVisible();
  expect(await newPostDraft(store).load()).toEqual(unfinished);
});

test("prefill belongs to just one account", async () => {
  const first = await open("prefill-owner");
  const existing = prefill(first);
  await render(form(first, false, existing));
  await screen.findByDisplayValue("Existing quest");
  const second = await open("prefill-other");
  await screen.rerender(form(second, false, existing));
  expect(screen.queryByText("When")).toBeNull();
  await screen.rerender(form(second));
  await screen.findByText("When");
  expect(screen.queryByDisplayValue("Existing quest")).toBeNull();
  expect(await newPostDraft(second).load()).toBeNull();
});

test("a late draft load cannot replace a prefilled quest or its edits", async () => {
  const store = await open("prefill-late");
  const { promise, resolve } = Promise.withResolvers<undefined>();
  jest.spyOn(store, "read").mockImplementationOnce(async () => {
    await promise;
    return [{ value: JSON.stringify({ ...newDraft(new Date()), title: "Late draft" }) }];
  });
  await render(form(store));
  await screen.rerender(form(store, false, prefill(store)));
  await screen.findByDisplayValue("Existing quest");
  await typeIn("Details", "Keep this edit");
  await act(async () => {
    resolve(undefined);
    await promise;
  });
  expect(screen.getByDisplayValue("Keep this edit")).toBeVisible();
  await screen.rerender(form(store, false, prefill(store, "Other quest")));
  await screen.findByDisplayValue("Other quest");
  expect(screen.queryByDisplayValue("Keep this edit")).toBeNull();
  expect(await newPostDraft(store).load()).toBeNull();
});

test("offline title suggestions follow edits until a manual choice, even after reopening", async () => {
  const store = await open("writer");
  await enter(store);
  expect(button("Paid job")).toBeSelected();
  expect(screen.queryByText("Childcare")).toBeNull();
  expect(screen.getByLabelText("What needs doing")).toHaveProp("maxLength", 80);
  expect(screen.getByLabelText("Details")).toHaveProp("maxLength", 2000);
  await typeIn("What needs doing", "Rake and bag the front yard");
  expect(button("Yard cleanup")).toBeSelected();
  await typeIn("Details", "Bring gloves");
  await screen.unmount();
  await enter(store);
  await typeIn("What needs doing", "Shovel snow");
  expect(button("Snow removal")).toBeSelected();
  await tap("More types");
  await tap("Childcare");
  await tap("Show fewer");
  expect(button("Childcare")).toBeSelected();
  await screen.unmount();
  await enter(store);
  await typeIn("What needs doing", "Fix the gate");
  expect(button("Childcare")).toBeSelected();
  expect(screen.getByDisplayValue("Bring gloves")).toBeVisible();
  await tap("Start over");
  expect(screen.queryByText("Childcare")).toBeNull();
  expect(screen.queryByDisplayValue("Bring gloves")).toBeNull();
});

test("blank title, empty search and keyword selection give feedback", async () => {
  await enter(await open("search"));
  await typeIn("What needs doing", "  ");
  await fireEvent(screen.getByLabelText("What needs doing"), "blur");
  expect(screen.getByText("Add a short title first")).toBeVisible();
  await fireEvent(screen.getByLabelText("Job type"), "blur");
  expect(screen.getByText("Pick a job type")).toBeVisible();
  await typeIn("Job type", "xyz");
  expect(screen.getByText("No job types match “xyz”. Try another word.")).toBeVisible();
  await typeIn("Job type", " Printer ");
  await tap("Tech help");
  expect(button("Tech help")).toBeSelected();
  expect(screen.queryByText("Pick a job type")).toBeNull();
});

test("pay steps respect both floors and the button cap, higher amounts can be typed", async () => {
  await enter(await open("steps"));
  expect(screen.getByDisplayValue("60")).toBeVisible();
  await tap("Decrease pay");
  expect(screen.getByDisplayValue("55")).toBeVisible();
  await typeIn("Whole dollars", "11");
  await tap("Decrease pay");
  expect(button("Decrease pay")).toBeDisabled();
  expect(screen.getByDisplayValue("10")).toBeVisible();
  await typeIn("Whole dollars", "1999");
  await tap("Increase pay");
  expect(screen.getByDisplayValue("2000")).toBeVisible();
  expect(button("Increase pay")).toBeDisabled();
  for (const invalid of ["", "9", "10.5", "100000", "1e3"]) {
    await typeIn("Whole dollars", invalid);
    expect(
      screen.getByText("Pay starts at $10 for a job, or $8 an hour, and goes up to $99,999."),
    ).toBeVisible();
  }
  await typeIn("Whole dollars", "99999");
  expect(
    screen.queryByText("Pay starts at $10 for a job, or $8 an hour, and goes up to $99,999."),
  ).toBeNull();
  expect(button("Increase pay")).toBeDisabled();
  await tap("By the hour");
  expect(screen.getByDisplayValue("20")).toBeVisible();
  await tap("Increase pay");
  expect(screen.getByDisplayValue("21")).toBeVisible();
  await typeIn("Whole dollars", "8");
  expect(button("Decrease pay")).toBeDisabled();
  await tap("By the job");
  expect(screen.getByDisplayValue("99999")).toBeVisible();
});

test("help hides pay and retains incomplete amounts offline for this account only", async () => {
  const store = await open("help");
  await enter(store);
  await typeIn("Whole dollars", "75");
  await tap("By the hour");
  await typeIn("Whole dollars", "");
  await tap("Help request");
  expect(screen.queryByLabelText("Whole dollars")).toBeNull();
  await screen.unmount();
  await enter(store);
  expect(button("Help request")).toBeSelected();
  await tap("Paid job");
  expect(button("By the hour")).toBeSelected();
  expect(
    screen.getByText("Pay starts at $10 for a job, or $8 an hour, and goes up to $99,999."),
  ).toBeVisible();
  await tap("By the job");
  expect(screen.getByDisplayValue("75")).toBeVisible();
  await screen.rerender(form(await open("another")));
  await screen.findByText("When");
  expect(screen.getByDisplayValue("60")).toBeVisible();
});

async function withJob(account: string) {
  const store = await open(account);
  await newPostDraft(store).save({
    ...newDraft(new Date()),
    title: "Rake leaves",
    jobType: "Yard cleanup",
    place: saved,
  });
  await enter(store);
  return store;
}

test("first come keeps a range offline but hides it when claiming is off", async () => {
  const store = await withJob("claim");
  expect(screen.getByText("Workers apply · One time · Everyone nearby")).toBeVisible();
  await tap("More options");
  await tap("First come, first served");
  expect(screen.getByRole("button", { name: "10 min" })).toBeSelected();
  await tap("30 min");
  await fireEvent.press(screen.getByLabelText("Workers can claim it on the way"));
  expect(screen.queryByText("First in line within")).toBeNull();
  await tap("Continue");
  expect(screen.getByText("Proof and offers")).toBeVisible();
  expect(screen.queryByText("Allow counter-offers")).toBeNull();
  await fireEvent.press(screen.getByLabelText("Written note when done"));
  await screen.unmount();
  await enter(store);
  await tap("More options");
  expect(screen.getByText("The first worker who gets there gets the job.")).toBeVisible();
  await fireEvent.press(screen.getByLabelText("Workers can claim it on the way"));
  expect(screen.getByRole("button", { name: "30 min" })).toBeSelected();
  await tap("Continue");
  expect(screen.getByLabelText("Written note when done")).not.toBeChecked();
  await tap("Back");
  await tap("Start over");
  expect(screen.getByText("When")).toBeVisible();
  expect(await newPostDraft(store).load()).toBeNull();
});

test("Help ignores incomplete pay and hides counters while Back preserves paid preferences", async () => {
  const store = await withJob("offers");
  await fireEvent.changeText(screen.getByLabelText("Whole dollars"), "");
  await tap("Continue");
  expect(screen.queryByText("Proof and offers")).toBeNull();
  await tap("Help request");
  await tap("Continue");
  expect(screen.getByText("Proof and offers")).toBeVisible();
  expect(screen.queryByText("Allow counter-offers")).toBeNull();
  await tap("Back");
  await tap("Paid job");
  await fireEvent.changeText(screen.getByLabelText("Whole dollars"), "80");
  await tap("Continue");
  expect(screen.getByLabelText("Allow counter-offers")).toBeChecked();
  await fireEvent.press(screen.getByLabelText("Allow counter-offers"));
  await fireEvent.press(screen.getByLabelText("Before + after photos"));
  expect((await newPostDraft(store).load())?.options).toMatchObject({
    counterOffersAllowed: false,
    proof: { photos: false, note: true },
  });
});

test("Continue needs a title, a type and a place", async () => {
  await enter(await open("empty"));
  await tap("Continue");
  expect(screen.getByText("Add a short title first")).toBeVisible();
  await fireEvent.changeText(screen.getByLabelText("What needs doing"), "Something");
  await tap("Continue");
  expect(screen.getByText("Pick a job type")).toBeVisible();
  await tap("Moving");
  await tap("Continue");
  expect(screen.getByRole("alert")).toHaveTextContent("Add the address");
  expect(screen.queryByText("Proof and offers")).toBeNull();
});

test("a restored job with a past start stays editable on step one", async () => {
  const store = await open("late");
  await newPostDraft(store).save({
    ...newDraft(new Date()),
    day: "2020-01-01",
    title: "Rake leaves",
    jobType: "Yard cleanup",
    place: saved,
  });
  await enter(store);
  await tap("Continue");
  expect(screen.getByText("That start time has passed. Pick a new one.")).toBeVisible();
  await tap("Tomorrow");
  await tap("Continue");
  expect(screen.getByText("Proof and offers")).toBeVisible();
});

async function preview() {
  await tap("Continue");
  await tap("Continue");
  expect(screen.getByText("Look good?")).toBeVisible();
  expect(screen.getByText("Rake leaves")).toBeVisible();
  expect(screen.queryByText(/123 Sample|42\.72|110\.93/)).toBeNull();
  expect(screen.queryByLabelText(/123 Sample/)).toBeNull();
}

test("final Post only opens the ID sheet and closing it keeps every answer", async () => {
  const store = await withJob("id-dismiss");
  await screen.unmount();
  const account = { accountId: store.accountId, isIdVerified: false };
  const opened = jest.fn();
  function WithSheet() {
    const [shown, setShown] = useState(false);
    const onVerifyId = () => {
      opened();
      setShown(true);
    };
    return withIdCheck(
      store,
      true,
      { account, onVerifyId },
      shown && (
        <Sheet
          isOpen
          title="Test sheet"
          onClose={() => {
            setShown(false);
          }}
        >
          {null}
        </Sheet>
      ),
    );
  }

  await render(<WithSheet />);
  await screen.findByText("When");
  await tap("By the hour");
  await typeIn("Whole dollars", "87");
  await tap("Continue");
  await fireEvent.press(screen.getByLabelText("Allow counter-offers"));
  await tap("Continue");
  const before = await newPostDraft(store).load();
  expect(before).toMatchObject({ hourPay: "87", options: { counterOffersAllowed: false } });
  expect(opened).not.toHaveBeenCalled();
  const write = jest.spyOn(store, "write");
  await tap("Post quest");
  expect(screen.getByText("Test sheet")).toBeVisible();
  await tap("Close");
  expect(screen.queryByText("Test sheet")).toBeNull();
  expect(screen.getByText("$87 per hour")).toBeVisible();
  expect(opened).toHaveBeenCalledTimes(1);
  expect(write).not.toHaveBeenCalled();
  expect(await countUnsent(store)).toBe(0);
  expect(await newPostDraft(store).load()).toEqual(before);
  await tap("Back");
  expect(screen.getByLabelText("Allow counter-offers")).not.toBeChecked();
  await tap("Back");
  expect(screen.getByDisplayValue("87")).toBeVisible();
});

test("final Post offline keeps Help local and reconnecting needs another tap", async () => {
  const store = await withJob("id-offline");
  const account = { accountId: store.accountId, isIdVerified: false };
  const onVerifyId = jest.fn();
  const view = (online: boolean) => withIdCheck(store, online, { account, onVerifyId });
  await screen.rerender(view(false));
  await tap("Help request");
  await preview();
  const before = await newPostDraft(store).load();
  await tap("Post help request");
  expect(screen.getByHintText(words.needsSignal)).toBeVisible();
  await screen.rerender(view(true));
  expect(screen.queryByHintText(words.needsSignal)).toBeNull();
  expect(onVerifyId).not.toHaveBeenCalled();
  expect(await countUnsent(store)).toBe(0);
  await tap("Post help request");
  expect(onVerifyId).toHaveBeenCalledTimes(1);
  expect(onVerifyId).toHaveBeenCalledWith();
  expect(await countUnsent(store)).toBe(0);
  await screen.unmount();
  await enter(store);
  expect(await newPostDraft(store).load()).toEqual(before);
  await preview();
  expect(screen.getByText("Lend a hand")).toBeVisible();
});

test("final Post waits while the phone doesn’t know whose ID check this is", async () => {
  const store = await withJob("id-change");
  const onVerifyId = jest.fn();
  const current = { accountId: store.accountId, isIdVerified: false };
  const view = (account: typeof current | null) =>
    withIdCheck(store, true, { account, onVerifyId });
  await screen.rerender(view(current));
  await preview();
  expect(screen.getByRole("button", { name: "Post quest" })).toBeEnabled();
  // Nobody is posted for before the phone knows whose check this is.
  for (const account of [null, { ...current, accountId: "other", isIdVerified: true }]) {
    await screen.rerender(view(account));
    expect(screen.getByRole("button", { name: "Post quest" })).toBeDisabled();
  }
  await screen.rerender(withIdCheck(store, false, { account: null, onVerifyId }));
  await tap("Post quest");
  expect(screen.getByHintText(words.needsSignal)).toBeVisible();
  expect(onVerifyId).not.toHaveBeenCalled();
  expect(send).not.toHaveBeenCalled();
});

test("a checked person posts with no signal, once, and hears why it failed", async () => {
  const store = await withJob("post-checked");
  const account = { accountId: store.accountId, isIdVerified: true };
  await screen.rerender(withIdCheck(store, false, { account, onVerifyId: jest.fn() }));
  await preview();
  const answer = Promise.withResolvers<string | null>();
  send.mockReturnValueOnce(answer.promise);
  await tap("Post quest");
  expect(screen.getByRole("button", { name: words.sending })).toBeDisabled();
  expect(screen.getByRole("button", { name: "Back" })).toBeDisabled();
  await act(async () => {
    answer.resolve(words.phoneFull);
    await answer.promise;
  });
  expect(screen.getByRole("alert")).toHaveTextContent(words.phoneFull);
  await tap("Post quest");
  expect(send).toHaveBeenCalledTimes(2);
  // The same key each time, so the server makes one quest.
  expect(send.mock.calls[0]?.[0]).toEqual(send.mock.calls[1]?.[0]);
  expect(screen.getByRole("button", { name: words.sending })).toBeDisabled();
});

test("the post goes out by itself once the ID check passes, unless they went back", async () => {
  const store = await withJob("post-after-check");
  const onVerifyId = jest.fn();
  const view = (isIdVerified: boolean) =>
    withIdCheck(store, true, { account: { accountId: store.accountId, isIdVerified }, onVerifyId });
  await screen.rerender(view(false));
  await preview();
  await tap("Post quest");
  await tap("Back");
  await screen.rerender(view(true));
  expect(send).not.toHaveBeenCalled();
  await screen.rerender(view(false));
  await tap("Continue");
  await tap("Post quest");
  expect(send).not.toHaveBeenCalled();
  await screen.rerender(view(true));
  expect(send).toHaveBeenCalledTimes(1);
  expect(send.mock.calls[0]?.[0].title).toBe("Rake leaves");
});

test("a start that passed while they wrote goes back to step 1 before anything is sent", async () => {
  const store = await withJob("post-late");
  const account = { accountId: store.accountId, isIdVerified: true };
  await screen.rerender(withIdCheck(store, true, { account, onVerifyId: jest.fn() }));
  await preview();
  const now = jest.spyOn(Date, "now").mockReturnValue(Date.now() + 90 * 86_400_000);
  await tap("Post quest");
  now.mockRestore();
  expect(send).not.toHaveBeenCalled();
  expect(screen.getByLabelText("Step 1 of 3, Details")).toBeVisible();
  expect(screen.getAllByText("That start time has passed. Pick a new one.")).not.toHaveLength(0);
  expect(screen.getByDisplayValue("Rake leaves")).toBeVisible();
});

test("an edit saves without the ID check, needs a signal, and keeps a time that passed", async () => {
  const store = await open("id-prefill");
  const accountId = store.accountId;
  const onVerifyId = jest.fn();
  const props = {
    online: true,
    idCheck: { account: { accountId, isIdVerified: false }, onVerifyId },
  };
  const existing = prefill(store, "Rake leaves");
  Object.assign(existing.draft, { jobType: "Yard cleanup", place: saved, day: "2020-01-01" });
  await render(postView(store, { ...props, existing }));
  expect(await screen.findByText("Edit quest")).toBeVisible();
  await preview();
  expect(screen.queryByText("Post quest")).toBeNull();
  await screen.rerender(postView(store, { ...props, online: false, existing }));
  await tap("Save changes");
  expect(screen.getByHintText(words.needsSignal)).toBeVisible();
  expect(send).not.toHaveBeenCalled();
  await screen.rerender(postView(store, { ...props, existing }));
  await tap("Save changes");
  expect(send).toHaveBeenCalledTimes(1);
  expect(onVerifyId).not.toHaveBeenCalled();
  const incoming = offer(store);
  Object.assign(incoming.draft, existing.draft, { day: newDraft(new Date()).day });
  await screen.rerender(postView(store, { ...props, incoming }));
  await screen.findByText("When");
  await preview();
  await tap("Post quest");
  expect(onVerifyId).toHaveBeenCalledTimes(1);
  expect(await countUnsent(store)).toBe(0);
});

test("reopening Help offline keeps the paid draft preferences private", async () => {
  const store = await withJob("help-review");
  await tap("By the hour");
  await fireEvent.changeText(screen.getByLabelText("Whole dollars"), "87");
  await preview();
  expect(screen.getByText("$87 per hour")).toBeVisible();
  expect(screen.getByText("Counter-offers on")).toBeVisible();
  await tap("Back");
  await tap("Back");
  await tap("Help request");
  await screen.unmount();
  await enter(store);
  await preview();
  expect(screen.getByText("Lend a hand")).toBeVisible();
  expect(screen.getByText(/Help requests are free and unpaid/)).toBeVisible();
  expect(screen.queryAllByText(/\$|per hour|per job|counter|hold|you pay|fee|87/i)).toHaveLength(0);
  await tap("Back");
  await tap("Back");
  await tap("Paid job");
  expect(screen.getByDisplayValue("87")).toBeVisible();
});

test("paid first come previews the active claim rule without counters", async () => {
  await withJob("first-review");
  await tap("More options");
  await tap("First come, first served");
  await tap("30 min");
  await preview();
  expect(screen.getByText("$60 per job")).toBeVisible();
  expect(screen.getByText("First in line within 30 min")).toBeVisible();
  expect(screen.queryByText(/counter/i)).toBeNull();
  expect(
    screen.getByText(/^Workers pay a flat 10% fee .*Stripe.*about 7% for Questing/),
  ).toBeVisible();
});

test("paid apply respects disabled offers and proof on review and Back", async () => {
  await withJob("apply-review");
  await tap("Continue");
  await fireEvent.press(screen.getByLabelText("Allow counter-offers"));
  await fireEvent.press(screen.getByLabelText("Written note when done"));
  await tap("Continue");
  expect(screen.getByText("Workers apply · you pick")).toBeVisible();
  expect(screen.queryByText(/counter|written note/i)).toBeNull();
  expect(screen.getByText("Before + after photos")).toBeVisible();
  await tap("Back");
  expect(screen.getByLabelText("Allow counter-offers")).not.toBeChecked();
  await fireEvent.press(screen.getByLabelText("Allow counter-offers"));
  await tap("Continue");
  expect(screen.getByText("Counter-offers on")).toBeVisible();
  await tap("Back");
  await tap("Back");
  await tap("Start over");
  expect(screen.getByLabelText("Step 1 of 3, Details")).toBeVisible();
});

test("business forces counters only for paid apply, even with a saved off preference", async () => {
  const draft = newDraft(new Date());
  draft.options.counterOffersAllowed = false;
  const card = (answers: typeof draft) => (
    <ThemeProvider>
      <Preview draft={answers} jobType="Childcare" business />
    </ThemeProvider>
  );
  await render(card(draft));
  expect(screen.getByText("Counter-offers on")).toBeVisible();
  expect(screen.getByText("Background check needed")).toBeVisible();
  await screen.rerender(card({ ...draft, hiringMode: "first_come" }));
  expect(screen.queryByText(/counter/i)).toBeNull();
  await screen.rerender(card({ ...draft, kind: "help" }));
  expect(screen.queryByText(/counter|per job/i)).toBeNull();
  expect(draft.options.counterOffersAllowed).toBe(false);
});

const favorite = {
  kind: "favorites_first",
  workerId: "22222222-2222-4222-8222-222222222222",
  headStartHours: 24,
};

test("legacy drafts keep their answers and the one-time nearby defaults offline", async () => {
  const store = await open("legacy-defaults");
  const { audience, repeats, ...legacy } = newDraft(new Date());
  expect(audience).toEqual({ kind: "everyone" });
  expect(repeats).toBeNull();
  await keep(store, "posting.draft", { ...legacy, title: "Garden" }, 7);
  await render(form(store));
  await screen.findByDisplayValue("Garden");
  expect(screen.getByText("Workers apply · One time · Everyone nearby")).toBeVisible();
  await tap("More options");
  expect(screen.queryByText(/Favorites first|Make them your regular|Repeats/)).toBeNull();
  await tap("First come, first served");
  expect(await newPostDraft(store).load()).toMatchObject({
    title: "Garden",
    hiringMode: "first_come",
    audience: { kind: "everyone" },
    repeats: null,
  });
});

test.each([
  { audience: favorite },
  { repeats: "monthly" },
  {
    audience: { kind: "regulars", workerIds: [favorite.workerId], responseHours: 24 },
    repeats: "weekly",
  },
])("an unsupported saved choice blocks automatic replacement: %j", async (choice) => {
  const store = await open("unsupported-choice");
  await keep(store, "posting.draft", { ...newDraft(new Date()), ...choice }, 7);
  const write = jest.spyOn(store, "write");
  await render(form(store, false, undefined, offer(store)));
  await screen.findByText("Try again");
  await tap("Try again");
  await screen.findByText("Try again");
  expect(screen.queryByText(question)).toBeNull();
  expect(write).not.toHaveBeenCalled();
});

test("an existing favorite-only head start never displays as everyone nearby", async () => {
  const store = await open("directed-edit");
  const existing = prefill(store);
  Object.assign(existing.draft, { audience: favorite });
  await render(form(store, false, existing));
  expect(screen.queryByText(/Everyone nearby/)).toBeNull();
  expect(screen.getByRole("alert")).toBeVisible();
});

test("starting a directed prefill cannot overwrite an unfinished post", async () => {
  const store = await open("directed-start");
  const old = { ...newDraft(new Date()), title: "Garden" };
  await newPostDraft(store).save(old);
  const incoming = offer(store);
  Object.assign(incoming.draft, { audience: favorite });
  await render(form(store, false, undefined, incoming));
  await screen.findByText(question);
  await tap("Start this one");
  expect(await newPostDraft(store).load()).toEqual(old);
  expect(screen.getByText(words.actionFailed)).toBeVisible();
  await tap("Keep it");
  expect(screen.getByDisplayValue("Garden")).toBeVisible();
});

test("offline prefill keeps Back edits and previews only the active paid or Help choices", async () => {
  const store = await open("prefill-review");
  const slot = newPostDraft(store);
  const incoming = offer(store);
  const { draft } = incoming;
  draft.title = "Rake leaves";
  draft.jobType = "Yard cleanup";
  draft.place = saved;
  draft.options.materials = "worker_buys";
  await render(form(store, false, undefined, incoming));
  await screen.findByText("When");
  await preview();
  expect(screen.getByText("Worker buys · I pay back")).toBeVisible();
  expect(screen.getByText("Own materials OK")).toBeVisible();

  await tap("Back");
  await fireEvent.press(screen.getByLabelText("No materials needed"));
  await fireEvent.press(screen.getByLabelText("Allow counter-offers"));
  await tap("Back");
  await tap("By the hour");
  await typeIn("Whole dollars", "93");
  async function checkPaid() {
    await preview();
    expect(screen.getByText("$93 per hour")).toBeVisible();
    expect(screen.queryAllByText(/per job|counter|materials|pay back/i)).toHaveLength(0);
  }
  await checkPaid();
  await screen.unmount();
  const paid = {
    ...draft,
    payUnit: "hour",
    hourPay: "93",
    options: { ...draft.options, materials: "none", counterOffersAllowed: false },
  };
  expect(await slot.load()).toEqual(paid);
  await enter(store);
  await checkPaid();

  await tap("Back");
  await fireEvent.press(screen.getByLabelText("Allow counter-offers"));
  await tap("Back");
  await tap("Help request");
  await tap("More options");
  await tap("First come, first served");
  await fireEvent.press(screen.getByLabelText("Workers can claim it on the way"));
  async function checkHelp() {
    await preview();
    expect(screen.getByText("Lend a hand")).toBeVisible();
    expect(screen.getByText("First worker there gets it")).toBeVisible();
    expect(
      screen.queryAllByText(
        /\$|93|per hour|per job|counter|hold|fee|pay back|within|workers apply/i,
      ),
    ).toHaveLength(0);
  }
  await checkHelp();
  await screen.unmount();
  expect(await slot.load()).toEqual({
    ...paid,
    kind: "help",
    options: { ...paid.options, counterOffersAllowed: true },
    hiringMode: "first_come",
    allowClaims: false,
  });
  await enter(store);
  await checkHelp();
});

test("repeat summary follows the job day across midnight and clears for One time", async () => {
  jest.useFakeTimers({ now: new Date("2027-01-01T06:59Z") });
  try {
    jest.spyOn(reach, "postingFeatures").mockReturnValue({ favorites: false, regulars: true });
    await enter(await open("repeat-midnight"));
    await tap("More options");
    expect(screen.queryByText(/Skip a visit/)).toBeNull();
    await tap("Every week");
    expect(
      screen.getByText("Every week on Fridays, starting tomorrow. Skip a visit or end it anytime."),
    ).toBeVisible();
    await act(async () => {
      await jest.advanceTimersByTimeAsync(60_000);
    });
    expect(screen.getByText(/Every week on Fridays, starting today\./)).toBeVisible();
    await tap("Tomorrow");
    await tap("Every 2 weeks");
    expect(screen.getByText(/Every 2 weeks on Saturdays, starting tomorrow\./)).toBeVisible();
    await tap("One time");
    expect(screen.queryByText(/Skip a visit/)).toBeNull();
  } finally {
    jest.useRealTimers();
  }
});

test("the monthly summary keeps the calendar date when the form reopens offline", async () => {
  jest.useFakeTimers({ now: new Date("2028-01-31T18:00Z") });
  try {
    jest.spyOn(reach, "postingFeatures").mockReturnValue({ favorites: false, regulars: true });
    const store = await open("repeat-calendar");
    await enter(store);
    await tap("More options");
    await tap("Every month");
    expect(screen.getByText(/Every month on the same day, starting tomorrow\./)).toBeVisible();
    await tap("Pick a date");
    await tap("Next month");
    await tap("Tue, Feb 29");
    await screen.unmount();
    await enter(store);
    expect(screen.queryByText(/Skip a visit/)).toBeNull();
    await tap("More options");
    expect(screen.getByText(/Every month on the same day, starting Tue, Feb 29\./)).toBeVisible();
  } finally {
    jest.useRealTimers();
  }
});

test("group favorites and repeat choices survive offline reopening without exposing the head start", async () => {
  const gates = jest
    .spyOn(reach, "postingFeatures")
    .mockReturnValue({ favorites: true, regulars: true });
  const store = await withJob("group-repeat");
  const slot = newPostDraft(store);
  await tap("More options");
  await tap("Favorites first");
  expect(screen.getByRole("button", { name: "1 day", selected: true })).toBeVisible();
  for (const [label, hours] of [
    ["1 hour", 1],
    ["1 week", 168],
    ["3 days", 72],
  ] as const) {
    await tap(label);
    expect((await slot.load())?.audience).toEqual({
      kind: "favorites_first",
      workerId: null,
      headStartHours: hours,
    });
  }
  await tap("Favorites first");
  await tap("Every week");
  expect((await slot.load())?.repeats).toBe("weekly");
  await tap("Every month");
  expect((await slot.load())?.repeats).toBe("monthly");
  await tap("Every 2 weeks");
  await screen.unmount();
  gates.mockReturnValue({ favorites: false, regulars: true });
  await render(form(store));
  await screen.findByText("Try again");
  await screen.unmount();
  gates.mockReturnValue({ favorites: true, regulars: true });
  await enter(store);
  expect(screen.getByText("Workers apply · Every 2 weeks · Favorites first")).toBeVisible();
  await tap("More options");
  expect(screen.getByRole("button", { name: "3 days", selected: true })).toBeVisible();
  await preview();
  expect(screen.getByText("Every 2 weeks")).toBeVisible();
  expect(screen.queryByText(/Favorites first|Head start|3 days/)).toBeNull();
  await tap("Back");
  await tap("Back");
  await tap("More options");
  await tap("One time");
  await tap("Everyone nearby");
  expect(screen.queryByText("Head start")).toBeNull();
  gates.mockRestore();
  expect(await slot.load()).toMatchObject({ audience: { kind: "everyone" }, repeats: null });
});

test.each([true, false])(
  "independent group and repeat gates (favorites: %s)",
  async (favorites) => {
    jest.spyOn(reach, "postingFeatures").mockReturnValue({ favorites, regulars: !favorites });
    await withJob("single-gate");
    await tap("More options");
    expect(Boolean(screen.queryByText("Who gets it"))).toBe(favorites);
    expect(Boolean(screen.queryByText("Repeats"))).toBe(!favorites);
    expect(screen.queryByText("Make them your regular")).toBeNull();
  },
);

test.each([favorite, { ...favorite, workerId: null, headStartHours: 2 }])(
  "group favorites still reject an unsupported prefill %j",
  async (audience) => {
    jest.spyOn(reach, "postingFeatures").mockReturnValue({ favorites: true, regulars: true });
    const store = await open("unsupported-group");
    const old = { ...newDraft(new Date()), title: "Garden" };
    const slot = newPostDraft(store);
    await slot.save(old);
    const incoming = offer(store);
    Object.assign(incoming.draft, { audience });
    await render(form(store, false, undefined, incoming));
    await screen.findByText(question);
    await tap("Start this one");
    expect(screen.getByText(words.actionFailed)).toBeVisible();
    expect(await slot.load()).toEqual(old);
  },
);

const samples = [
  { id: favorite.workerId, name: "Alex" },
  { id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", name: "Bo" },
  { id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb", name: "Cam" },
] as const;

function enableSamples() {
  jest.spyOn(reach, "postingFeatures").mockReturnValue({ favorites: true, regulars: true });
  return jest.spyOn(reach, "postingPeople").mockReturnValue(samples);
}

test("one favorite keeps the head start offline and missing choices block reopening", async () => {
  const list = enableSamples();
  const store = await withJob("one-favorite");
  const slot = newPostDraft(store);
  await tap("More options");
  await tap("Favorites first");
  await tap("1 week");
  await tap("Alex");
  await screen.unmount();
  list.mockReturnValue([]);
  await render(form(store));
  await screen.findByText("Try again");
  await screen.unmount();
  list.mockReturnValue(samples);
  await enter(store);
  await tap("More options");
  expect(screen.getByRole("button", { name: "Alex", selected: true })).toBeVisible();
  expect((await slot.load())?.audience).toEqual({ ...favorite, headStartHours: 168 });
  await tap("All favorites");
  expect((await slot.load())?.audience).toEqual({
    ...favorite,
    workerId: null,
    headStartHours: 168,
  });
});

test("weekly regulars keep their order until a one-time audience is confirmed offline", async () => {
  enableSamples();
  const store = await withJob("ordered");
  const slot = newPostDraft(store);
  await tap("More options");
  await tap("Make them your regular");
  expect(screen.queryByText("Save regulars")).toBeNull();
  await tap("Cam");
  await tap("Alex");
  await tap("Bo");
  await tap("Save regulars");
  await tap("12 hours");
  const expected = {
    audience: {
      kind: "regulars",
      workerIds: [samples[2].id, favorite.workerId, samples[1].id],
      responseHours: 12,
    },
    repeats: "weekly",
  };
  expect(await slot.load()).toMatchObject(expected);
  await tap("Make them your regular");
  await tap("Cam · Primary");
  await tap("Cam");
  await tap("Cancel");
  await tap("One time");
  await tap("Cancel");
  await screen.unmount();
  await enter(store);
  expect(await slot.load()).toMatchObject(expected);
  await tap("More options");
  expect(screen.getByText("Cam → Alex → Bo")).toBeVisible();
  await preview();
  expect(screen.queryByText(/Alex|Cam|Bo\b/)).toBeNull();
  await tap("Back");
  await tap("Back");
  await tap("More options");
  await tap("One time");
  expect(await slot.load()).toMatchObject(expected);
  await tap("Switch to Favorites first");
  await screen.unmount();
  await enter(store);
  expect(await slot.load()).toMatchObject({
    audience: { ...favorite, workerId: null },
    repeats: null,
  });
  expect(screen.getByText("Workers apply · One time · Favorites first")).toBeVisible();
});

test("duplicate regulars and missing repeats cannot replace an unfinished draft", async () => {
  enableSamples();
  const store = await open("bad-order");
  const slot = newPostDraft(store);
  const old = { ...newDraft(new Date()), title: "Garden" };
  await slot.save(old);
  const workerId = samples[1].id;
  for (const workerIds of [[workerId, workerId], [workerId, workerId.toUpperCase()], [workerId]]) {
    const invalid = offer(store);
    Object.assign(invalid.draft, {
      audience: { kind: "regulars", workerIds, responseHours: 24 },
      repeats: workerIds.length === 1 ? null : "weekly",
    });
    await render(form(store, false, undefined, invalid));
    await screen.findByText(question);
    await tap("Start this one");
    expect(screen.getByText(words.actionFailed)).toBeVisible();
    expect(await slot.load()).toEqual(old);
    await screen.unmount();
  }
});

test("without favorites One time keeps regulars private even after closing the sheet", async () => {
  const list = enableSamples();
  jest.mocked(reach.postingFeatures).mockReturnValue({ favorites: false, regulars: true });
  const store = await withJob("just-regulars");
  await tap("More options");
  await tap("Every month");
  await tap("Make them your regular");
  await tap("Bo");
  await tap("Save regulars");
  await tap("One time");
  expect(screen.queryByText("Switch to Favorites first")).toBeNull();
  await tap("Close");
  await screen.unmount();
  list.mockReturnValue([]);
  await render(form(store));
  await screen.findByText("Try again");
  await screen.unmount();
  list.mockReturnValue(samples);
  await enter(store);
  expect(await newPostDraft(store).load()).toMatchObject({
    repeats: "monthly",
    audience: { kind: "regulars", workerIds: [samples[1].id], responseHours: 24 },
  });
});

function closable(store: Store, onClose: () => void, existing?: ReturnType<typeof prefill>) {
  return postView(store, {
    online: false,
    onClose,
    existing,
  });
}

test("Close hands back the offline form and reopening restores until Start over", async () => {
  const store = await open("close-offline");
  const close = jest.fn();
  await enter(store);
  expect(screen.queryByRole("button", { name: "Close" })).toBeNull();
  await screen.rerender(closable(store, close));
  await tap("Starts 30 minutes later");
  await tap("Close");
  expect(close).toHaveBeenCalledTimes(1);
  await screen.unmount();
  const write = jest.spyOn(store, "write");
  await render(closable(store, close));
  await screen.findByText("9:30 AM");
  await tap("Close");
  expect(write).not.toHaveBeenCalled();
  await screen.unmount();
  await render(closable(store, close));
  await screen.findByText("Start over");
  await tap("Start over");
  await tap("Close");
  expect(close).toHaveBeenCalledTimes(3);
  expect(await newPostDraft(store).load()).toBeNull();
  expect(await countUnsent(store)).toBe(0);
});

test.each([true, false])("Close waits for a pending save, newer edit: %s", async (edit) => {
  const store = await open("close-pending-" + String(edit));
  const close = jest.fn();
  await render(closable(store, close));
  await screen.findByText("When");
  await screen.findByRole("button", { name: "Close" });
  const pending = Promise.withResolvers<undefined>();
  const write = store.write.bind(store);
  jest.spyOn(store, "write").mockImplementationOnce((run) =>
    write(async (tx) => {
      await pending.promise;
      return run(tx);
    }),
  );
  await tap("Starts 30 minutes later");
  try {
    await tap("Close");
    await tap("Close");
    expect(close).not.toHaveBeenCalled();
    if (edit) await tap("Starts 30 minutes later");
  } finally {
    pending.resolve(undefined);
  }
  await act(async () => {
    await newPostDraft(store).load();
  });
  if (edit) {
    expect(close).not.toHaveBeenCalled();
    await tap("Close");
  }
  expect(close).toHaveBeenCalledTimes(1);
  expect((await newPostDraft(store).load())?.start).toBe(edit ? 600 : 570);
});

test("Close stays open on failed writes and retry saves the visible answers", async () => {
  const store = await open("close-full");
  const close = jest.fn();
  await render(closable(store, close));
  await screen.findByText("When");
  const full = new Error("Error code 13: database or disk is full");
  jest.spyOn(store, "write").mockRejectedValueOnce(full).mockRejectedValueOnce(full);
  await tap("Starts 30 minutes later");
  await tap("Close");
  expect(close).not.toHaveBeenCalled();
  expect(screen.getByText(words.phoneFull)).toBeVisible();
  expect(screen.getByText("9:30 AM")).toBeVisible();
  await tap("Close");
  expect(close).toHaveBeenCalledTimes(1);
  expect((await newPostDraft(store).load())?.start).toBe(570);
});

test("closing an edit leaves the new post alone", async () => {
  const store = await open("close-edit");
  const close = jest.fn();
  await newPostDraft(store).save({ ...newDraft(new Date()), title: "Untouched" });
  await render(closable(store, close, prefill(store)));
  await screen.findByText("When");
  await tap("Starts 30 minutes later");
  await tap("Close");
  expect(close).toHaveBeenCalledTimes(1);
  expect((await newPostDraft(store).load())?.title).toBe("Untouched");
});
