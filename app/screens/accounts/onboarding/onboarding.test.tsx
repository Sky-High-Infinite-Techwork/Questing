import { finishOnboarding as contract } from "@questing/shared/actions/accounts";
import { act, fireEvent, render, screen } from "@testing-library/react-native";
import { Directory, File, Paths } from "expo-file-system";
import { AccessibilityInfo, Platform } from "react-native";

import { ThemeProvider } from "../../../theme/theme";
import { CHECK, outlines } from "../../../ui/testing";
import type { FinishOnboarding } from "../signup/account-actions";
import { Onboarding } from "./onboarding";

const mockPickContact = jest.fn<Promise<unknown>, []>();
const mockLoadPicker = jest.fn(() => ({ presentContactPickerAsync: mockPickContact }));
jest.mock("expo", () => {
  const expo = jest.requireActual<typeof import("expo")>("expo");
  return {
    ...expo,
    requireNativeModule: (name: string) =>
      name === "ExpoContacts" ? mockLoadPicker() : expo.requireNativeModule<unknown>(name),
  };
});
jest.mock("expo-file-system", () => jest.requireActual<object>("../../../store/fake-files"));
jest.mock("@expo-google-fonts/national-park/useFonts", () => ({ useFonts: () => [true, null] }));
jest.mock(
  "react-native-safe-area-context",
  () => jest.requireActual<{ default: object }>("react-native-safe-area-context/jest/mock").default,
);

const saved = { ok: true, data: { accountId: "0b7f8a52-6f0e-4b8e-9a35-0a4c5a1f2d10" } } as const;

beforeEach(() => {
  jest.useFakeTimers();
  jest.spyOn(AccessibilityInfo, "isReduceMotionEnabled").mockResolvedValue(true);
});

afterEach(() => {
  jest.restoreAllMocks();
  jest.useRealTimers();
});

const tap = (name: string) => fireEvent.press(screen.getByRole("button", { name }));
const pick = (name: string) => fireEvent.press(screen.getByRole("radio", { name }));
const toggle = (name: string) => fireEvent.press(screen.getByRole("checkbox", { name }));
const type = (label: string, typed: string) =>
  fireEvent.changeText(screen.getByLabelText(label), typed);
const title = (name: string) => screen.getByRole("header", { name });

async function open(firstName = "Rowan") {
  const finishOnboarding = jest.fn<ReturnType<FinishOnboarding>, Parameters<FinishOnboarding>>(() =>
    Promise.resolve(saved),
  );
  const ask = {
    location: jest.fn(() => Promise.resolve(true)),
    notifications: jest.fn(() => Promise.resolve(true)),
  };
  const onStart = jest.fn();
  await render(
    <ThemeProvider>
      <Onboarding
        joinWaitlist={jest.fn()}
        finishOnboarding={finishOnboarding}
        ask={ask}
        firstName={firstName}
        onStart={onStart}
      />
    </ThemeProvider>,
  );
  return { finishOnboarding, ask, onStart };
}

async function promiseAll() {
  for (const box of screen.getAllByRole("checkbox")) await fireEvent.press(box);
  await tap("Continue");
}

/** Someone who only posts, up to the permissions. */
async function openPermissions() {
  const opened = await open();
  await pick("Afton");
  await tap("Continue");
  await toggle("Post quests");
  await tap("Continue");
  await tap("Skip for now");
  await promiseAll();
  expect(title("Two quick permissions")).toBeVisible();
  return opened;
}

test("a person who answers everything is saved once and starts exploring", async () => {
  const { finishOnboarding, onStart } = await open();
  await pick("Thayne");
  await tap("More distance");
  await tap("Continue");
  await toggle("Find work");
  await toggle("Firewood");
  await tap("Continue");
  await type("Name", " Maria Ellis ");
  await type("Phone", "3075550142");
  await pick("Parent");
  await tap("Continue");
  await promiseAll();
  await pick("Allow, Location");
  await pick("Not now, Notifications");
  expect(finishOnboarding).not.toHaveBeenCalled();
  await tap("Continue");
  expect(finishOnboarding).toHaveBeenCalledTimes(1);
  const sent = finishOnboarding.mock.lastCall?.[0];
  expect(sent).toEqual({
    town: "Thayne",
    travelRadiusMiles: 30,
    findsWork: true,
    postsQuests: false,
    jobTypes: ["Firewood"],
    emergencyContact: { name: "Maria Ellis", phone: "3075550142", relationship: "Parent" },
    promiseAccepted: true,
  });
  expect(contract.input.safeParse(sent).success).toBe(true);
  expect(title("You’re all set, Rowan")).toBeVisible();
  for (const line of ["Thayne, WY · 30 mi", "1 kind of work", "Maria Ellis · emergency contact"]) {
    expect(screen.getByText(line)).toBeVisible();
  }
  await tap("Start exploring");
  expect(onStart).toHaveBeenCalledTimes(1);
});

test("what was left for later is listed at the end", async () => {
  const { finishOnboarding } = await openPermissions();
  await pick("Not now, Location");
  await pick("Not now, Notifications");
  await tap("Continue");
  expect(finishOnboarding.mock.lastCall?.[0].emergencyContact).toBeNull();
  expect(screen.getByText("Posting quests")).toBeVisible();
  expect(screen.getByText("Add an emergency contact in Settings")).toBeVisible();
});

test("answers survive going back, and dropped ones are not sent", async () => {
  const { finishOnboarding } = await open();
  await pick("Alpine");
  await tap("Continue");
  await toggle("Find work");
  await toggle("Painting");
  await tap("Back");
  expect(screen.getByRole("radio", { name: "Alpine" })).toBeChecked();
  await tap("Continue");
  expect(screen.getByRole("checkbox", { name: "Painting" })).toBeChecked();
  await toggle("Find work");
  await toggle("Post quests");
  await tap("Continue");
  await type("Name", "Maria");
  await type("Phone", "3075550142");
  await pick("Friend");
  await tap("Skip for now");
  await promiseAll();
  await pick("Allow, Location");
  await tap("Back");
  expect(screen.getByRole("checkbox", { name: "I’m 18 or older" })).toBeChecked();
  await tap("Continue");
  expect(screen.getByRole("radio", { name: "Allow, Location" })).toBeChecked();
  await pick("Not now, Notifications");
  await tap("Continue");
  expect(finishOnboarding).toHaveBeenCalledWith(
    expect.objectContaining({ findsWork: false, jobTypes: [], emergencyContact: null }),
  );
});

test("the steps count to 7, with no ID step, going on and going back", async () => {
  await open();
  const at = (words: string) => {
    expect(screen.getByText(words)).toBeVisible();
  };
  at("Step 3 of 7");
  await pick("Afton");
  await tap("Continue");
  at("Step 4 of 7");
  await toggle("Post quests");
  await tap("Continue");
  at("Step 5 of 7");
  expect(title("Emergency contact")).toBeVisible();
  await tap("Back");
  expect(title("What brings you here?")).toBeVisible();
  await tap("Continue");
  await tap("Skip for now");
  at("Step 6 of 7");
  await promiseAll();
  at("Step 7 of 7");
});

test("a far distance is saved, and shows with its comma at the end", async () => {
  const { finishOnboarding } = await open(" ");
  await pick("Afton");
  await type("How far you will go, in miles", "1250");
  await tap("Continue");
  await toggle("Post quests");
  await tap("Continue");
  await tap("Skip for now");
  await promiseAll();
  await pick("Not now, Location");
  await pick("Not now, Notifications");
  await tap("Continue");
  expect(finishOnboarding.mock.lastCall?.[0].travelRadiusMiles).toBe(1250);
  expect(screen.getByText("Afton, WY · 1,250 mi")).toBeVisible();
  expect(title("You’re all set, there")).toBeVisible();
});

test("all five promises have to be checked", async () => {
  await open();
  await pick("Afton");
  await tap("Continue");
  await toggle("Post quests");
  await tap("Continue");
  await tap("Skip for now");
  expect(screen.getAllByRole("checkbox")).toHaveLength(5);
  for (const promise of screen.getAllByRole("checkbox").slice(0, 4)) {
    await fireEvent.press(promise);
  }
  await tap("Continue");
  expect(screen.getByText("Check each one to continue")).toBeVisible();
  expect(title("The Questing promise")).toBeVisible();
});

test("the phone is only asked after Allow, and its no counts as not now", async () => {
  const { ask, finishOnboarding } = await openPermissions();
  ask.location.mockResolvedValueOnce(false);
  await pick("Not now, Notifications");
  expect(ask.notifications).not.toHaveBeenCalled();
  await tap("Continue");
  expect(screen.getByText("Choose Allow or Not now for each")).toBeVisible();
  expect(finishOnboarding).not.toHaveBeenCalled();
  await pick("Allow, Location");
  expect(ask.location).toHaveBeenCalledTimes(1);
  expect(screen.getByRole("radio", { name: "Not now, Location" })).toBeChecked();
});

test("only the picked answer has a check, so it shows without color", async () => {
  await openPermissions();
  const all = ["Location", "Notifications"].flatMap((what) => [
    `Allow, ${what}`,
    `Not now, ${what}`,
  ]);
  const checked = () => all.filter((name) => outlines("radio", name).includes(CHECK));
  expect(checked()).toEqual([]);
  await pick("Allow, Location");
  expect(checked()).toEqual(["Allow, Location"]);
  await pick("Not now, Notifications");
  expect(checked()).toEqual(["Allow, Location", "Not now, Notifications"]);
  await pick("Not now, Location");
  await pick("Allow, Notifications");
  expect(checked()).toEqual(["Not now, Location", "Allow, Notifications"]);
});

test.each([
  ["no_signal", "That didn’t send. Nothing was lost. Try again."],
  ["outside_area", "Questing is not in that town yet."],
] as const)("%s keeps the answers, and it can be tried again", async (code, words) => {
  const { finishOnboarding } = await openPermissions();
  finishOnboarding.mockResolvedValueOnce({
    ok: false,
    code,
    message: "Questing is not in that town yet.",
  });
  await pick("Allow, Location");
  await pick("Allow, Notifications");
  await tap("Continue");
  expect(screen.getByText(words)).toBeVisible();
  await tap("Continue");
  expect(title("You’re all set, Rowan")).toBeVisible();
});

test("a fast second tap or Back while saving does nothing", async () => {
  const { finishOnboarding } = await openPermissions();
  let answer = (_: typeof saved) => {};
  const waiting = new Promise<typeof saved>((resolve) => {
    answer = resolve;
  });
  finishOnboarding.mockReturnValueOnce(waiting);
  await pick("Allow, Location");
  await pick("Allow, Notifications");
  await tap("Continue");
  await tap("Saving…");
  await tap("Back");
  expect(title("Two quick permissions")).toBeVisible();
  await act(async () => {
    answer(saved);
    await waiting;
  });
  expect(finishOnboarding).toHaveBeenCalledTimes(1);
  expect(title("You’re all set, Rowan")).toBeVisible();
});

async function openContact() {
  await open();
  await pick("Afton");
  await tap("Continue");
  await toggle("Post quests");
  await tap("Continue");
}

const picker = "Pick from my contacts";
// What the iPhone's picker really sends: the parts of the name, and never a whole `name`.
const person = { id: "fake", contactType: "person", firstName: "Alex", lastName: "Example" };

test("picking fills editable fields from the first usable US number and keeps the relationship", async () => {
  await openContact();
  await pick("Friend");
  mockPickContact.mockResolvedValueOnce({
    ...person,
    phoneNumbers: [
      { label: "mobile", number: "+44 20 7946 0000" },
      { label: "mobile", number: "+1 (307) 555-0142", countryCode: "US" },
      { label: "mobile", number: "3075550101" },
    ],
  });
  await tap(picker);
  expect(screen.getByDisplayValue("Alex Example")).toBeVisible();
  expect(screen.getByDisplayValue("(307) 555-0142")).toBeVisible();
  await type("Name", "Lee");
  await type("Phone", "3075550103");
  expect(screen.getByDisplayValue("Lee")).toBeVisible();
  expect(screen.getByDisplayValue("(307) 555-0103")).toBeVisible();
  expect(screen.getByRole("radio", { name: "Friend", checked: true })).toBeVisible();
});

test.each([
  [
    "Hank M. Zakroff Jr.",
    { firstName: "Hank ", middleName: "M.", lastName: "Zakroff", nameSuffix: "Jr." },
  ],
  ["Alex", { firstName: "Alex", nickname: "Lex", company: "Star Valley Vet" }],
  ["Lex", { nickname: "Lex", company: "Star Valley Vet" }],
  ["Star Valley Vet", { company: "Star Valley Vet" }],
  ["", {}],
])("a picked contact fills in the name %j", async (name, parts) => {
  await openContact();
  mockPickContact.mockResolvedValueOnce({
    ...parts,
    phoneNumbers: [{ label: "mobile", number: "3075550142" }],
  });
  await tap(picker);
  expect(screen.getByLabelText("Name")).toHaveProp("value", name);
  expect(screen.getByDisplayValue("(307) 555-0142")).toBeVisible();
});

const woman = "\u{1f469}";
test.each([
  ["a simple emoji", woman],
  ["a skin tone", `${woman}\u{1f3fd}`],
  ["a family", `${woman}\u200d${woman}\u200d\u{1f467}`],
  ["a heart with its color", "\u2764\ufe0f"],
  ["a flag", "\u{1f1fa}\u{1f1f8}"],
  ["a flag made of tags", "\u{1f3f4}\u{e0067}\u{e0062}\u{e0077}\u{e007f}"],
])("a long picked name keeps or drops %s, and never half of it", async (_, emoji) => {
  await openContact();
  for (let kept = 0; kept <= emoji.length; kept += 1) {
    // The limit of 100 falls after this much of the last emoji.
    const start = `${"a".repeat(100 - kept - emoji.length)}${emoji}`;
    mockPickContact.mockResolvedValueOnce({
      firstName: `${start}${emoji}b`,
      phoneNumbers: [{ label: "mobile", number: "3075550142" }],
    });
    await tap(picker);
    const name = kept === emoji.length ? start + emoji : start;
    expect(screen.getByLabelText("Name")).toHaveProp("value", name);
  }
});

// A Malayalam name that ends in a joiner. No picture follows it, so it is whole.
const arun = "\u0d05\u0d30\u0d41\u0d23\u0d4d\u200d";
const flag = "\u{1f1fa}\u{1f1f8}";
test.each<[string, Record<string, string>, string]>([
  ["a short first name", { firstName: arun }, arun],
  ["a short last name", { lastName: arun }, arun],
  ["a short nickname", { nickname: arun }, arun],
  ["a short company", { company: arun }, arun],
  ["exactly 100", { firstName: "a".repeat(94) + arun }, "a".repeat(94) + arun],
  ["exactly 100, ending in a flag", { firstName: "a".repeat(96) + flag }, "a".repeat(96) + flag],
  ["101, cut after a plain letter", { firstName: "a".repeat(101) }, "a".repeat(100)],
  [
    "a cut right after a whole letter",
    { firstName: `${"a".repeat(94)}${arun}b` },
    "a".repeat(94) + arun,
  ],
  [
    "one letter with too many marks",
    { firstName: "e" + "\u0301".repeat(150) },
    "e" + "\u0301".repeat(99),
  ],
  [
    "one joined picture, with the limit inside a pair",
    { firstName: `${woman}\u200d`.repeat(40) + woman },
    `${woman}\u200d`.repeat(33),
  ],
  [
    "one joined picture, with the limit between pairs",
    { firstName: `\u2764\u200d${`${woman}\u200d`.repeat(40)}${woman}` },
    `\u2764\u200d${`${woman}\u200d`.repeat(32)}${woman}`.slice(0, 100),
  ],
])("a picked name loses nothing it didn't have to: %s", async (_, names, shown) => {
  await openContact();
  mockPickContact.mockResolvedValueOnce({
    ...names,
    phoneNumbers: [{ label: "mobile", number: "3075550142" }],
  });
  await tap(picker);
  expect(screen.getByLabelText("Name")).toHaveProp("value", shown);
});

// Letters and pictures made of several pieces. Node's own Unicode splitter says where each one ends.
const PIECES = {
  "plain letter": "a",
  // Starts with a vowel on purpose. Unicode glues a joiner to a consonant after it, but the letter
  // before it is already whole, so there the app keeps more than the splitter would.
  "Malayalam name ending in a joiner": "\u0d05\u0d30\u0d41\u0d23\u0d4d\u200d",
  "letter and accent": "e\u0301",
  "Thai letter and vowel": "\u0e01\u0e33",
  "Lao letter and vowel": "\u0e81\u0eb3",
  "Japanese half-width letters and marks": "\uff76\uff9e\uff8a\uff9f",
  "Korean letter in three pieces": "\u1112\u1161\u11ab",
  "ready-made Korean letter": "\ud55c",
  "Korean vowel on its own": "\u1160",
  "Korean last consonant on its own": "\u11a8",
  "Burmese vowel that stands alone": "\u102b",
  picture: "\u{1f642}",
  "heart with its style mark": "\u2764\ufe0f",
  "skin tone": "\u{1f469}\u{1f3fd}",
  family: "\u{1f469}\u{1f3fd}\u200d\u{1f469}\u200d\u{1f467}",
  "heart joined to a picture": "\u2764\ufe0f\u200d\u{1f525}",
  flag: "\u{1f1fa}\u{1f1f8}",
  "flag made of tags": "\u{1f3f4}\u{e0067}\u{e0062}\u{e0065}\u{e006e}\u{e0067}\u{e007f}",
  keycap: "1\ufe0f\u20e3",
};

/** The most whole characters that fit in 100. */
function wholeCharacters(name: string) {
  let kept = "";
  for (const { segment } of new Intl.Segmenter("en").segment(name)) {
    if (kept.length + segment.length > 100) break;
    kept += segment;
  }
  return kept;
}

test.each(Object.entries(PIECES))(
  "a long picked name keeps every whole character that fits: %s, then anything",
  async (_, first) => {
    await openContact();
    for (const [next, second] of Object.entries(PIECES)) {
      // The limit lands after every part of the first one, and just inside the second.
      for (let fits = 1; fits <= first.length + 1; fits += 1) {
        const firstName = `${"a".repeat(100 - fits)}${first}${second}aaa`;
        mockPickContact.mockResolvedValueOnce({
          firstName,
          phoneNumbers: [{ label: "mobile", number: "3075550142" }],
        });
        await tap(picker);
        const shown = screen.getByLabelText("Name").props.value as string;
        expect({ next, fits, shown }).toEqual({ next, fits, shown: wholeCharacters(firstName) });
      }
    }
  },
);

test("two presses in the same instant open the picker once", async () => {
  await openContact();
  let answer: (person: unknown) => void = () => undefined;
  mockPickContact.mockClear();
  mockPickContact
    .mockReturnValueOnce(new Promise((resolve) => (answer = resolve)))
    .mockRejectedValueOnce(new Error("The picker is already open"));
  const button = screen.getByRole("button", { name: picker });
  // fireEvent draws the screen after each press. A real finger can be faster than that.
  const press = button.props.onClick as (event: object) => void;
  await act(() => {
    press({ stopPropagation: () => undefined });
    press({ stopPropagation: () => undefined });
  });
  expect(mockPickContact).toHaveBeenCalledTimes(1);
  expect(screen.queryByText(/Couldn’t open that contact/)).toBeNull();
  await act(() => {
    answer({ ...person, phoneNumbers: [{ label: "mobile", number: "3075550142" }] });
  });
  expect(screen.getByDisplayValue("Alex Example")).toBeVisible();

  // It opens again once the first one closed.
  mockPickContact.mockReset().mockResolvedValueOnce(null);
  await tap(picker);
  expect(mockPickContact).toHaveBeenCalledTimes(1);
});

test("cancelling or declining leaves both fields alone and typing still works", async () => {
  await openContact();
  await type("Name", "Lee");
  await type("Phone", "3075550103");
  mockPickContact.mockResolvedValueOnce(null).mockRejectedValueOnce(new Error("Unavailable"));
  await tap(picker);
  expect(screen.getByDisplayValue("Lee")).toBeVisible();
  expect(screen.getByDisplayValue("(307) 555-0103")).toBeVisible();
  await tap(picker);
  expect(screen.getByText(/Couldn’t open that contact/)).toBeVisible();
  expect(screen.getByDisplayValue("Lee")).toBeVisible();
  expect(screen.getByDisplayValue("(307) 555-0103")).toBeVisible();
  await type("Name", "Alex");
  expect(screen.queryByText(/Couldn’t open that contact/)).toBeNull();
});

const photos = new Directory(Paths.cache, "Contacts");
const withNumber = { ...person, phoneNumbers: [{ label: "mobile", number: "3075550142" }] };

/** What the iPhone's picker does with the photo of the person it hands over. */
async function savePhoto() {
  photos.create();
  await new File(photos, "fake-imageData.png").write(new Uint8Array([1]));
}

test.each([
  ["picked", () => Promise.resolve(withNumber)],
  ["picked without a US number", () => Promise.resolve(person)],
  ["left half read", () => Promise.reject(new Error("Unreadable"))],
])("the photo of someone %s doesn't stay on the phone", async (_, answer) => {
  await openContact();
  mockPickContact.mockImplementationOnce(async () => {
    await savePhoto();
    return answer();
  });
  await tap(picker);
  expect(mockPickContact).toHaveBeenCalled();
  expect(photos.exists).toBe(false);
});

test("a photo that can't be deleted never loses the contact, and goes after the next pick", async () => {
  await openContact();
  await savePhoto();
  jest.spyOn(Directory.prototype, "delete").mockImplementationOnce(() => {
    throw new Error("The phone said no.");
  });
  mockPickContact.mockResolvedValueOnce(withNumber).mockResolvedValueOnce(null);
  await tap(picker);
  expect(screen.getByDisplayValue("Alex Example")).toBeVisible();
  expect(photos.exists).toBe(true);
  await tap(picker);
  expect(photos.exists).toBe(false);
});

test("missing and non-US numbers never pair a new name with an old phone", async () => {
  await openContact();
  await type("Name", "Lee");
  await type("Phone", "3075550103");
  mockPickContact.mockResolvedValueOnce(person).mockResolvedValueOnce({
    ...person,
    phoneNumbers: [
      { label: "mobile", number: "+33 555 55555" },
      { label: "mobile", number: "3075550142 ext 4" },
      { label: "mobile", number: "4165550101", countryCode: "ca" },
    ],
  });
  for (const name of ["Lee", "Sam"]) {
    await type("Name", name);
    await tap(picker);
    expect(screen.getByText(/No US phone number found/)).toBeVisible();
    expect(screen.getByDisplayValue(name)).toBeVisible();
    expect(screen.getByDisplayValue("(307) 555-0103")).toBeVisible();
  }
});

test("a build without the contacts module still accepts manual entry", async () => {
  await openContact();
  mockLoadPicker.mockImplementationOnce(() => {
    throw new Error("Native module unavailable");
  });
  await tap(picker);
  expect(screen.getByText(/Couldn’t open that contact/)).toBeVisible();
  await type("Phone", "3075550103");
  expect(screen.getByDisplayValue("(307) 555-0103")).toBeVisible();
});

test("Android offers manual entry without asking for contacts", async () => {
  jest.replaceProperty(Platform, "OS", "android");
  await openContact();
  expect(screen.queryByRole("button", { name: picker })).toBeNull();
  await type("Name", "Lee");
  await type("Phone", "3075550103");
  expect(screen.getByDisplayValue("(307) 555-0103")).toBeVisible();
});
