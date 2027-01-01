// Exercise the section in a real stack with synthetic callers while shell registration waits.
import { NavigationContainer } from "@react-navigation/native";
import {
  createNativeStackNavigator,
  type NativeStackScreenProps,
} from "@react-navigation/native-stack";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react-native";
import type { ComponentProps, ReactElement } from "react";
import { AppState, Linking, type RefreshControlProps } from "react-native";

import { BuildInfoProvider } from "../../build-info/build-info";
import { ThemeProvider } from "../../theme/theme";
import { Button } from "../../ui/button";
import { show } from "../../ui/testing";
import { Settings, type SettingsPage } from "./settings";
import type { PhoneList } from "./signed-in-phones";

jest.mock("@expo-google-fonts/national-park/useFonts", () => ({ useFonts: () => [true, null] }));
jest.mock(
  "react-native-safe-area-context",
  () => jest.requireActual<{ default: object }>("react-native-safe-area-context/jest/mock").default,
);
jest.mock("expo-constants", () => ({
  __esModule: true,
  default: { expoConfig: { extra: { site: "test", commit: "local" } } },
}));
const mockCamera = jest.fn<Promise<{ granted: boolean; status?: string }>, []>();
const mockPhotos = jest.fn(() => Promise.resolve({ granted: true, accessPrivileges: "limited" }));
const mockLocation = jest.fn(() =>
  Promise.resolve({ granted: true, ios: { accuracy: "reduced" } }),
);
const mockNotifications = jest.fn(() => Promise.resolve({ status: "undetermined" }));
const mockPrompt = jest.fn(() => Promise.resolve({ granted: false, status: "denied" }));
jest.mock("expo-image-picker", () => ({
  getCameraPermissionsAsync: () => mockCamera(),
  getMediaLibraryPermissionsAsync: () => mockPhotos(),
  requestCameraPermissionsAsync: () => mockPrompt(),
  requestMediaLibraryPermissionsAsync: () => mockPrompt(),
}));
jest.mock("expo-location", () => ({
  getForegroundPermissionsAsync: () => mockLocation(),
  requestForegroundPermissionsAsync: () => mockPrompt(),
}));
jest.mock("expo-notifications", () => ({
  getPermissionsAsync: () => mockNotifications(),
  requestPermissionsAsync: () => mockPrompt(),
}));

type Routes = { Caller: undefined; Page: { page: SettingsPage } };
type Entry = "Profile" | "Notifications";
const Stack = createNativeStackNavigator<Routes>();
type Fixtures = Pick<
  ComponentProps<typeof Settings>,
  "account" | "phoneList" | "signOut" | "offline" | "email" | "phone"
>;
async function enter(from: Entry = "Profile", openSupport?: () => boolean, fixtures?: Fixtures) {
  const entry = from === "Profile" ? "Settings and help" : "Notification settings";
  await show(
    <BuildInfoProvider>
      <NavigationContainer>
        <Stack.Navigator screenOptions={{ headerShown: false, animation: "none" }}>
          <Stack.Screen name="Caller">
            {({ navigation }: NativeStackScreenProps<Routes, "Caller">) => (
              <Button
                label={entry}
                onPress={() => {
                  navigation.navigate("Page", { page: from === "Profile" ? "Settings" : from });
                }}
              />
            )}
          </Stack.Screen>
          <Stack.Screen name="Page" getId={({ params }) => params.page}>
            {({ navigation, route }: NativeStackScreenProps<Routes, "Page">) => (
              <Settings
                page={route.params.page}
                onBack={navigation.goBack}
                open={(page) => {
                  navigation.navigate("Page", { page });
                }}
                openSupport={openSupport}
                openReport={() => false}
                offline={from === "Notifications"}
                {...fixtures}
              />
            )}
          </Stack.Screen>
        </Stack.Navigator>
      </NavigationContainer>
    </BuildInfoProvider>,
  );
  await tap(entry);
}
const tap = (name: string) => fireEvent.press(screen.getByRole("button", { name }));
afterEach(() => {
  mockPrompt.mockClear();
  jest.restoreAllMocks();
  jest.useRealTimers();
});

test("Profile to Help searches answers locally, folds and keeps the result through a failed route", async () => {
  const open = jest.fn().mockReturnValueOnce(false).mockReturnValue(true);
  await enter("Profile", open);
  await tap("Help and support");
  const search = screen.getByLabelText("Search help");
  await fireEvent.changeText(search, "  ANONYMOUS ");
  const question = "How does my public score work?";
  await tap(question);
  expect(screen.getByText(/anonymous/)).toBeVisible();
  await tap("Chat with our team");
  await tap("Try again");
  expect(open).toHaveBeenCalledTimes(2);
  expect(screen.getByText(/anonymous/)).toBeVisible();
  await tap(question);
  expect(screen.queryByText(/anonymous/)).toBeNull();
  await fireEvent.changeText(search, "xyz");
  expect(screen.getByText(/Nothing matches “xyz”/)).toBeVisible();
  expect(screen.getByText(/App local/)).toBeVisible();
  await fireEvent.changeText(search, "");
  await fireEvent.changeText(search, "get paid?");
  await tap("When do I get paid?");
  expect(screen.getByText(/Check Payouts/)).toBeVisible();
  expect(screen.queryByRole("button", { name: "Call the trust line" })).toBeNull();
  await tap("Report a problem");
  expect(screen.getByText(/Couldn’t open this/)).toBeVisible();
  await tap("Back");
  await tap("Back");
  expect(screen.getByText("Settings and help")).toBeVisible();
});

test("notification shortcut lands at unavailable preferences without guessing switch values", async () => {
  await enter("Notifications");
  expect(screen.getByRole("header", { name: "Notifications" })).toBeVisible();
  expect(screen.queryByRole("switch")).toBeNull();
  expect(screen.getByText("Connect to load your settings.")).toBeVisible();
  await tap("Back");
  expect(screen.getByText("Notification settings")).toBeVisible();
});

test("About links keep legal details held and Back returns one level", async () => {
  await enter();
  const about = screen.getByRole("button", { name: "About Questing" });
  await fireEvent.press(about);
  await fireEvent.press(about);
  for (const page of ["Terms of Service", "Privacy Policy"]) {
    await tap(page);
    expect(screen.getByText("Waiting for sign-off")).toBeVisible();
    await tap("Back");
  }
  await tap("Open source licenses");
  expect(screen.getByText(/National Park/)).toBeVisible();
  await tap("Back");
  await tap("Community guidelines");
  await tap("Copyright complaints");
  expect(screen.getByText("Waiting for sign-off")).toBeVisible();
  await tap("Back");
  await tap("Back");
  await tap("Back");
  expect(screen.getByRole("header", { name: "Settings" })).toBeVisible();
});

test("read permissions without prompting, keep denial and recheck on return", async () => {
  mockCamera.mockResolvedValue({ granted: false, status: "denied" });
  const open = jest
    .spyOn(Linking, "openSettings")
    .mockReset()
    .mockRejectedValue(new Error("no link"));
  const events = jest.spyOn(AppState, "addEventListener");
  await enter();
  await tap("Phone permissions");
  for (const state of ["Off", "Approximate", "Selected photos", "Not asked yet"])
    expect(screen.getByText(state)).toBeVisible();
  expect(open).not.toHaveBeenCalled();
  expect(mockPrompt).not.toHaveBeenCalled();
  await tap("Camera");
  await tap("Open Settings");
  expect(screen.getByText(/Open your phone’s settings/)).toBeVisible();
  mockCamera.mockResolvedValue({ granted: true });
  await act(() => {
    for (const [event, listener] of events.mock.calls) if (event === "change") listener("active");
  });
  expect(screen.getByText("On")).toBeVisible();
});

test("a failed permission read gives no false state and retry reads the phone again", async () => {
  mockCamera.mockRejectedValueOnce(new Error("not ready")).mockResolvedValue({ granted: true });
  await enter();
  await tap("Phone permissions");
  expect(screen.queryByText("Off")).toBeNull();
  await tap("Try again");
  expect(screen.getByText("On")).toBeVisible();
});

async function openPermissions(from: Entry = "Profile") {
  const events = jest.spyOn(AppState, "addEventListener").mockClear();
  mockCamera.mockResolvedValue({ granted: true });
  await enter(from);
  await tap("Phone permissions");
  expect(screen.getByRole("button", { name: "Camera", value: { text: "On" } })).toBeVisible();
  return () =>
    act(() => {
      for (const [event, listener] of events.mock.calls) if (event === "change") listener("active");
    });
}

test("offline return from system settings shows a revoked camera grant without prompting", async () => {
  jest.useFakeTimers();
  const open = jest.spyOn(Linking, "openSettings").mockReset().mockResolvedValue(undefined);
  const foreground = await openPermissions("Notifications");
  await tap("Camera");
  await tap("Open Settings");
  expect(open).toHaveBeenCalledTimes(1);
  await waitFor(() => {
    expect(screen.queryByRole("button", { name: "Open Settings" })).toBeNull();
  });

  mockCamera.mockResolvedValue({ granted: false, status: "denied" });
  await foreground();
  expect(screen.getByRole("button", { name: "Camera", value: { text: "Off" } })).toBeVisible();
  expect(mockPrompt).not.toHaveBeenCalled();
  expect(open).toHaveBeenCalledTimes(1);
  await tap("Back");
  expect(screen.getByRole("header", { name: "Notifications" })).toBeVisible();
  expect(screen.getByText("Connect to load your settings.")).toBeVisible();
});

test.each([
  ["Camera", mockCamera],
  ["Location", mockLocation],
  ["Notifications", mockNotifications],
  ["Photos", mockPhotos],
] as const)(
  "a failed %s refresh dates the previous reading until retry confirms denial",
  async (_, read) => {
    jest.useFakeTimers();
    const open = jest.spyOn(Linking, "openSettings").mockClear().mockResolvedValue(undefined);
    const foreground = await openPermissions();
    await tap("Camera");
    await tap("Open Settings");
    expect(open).toHaveBeenCalledTimes(1);
    jest.setSystemTime(Date.now() + 5 * 60_000);
    mockCamera.mockResolvedValue({ granted: false, status: "denied" });
    read.mockRejectedValueOnce(new Error("read failed"));
    await foreground();
    expect(screen.getByText("Couldn’t load phone permissions.")).toBeVisible();
    expect(screen.getByText("Updated 5 min ago")).toBeVisible();
    expect(screen.getByRole("button", { name: "Camera" })).toHaveAccessibilityValue({
      text: /Couldn’t load phone permissions.*On/,
    });
    await tap("Try again");
    expect(screen.getByRole("button", { name: "Camera", value: { text: "Off" } })).toBeVisible();
    expect(screen.queryByText(/Updated|Couldn’t load phone permissions/)).toBeNull();
    expect(open).toHaveBeenCalledTimes(1);
  },
);

test("an older grant cannot clear a newer failure, and a late failure cannot replace a denial", async () => {
  const foreground = await openPermissions();
  const older = Promise.withResolvers<{ granted: boolean }>();
  mockCamera.mockReturnValueOnce(older.promise).mockRejectedValueOnce(new Error("unavailable"));
  await foreground();
  expect(screen.getByText("Updating.")).toBeVisible();
  await foreground();
  await act(() => {
    older.resolve({ granted: true });
  });
  expect(screen.getByText("Couldn’t load phone permissions.")).toBeVisible();
  expect(screen.getByText("Updated just now")).toBeVisible();

  const late = Promise.withResolvers<{ granted: boolean }>();
  mockCamera
    .mockReturnValueOnce(late.promise)
    .mockResolvedValueOnce({ granted: false, status: "denied" });
  await foreground();
  await foreground();
  await act(() => {
    late.reject(new Error("late"));
  });
  expect(screen.getByRole("button", { name: "Camera", value: { text: "Off" } })).toBeVisible();
  expect(screen.queryByText(/Updating|Updated|Couldn’t load phone permissions/)).toBeNull();
});

const here = {
  id: "11111111-1111-4111-8111-111111111111",
  isThisPhone: true,
  model: "Private model",
  town: "Hidden town",
  lastUsedAt: "2026-12-01T12:00:00Z",
};
const other = {
  ...here,
  id: "22222222-2222-4222-8222-222222222222",
  isThisPhone: false,
  model: "Pixel",
  lastUsedAt: "2026-12-08T12:00:00Z",
};
const unknownModel = {
  ...other,
  id: "33333333-3333-4333-8333-333333333333",
  model: null,
  lastUsedAt: new Date(2026, 11, 2, 12).toISOString(),
};
const savedAt = new Date("2026-12-09T12:00:00Z");
const saved = { account: "one", savedAt, phones: [unknownModel, other, here] };
const list = { saved, status: null, retry: jest.fn() };
const page = "Signed-in phones";

test("Settings shows only the current marker and other phones by most recent use, then Back", async () => {
  await enter("Profile", undefined, { account: "one", phoneList: list });
  const row = screen.getByRole("button", { name: page });
  await fireEvent.press(row);
  await fireEvent.press(row);
  expect(screen.getByRole("header", { name: page })).toBeVisible();
  const labels = screen.getAllByText(/^(This phone|Pixel|A phone)$/);
  expect(labels).toHaveLength(3);
  expect(labels[0]).toHaveTextContent("This phone");
  expect(labels[1]).toHaveTextContent("Pixel");
  expect(labels[2]).toHaveTextContent("A phone");
  expect(screen.getByText("Using it now")).toBeVisible();
  expect(screen.getByText("Active")).toBeVisible();
  expect(screen.getByText("Last used yesterday")).toBeVisible();
  expect(screen.getByText("Last used Dec 2")).toBeVisible();
  expect(JSON.stringify(screen.toJSON())).not.toMatch(
    /Hidden town|Private model|22222222|Sign out|only signed in/i,
  );
  expect(screen.getAllByRole("button")).toHaveLength(1);
  expect(saved.phones[0]).toBe(unknownModel);
  await tap("Back");
  expect(screen.getByRole("button", { name: page })).toBeVisible();
  await tap("Back");
  expect(screen.getByText("Settings and help")).toBeVisible();
});

test("only a confirmed current phone on its own earns the single-phone message", async () => {
  await enter("Profile", undefined, {
    account: "one",
    phoneList: { ...list, saved: { ...saved, phones: [here] } },
  });
  await tap(page);
  expect(screen.getByText("You’re only signed in here.")).toBeVisible();
});

test.each([
  { phones: [] },
  { phones: [other] },
  { phones: [here, { ...other, isThisPhone: true }] },
  { phones: [here, { ...other, id: here.id }] },
  { phones: [here, { ...other, lastUsedAt: "invalid" }] },
])("invalid phone snapshot %# asks for refresh without claiming a session", async ({ phones }) => {
  const retry = jest.fn();
  await enter("Profile", undefined, {
    account: "one",
    phoneList: { ...list, retry, saved: { ...saved, phones } },
  });
  await tap(page);
  expect(screen.queryByText(/This phone|Active|Pixel|only signed in/)).toBeNull();
  await tap("Try again");
  expect(retry).toHaveBeenCalledTimes(1);
});

test("a saved list offline is dated and does not assert live activity", async () => {
  jest.useFakeTimers({ now: savedAt });
  await enter("Profile", undefined, { account: "one", phoneList: list, offline: true });
  await tap(page);
  expect(screen.getByText("Pixel")).toBeVisible();
  expect(screen.getByText(/No signal/)).toBeVisible();
  expect(screen.getByText("Updated just now")).toBeVisible();
  expect(screen.queryByText(/Using it now|Active|only signed in/)).toBeNull();
});

test("missing data never implies only this phone", async () => {
  await enter();
  await tap(page);
  expect(screen.getByText("Couldn’t load your settings.")).toBeVisible();
  expect(screen.queryByText(/This phone|Active|only signed in/)).toBeNull();
});

test("account switches hide the previous result immediately, including a late reply", async () => {
  function view(account: string, phoneList: PhoneList) {
    return (
      <ThemeProvider>
        <Settings
          account={account}
          phoneList={phoneList}
          page={page}
          onBack={jest.fn()}
          open={jest.fn()}
        />
      </ThemeProvider>
    );
  }
  await render(view("one", list));
  expect(screen.getByText("Pixel")).toBeVisible();
  await screen.rerender(view("two", { ...list, status: "updating" }));
  expect(screen.getByRole("progressbar", { name: page })).toBeVisible();
  expect(screen.queryByText("Pixel")).toBeNull();
  await screen.rerender(view("two", { ...list, saved: { ...saved } }));
  expect(screen.queryByText(/This phone|Active|Pixel/)).toBeNull();
  await screen.rerender(view("", { ...list, saved: { ...saved, account: "" } }));
  expect(screen.queryByText(/This phone|Active|Pixel/)).toBeNull();
});

test("no signal without an answer keeps the list unavailable", async () => {
  await enter("Profile", undefined, {
    account: "one",
    offline: true,
    phoneList: { status: "failed", retry: jest.fn() },
  });
  await tap(page);
  expect(screen.getByText("Connect to load your settings.")).toBeVisible();
  expect(screen.queryByText(/Active|Try again|only signed in/)).toBeNull();
});

test("a failed refresh keeps the dated list for reading until retry", async () => {
  const retry = jest.fn();
  jest.useFakeTimers({ now: savedAt });
  await enter("Profile", undefined, {
    account: "one",
    phoneList: { saved, status: "failed", retry },
  });
  await tap(page);
  expect(screen.getByText("Pixel")).toBeVisible();
  expect(screen.getByText("Couldn’t update.")).toBeVisible();
  expect(screen.getByText("Updated just now")).toBeVisible();
  expect(screen.queryByText(/Active|Using it now|yesterday/)).toBeNull();
  await tap("Try again");
  expect(retry).toHaveBeenCalledTimes(1);
});

const confirmed = "old@example.com";
const pending = { address: "new@example.com", linkExpiresAt: "2026-12-09T12:00:01Z" };
const contact = {
  account: "one",
  savedAt,
  phone: "hidden-number",
  email: confirmed,
  unconfirmedEmail: pending,
};
const accepted = { ...contact, email: pending.address, unconfirmedEmail: null };

async function openEmail(load: () => Promise<unknown>) {
  jest.useFakeTimers({ now: savedAt });
  await enter("Profile", undefined, { account: "one", email: { load } });
  await tap("Email");
}

test("Settings → Email distinguishes both addresses until confirmation and returns one level", async () => {
  const load = jest.fn().mockResolvedValueOnce(contact).mockResolvedValue(accepted);
  const events = jest.spyOn(AppState, "addEventListener").mockClear();
  await openEmail(load);
  expect(screen.getByText("Not confirmed yet")).toBeVisible();
  expect(screen.getByText("New: new@example.com")).toBeVisible();
  expect(screen.getByText(/Receipts still go to old@example.com/)).toBeVisible();
  expect(screen.queryByText(/hidden-number/)).toBeNull();
  expect(screen.queryByLabelText(/hidden-number/)).toBeNull();
  expect(screen.getAllByRole("button")).toHaveLength(1);
  await act(() => {
    for (const [event, listener] of events.mock.calls) if (event === "change") listener("active");
  });
  expect(screen.getByText("Your email is confirmed")).toBeVisible();
  expect(screen.getByText(pending.address)).toBeVisible();
  expect(screen.queryByText(/old@example|Not confirmed/)).toBeNull();
  await tap("Back");
  expect(screen.getByRole("header", { name: "Settings" })).toBeVisible();
  await tap("Email");
  expect(load).toHaveBeenCalledTimes(3);
  await tap("Back");
  await tap("Back");
  expect(screen.getByText("Settings and help")).toBeVisible();
});

test.each([null, confirmed])(
  "a link expires on screen without becoming a destination, old address %s",
  async (email) => {
    await openEmail(() => Promise.resolve({ ...contact, email }));
    expect(screen.getByText("Not confirmed yet")).toBeVisible();
    await act(() => {
      jest.advanceTimersByTime(1000);
    });
    expect(screen.getByText("Your link ran out")).toBeVisible();
    expect(screen.getByText(/new@example.com/)).toBeVisible();
    expect(!!screen.queryByText(/Receipts still go to old@example.com/)).toBe(email !== null);
    expect(screen.queryByText(/Your email is confirmed|Send again/)).toBeNull();
  },
);

test("only a valid empty read shows Not added, even on retry", async () => {
  const load = jest
    .fn()
    .mockRejectedValueOnce(new Error("hidden"))
    .mockResolvedValue({ ...accepted, email: null });
  await openEmail(load);
  expect(screen.queryByText(/Not added|hidden/)).toBeNull();
  await tap("Try again");
  expect(screen.getByText("Not added")).toBeVisible();
  expect(load).toHaveBeenCalledTimes(2);
});

test("failed refresh keeps the dated answer and ignores a slower earlier reply", async () => {
  const slow = Promise.withResolvers<unknown>();
  const load = jest
    .fn()
    .mockResolvedValueOnce(contact)
    .mockReturnValueOnce(slow.promise)
    .mockRejectedValueOnce(new Error())
    .mockResolvedValue(accepted);
  const events = jest.spyOn(AppState, "addEventListener").mockClear();
  await openEmail(load);
  await act(() =>
    (
      screen.getByTestId("Email").props.refreshControl as ReactElement<RefreshControlProps>
    ).props.onRefresh?.(),
  );
  expect(screen.getByText("Updating.")).toBeVisible();
  await act(() => {
    for (const [event, listener] of events.mock.calls) if (event === "change") listener("active");
  });
  expect(screen.getByText(/Couldn’t update/)).toBeVisible();
  expect(screen.getByText("Updated just now")).toBeVisible();
  expect(screen.getByText(/old@example/)).toBeVisible();
  await tap("Try again");
  await act(() => {
    slow.resolve(contact);
  });
  expect(screen.getByText("Your email is confirmed")).toBeVisible();
  expect(screen.queryByText(/old@example|Couldn’t update/)).toBeNull();
});

test.each([true, false])(
  "offline email only shows a dated answer when saved: %s",
  async (hasSaved) => {
    jest.useFakeTimers({ now: savedAt });
    const load = jest.fn();
    await enter("Profile", undefined, {
      account: "one",
      offline: true,
      email: { load, ...(hasSaved && { saved: contact }) },
    });
    await tap("Email");
    if (hasSaved) {
      expect(screen.getByText(/No signal/)).toBeVisible();
      expect(screen.getByText("Updated just now")).toBeVisible();
      expect(screen.getByText(/old@example/)).toBeVisible();
    } else expect(screen.getByText("Connect to load your settings.")).toBeVisible();
    expect(screen.queryByText(/Try again|Not added/)).toBeNull();
    expect(load).not.toHaveBeenCalled();
  },
);

test("a prior account's saved and late answers disappear even while the next read waits", async () => {
  const first = Promise.withResolvers<unknown>();
  const second = Promise.withResolvers<unknown>();
  const load = jest.fn().mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
  function view(account: string) {
    return (
      <ThemeProvider>
        <Settings
          page="Email"
          account={account}
          email={{ saved: contact, load }}
          open={jest.fn()}
          onBack={jest.fn()}
        />
      </ThemeProvider>
    );
  }
  await render(view("one"));
  expect(screen.getByText(/old@example/)).toBeVisible();
  await screen.rerender(view("two"));
  expect(screen.getByRole("progressbar", { name: "Email" })).toBeVisible();
  await act(() => {
    first.resolve(contact);
  });
  expect(screen.queryByText(/@example/)).toBeNull();
  expect(screen.queryByLabelText(/@example/)).toBeNull();
  await act(() => {
    second.resolve(contact);
  });
  expect(screen.getByText("Couldn’t load your settings.")).toBeVisible();
  expect(screen.queryByText(/@example/)).toBeNull();
  expect(screen.queryByLabelText(/@example/)).toBeNull();
  await screen.rerender(view(" "));
  expect(load).toHaveBeenCalledTimes(2);
});

function malformedContacts(answer: typeof contact) {
  const invalid = [undefined, "", 42, false, {}, []];
  return [
    ...["account", "phone", "savedAt", "email", "unconfirmedEmail"].flatMap((field) =>
      invalid.map((value) => ({ ...answer, [field]: value })),
    ),
    ...["address", "linkExpiresAt"].flatMap((field) =>
      [...invalid, null, "invalid"].map((value) => ({
        ...answer,
        unconfirmedEmail: { ...pending, [field]: value },
      })),
    ),
    ...["account", "phone", "savedAt"].map((field) => ({ ...answer, [field]: null })),
    { ...answer, email: "bad" },
    { ...answer, email: pending.address.toUpperCase() },
    { ...answer, savedAt: new Date(NaN) },
  ];
}

test("invalid or contradictory answers never expose even the intact address", async () => {
  const answers = malformedContacts(contact);
  const load = jest.fn(() => Promise.resolve(answers.shift()));
  const count = answers.length;
  await openEmail(load);
  for (let i = 0; i < count; i++) {
    if (i) await tap("Try again");
    expect(screen.getByText("Couldn’t load your settings.")).toBeVisible();
    expect(screen.queryByText(/@example/)).toBeNull();
    expect(screen.queryByLabelText(/@example/)).toBeNull();
  }
  expect(load).toHaveBeenCalledTimes(count);
});

test("an older snapshot cannot undo a confirmation already seen", async () => {
  const load = jest
    .fn()
    .mockResolvedValue({ ...contact, savedAt: new Date(savedAt.getTime() - 1) });
  await enter("Profile", undefined, { account: "one", email: { saved: accepted, load } });
  await tap("Email");
  expect(screen.getByText("Your email is confirmed")).toBeVisible();
  expect(screen.getByText(/Couldn’t update/)).toBeVisible();
  expect(screen.queryByText(/old@example/)).toBeNull();
});

const current = { ...contact, phone: "+13075550148" };
const updated = { ...current, phone: "+13075550199" };
const ordinary = { account: "one", standing: "fine" } as const;
const sensitive = /0148|0199|@example/;

async function openPhone(load: () => Promise<unknown>) {
  jest.useFakeTimers({ now: savedAt });
  await enter("Profile", undefined, { account: "one", phone: { ...ordinary, load } });
  await tap("Phone");
}

test("Settings → Phone shows just the current number, refreshes on return and goes Back", async () => {
  const load = jest.fn().mockResolvedValueOnce(current).mockResolvedValue(updated);
  const events = jest.spyOn(AppState, "addEventListener").mockClear();
  await openPhone(load);
  expect(screen.getByText(/Now \(307\) 555-0148\. You use it to log in\./)).toBeVisible();
  expect(screen.queryByText(/@example/)).toBeNull();
  expect(screen.queryByLabelText(/@example/)).toBeNull();
  expect(screen.getAllByRole("button")).toHaveLength(1);
  await act(() => {
    for (const [event, listener] of events.mock.calls) if (event === "change") listener("active");
  });
  expect(screen.getByText(/555-0199/)).toBeVisible();
  expect(screen.queryByText(/0148/)).toBeNull();
  await tap("Back");
  expect(screen.getByRole("header", { name: "Settings" })).toBeVisible();
  await tap("Phone");
  expect(load).toHaveBeenCalledTimes(3);
  await tap("Back");
  await tap("Back");
  expect(screen.getByText("Settings and help")).toBeVisible();
});

test("failed Phone reads retry, keeping a dated result against stale or out-of-order replies", async () => {
  const slow = Promise.withResolvers<unknown>();
  const load = jest
    .fn()
    .mockRejectedValueOnce(new Error(current.phone))
    .mockResolvedValueOnce(current)
    .mockReturnValueOnce(slow.promise)
    .mockResolvedValueOnce(updated)
    .mockResolvedValue({ ...current, savedAt: new Date(savedAt.getTime() - 1) });
  await openPhone(load);
  expect(screen.getByText("Couldn’t load your settings.")).toBeVisible();
  expect(screen.queryByText(sensitive)).toBeNull();
  await tap("Try again");
  const pull = () =>
    act(() =>
      (
        screen.getByTestId("Phone").props.refreshControl as ReactElement<RefreshControlProps>
      ).props.onRefresh?.(),
    );
  await pull();
  expect(screen.getByText("Updating.")).toBeVisible();
  expect(screen.getByText(/555-0148/)).toBeVisible();
  await pull();
  await act(() => {
    slow.resolve(current);
  });
  expect(screen.getByText(/555-0199/)).toBeVisible();
  await pull();
  expect(screen.getByText(/Couldn’t update/)).toBeVisible();
  expect(screen.getByText("Updated just now")).toBeVisible();
  expect(screen.getByText(/555-0199/)).toBeVisible();
  expect(screen.queryByText(/0148/)).toBeNull();
});

test("offline Phone uses only a valid matching snapshot and never requests a read", async () => {
  jest.useFakeTimers({ now: savedAt });
  const load = jest.fn();
  for (const saved of [
    undefined,
    current,
    { ...current, account: "two" },
    { ...current, phone: "invalid" },
  ]) {
    await enter("Profile", undefined, {
      account: "one",
      offline: true,
      phone: { ...ordinary, ...(saved && { saved }), load },
    });
    await tap("Phone");
    if (saved === current) {
      expect(screen.getByText(/555-0148/)).toBeVisible();
      expect(screen.getByText(/No signal/)).toBeVisible();
      expect(screen.getByText("Updated just now")).toBeVisible();
    } else {
      expect(screen.getByText("Connect to load your settings.")).toBeVisible();
      expect(screen.queryByText(sensitive)).toBeNull();
    }
    await screen.unmount();
  }
  expect(load).not.toHaveBeenCalled();
});

test("Phone drops the previous account immediately, even during a slow read", async () => {
  const first = Promise.withResolvers<unknown>();
  const second = Promise.withResolvers<unknown>();
  const load = jest.fn().mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
  function view(account: string) {
    return (
      <ThemeProvider>
        <Settings
          page="Phone"
          account={account}
          phone={{ ...ordinary, account, saved: current, load }}
          open={jest.fn()}
          onBack={jest.fn()}
        />
      </ThemeProvider>
    );
  }
  await render(view("one"));
  expect(screen.getByText(/555-0148/)).toBeVisible();
  await screen.rerender(view("two"));
  expect(screen.getByRole("progressbar", { name: "Phone" })).toBeVisible();
  await act(() => {
    first.resolve(current);
  });
  expect(screen.queryByText(sensitive)).toBeNull();
  await act(() => {
    second.resolve(current);
  });
  expect(screen.getByText("Couldn’t load your settings.")).toBeVisible();
  expect(screen.queryByLabelText(sensitive)).toBeNull();
  expect(screen.queryByText(sensitive)).toBeNull();
});

test("only a matching ordinary account can enter Phone or read it directly", async () => {
  const load = jest.fn();
  const good = { ...ordinary, saved: current, load };
  for (const phone of [
    good,
    { ...good, account: "two" },
    { ...good, standing: "closed" },
    { ...good, standing: "paused" },
  ] as const) {
    const account = phone === good ? " " : "one";
    await enter("Profile", undefined, { account, phone });
    expect(screen.queryByRole("button", { name: "Phone" })).toBeNull();
    await screen.rerender(
      <ThemeProvider>
        <Settings
          page="Phone"
          account={account}
          phone={phone}
          open={jest.fn()}
          onBack={jest.fn()}
        />
      </ThemeProvider>,
    );
    expect(screen.getByText("Couldn’t load your settings.")).toBeVisible();
    expect(screen.queryByText(sensitive)).toBeNull();
    expect(screen.queryByLabelText(sensitive)).toBeNull();
    await screen.unmount();
  }
  expect(load).not.toHaveBeenCalled();
});

test("a malformed contact never reveals the number or either address on Phone", async () => {
  const answers = [
    ...malformedContacts(current),
    ...[
      " ",
      "+3075550148",
      " +13075550148 ",
      "307555014",
      "+130755501480",
      "+13071550148",
      "hidden-number",
      "3075550148+",
    ].map((phone) => ({ ...current, phone })),
  ];
  const count = answers.length;
  const load = jest.fn(() => Promise.resolve(answers.shift()));
  await openPhone(load);
  for (let i = 0; i < count; i++) {
    if (i) await tap("Try again");
    expect(screen.getByText("Couldn’t load your settings.")).toBeVisible();
    expect(screen.queryByText(sensitive)).toBeNull();
    expect(screen.queryByLabelText(sensitive)).toBeNull();
  }
  expect(load).toHaveBeenCalledTimes(count);
});

test("switching between Email and Phone never reuses the other page’s data", async () => {
  const next = Promise.withResolvers<unknown>();
  const load = () => next.promise;
  function view(page: SettingsPage) {
    return (
      <ThemeProvider>
        <Settings
          page={page}
          account="one"
          phone={{ ...ordinary, load }}
          email={{ saved: current, load }}
          open={jest.fn()}
          onBack={jest.fn()}
        />
      </ThemeProvider>
    );
  }
  await render(view("Email"));
  expect(screen.getByText(/old@example/)).toBeVisible();
  await screen.rerender(view("Phone"));
  expect(screen.getByRole("progressbar", { name: "Phone" })).toBeVisible();
  expect(screen.queryByText(sensitive)).toBeNull();
  await act(() => {
    next.resolve({ ...current, email: null, unconfirmedEmail: null });
  });
  expect(screen.getByText(/555-0148/)).toBeVisible();
  await screen.rerender(view("Email"));
  expect(screen.queryByText(/0148/)).toBeNull();
  expect(screen.getByText("Not added")).toBeVisible();
});

const sheetButton = (name: string) =>
  within(screen.getByTestId("sheet")).getByRole("button", { name });
const closed = () =>
  waitFor(() => {
    expect(screen.queryByTestId("sheet")).toBeNull();
  });

async function askOffline(unsent: number, unsure: number) {
  jest.useFakeTimers();
  const onDecision = jest.fn();
  await enter("Profile", undefined, {
    account: "one",
    offline: true,
    signOut: { account: "one", unsent, unsure, onDecision },
  });
  await tap("Sign out");
  expect(screen.getByRole("header", { name: "Sign out?" })).toBeVisible();
  expect(onDecision).not.toHaveBeenCalled();
  return onDecision;
}

test("offline sign-out can be cancelled and reopened, with no second question for an empty queue", async () => {
  const decision = await askOffline(0, 0);
  await tap("Stay signed in");
  await closed();
  expect(decision).not.toHaveBeenCalled();
  await tap("Sign out");
  await fireEvent.press(sheetButton("Sign out"));
  await closed();
  expect(decision.mock.calls).toEqual([["sign-out"]]);
  await tap("Back");
  expect(screen.getByText("Settings and help")).toBeVisible();
});

test.each([
  [1, 0, "1 thing hasn’t sent. If you sign out now, it’ll be deleted.", "Sign out and delete it"],
  [
    2,
    1,
    "2 things haven’t sent. If you sign out now, they’ll be deleted.",
    "Sign out and delete them",
  ],
  [0, 2, "", "Sign out"],
] as const)(
  "offline sign-out separates %i waiting from %i uncertain",
  async (unsent, unsure, warning, label) => {
    const decision = await askOffline(unsent, unsure);
    await fireEvent.press(sheetButton("Sign out"));
    if (warning) expect(screen.getByText(warning)).toBeVisible();
    else expect(screen.queryByText(/be deleted/)).toBeNull();
    if (unsure)
      expect(
        screen.getByText(
          unsure === 1
            ? "1 thing may have gone through already."
            : "2 things may have gone through already.",
        ),
      ).toBeVisible();
    else expect(screen.queryByText(/may have gone through/)).toBeNull();
    await tap("Keep me signed in");
    await closed();
    expect(decision).not.toHaveBeenCalled();
    await tap("Sign out");
    await fireEvent.press(sheetButton("Sign out"));
    const confirm = sheetButton(label);
    await fireEvent.press(confirm);
    await fireEvent.press(confirm);
    await closed();
    expect(decision.mock.calls).toEqual([[unsent ? "discard" : "sign-out"]]);
  },
);

test("Back dismisses the offline warning and a new attempt starts from the question", async () => {
  const decision = await askOffline(1, 1);
  await fireEvent.press(sheetButton("Sign out"));
  // Android dispatches Back to the native Modal, outside the sheet's responder tree.
  let modal: ReturnType<typeof screen.getByTestId> | null = screen.getByTestId("sheet");
  while (modal && !modal.props.onRequestClose) modal = modal.parent;
  if (!modal) throw new Error("Missing native Back handler");
  await fireEvent(modal, "requestClose");
  await closed();
  await tap("Sign out");
  expect(sheetButton("Stay signed in")).toBeVisible();
  expect(decision).not.toHaveBeenCalled();
});

test("offline sign-out never carries a warning across changes to counts, account or signal", async () => {
  const onDecision = jest.fn();
  const fixture = { account: "one", unsent: 1, unsure: 0, onDecision };
  function view(signOut: typeof fixture | undefined, account = "one", offline = true) {
    return (
      <ThemeProvider>
        <Settings
          page="Settings"
          open={jest.fn()}
          onBack={jest.fn()}
          account={account}
          offline={offline}
          {...(signOut && { signOut })}
        />
      </ThemeProvider>
    );
  }
  await render(view(fixture));
  await tap("Sign out");
  await fireEvent.press(sheetButton("Sign out"));
  expect(sheetButton("Sign out and delete it")).toBeVisible();
  await screen.rerender(view({ ...fixture, unsent: 0 }));
  expect(screen.queryByTestId("sheet")).toBeNull();
  await tap("Sign out");
  await screen.rerender(view({ ...fixture, unsent: 0 }, "one", false));
  expect(screen.queryByTestId("sheet")).toBeNull();
  await screen.rerender(view(fixture));
  await tap("Sign out");
  await screen.rerender(view({ ...fixture, account: "two" }, "two"));
  expect(screen.queryByTestId("sheet")).toBeNull();
  for (const invalid of [
    view(undefined),
    view(fixture, "two"),
    view(fixture, "one", false),
    view({ ...fixture, account: " " }, " "),
    ...["unsent", "unsure", "onDecision"].flatMap((field) =>
      [undefined, null, "", "1", false, -1, 0.5, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1].map(
        (value) => view({ ...fixture, [field]: value }),
      ),
    ),
  ]) {
    await screen.rerender(invalid);
    expect(screen.queryByRole("button", { name: "Sign out" })).toBeNull();
  }
  expect(onDecision).not.toHaveBeenCalled();
});
