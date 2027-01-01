import { NavigationContainer } from "@react-navigation/native";
import {
  createNativeStackNavigator,
  type NativeStackScreenProps,
} from "@react-navigation/native-stack";
import { fireEvent, render, screen } from "@testing-library/react-native";
import { useState } from "react";
import { ScrollView } from "react-native";

import { ThemeProvider } from "../../../theme/theme";
import { Button } from "../../../ui/button";
import { show } from "../../../ui/testing";
import { BlockedPeople, reconcile, type Blocks } from "./blocked";

jest.mock("@expo-google-fonts/national-park/useFonts", () => ({ useFonts: () => [true, null] }));
jest.mock(
  "react-native-safe-area-context",
  () => jest.requireActual<{ default: object }>("react-native-safe-area-context/jest/mock").default,
);

const person = { id: "p", firstName: "Pip", at: 1 };
const saved = { account: "one", revision: 4, savedAt: new Date(), people: [person] };
const initial: Blocks = { saved, pending: [] };
const retry = jest.fn();
const tap = (name: string) => fireEvent.press(screen.getByRole("button", { name }));
const props = { account: "one", verified: true, standing: "fine" as const, retry, status: null };
type Routes = { Profile: undefined; Settings: undefined; Blocked: undefined };
const Stack = createNativeStackNavigator<Routes>();

// Synthetic caller keeps unconfirmed changes across Back and re-entry.
function Entry() {
  const [state, update] = useState(initial);
  return (
    <NavigationContainer>
      <Stack.Navigator screenOptions={{ headerShown: false, animation: "none" }}>
        <Stack.Screen name="Profile">
          {({ navigation }: NativeStackScreenProps<Routes, "Profile">) => (
            <Button
              label="Settings and help"
              onPress={() => {
                navigation.navigate("Settings");
              }}
            />
          )}
        </Stack.Screen>
        <Stack.Screen name="Settings">
          {({ navigation }: NativeStackScreenProps<Routes, "Settings">) => (
            <Button
              label="Blocked people"
              onPress={() => {
                navigation.navigate("Blocked");
              }}
            />
          )}
        </Stack.Screen>
        <Stack.Screen name="Blocked">
          {({ navigation }: NativeStackScreenProps<Routes, "Blocked">) => (
            <ScrollView>
              <Button label="Back" onPress={navigation.goBack} />
              <BlockedPeople {...props} state={state} status="noSignal" update={update} />
            </ScrollView>
          )}
        </Stack.Screen>
      </Stack.Navigator>
    </NavigationContainer>
  );
}

test("Settings opens a confirmation directly, dismisses unchanged and keeps waiting work on Back", async () => {
  await show(<Entry />);
  await tap("Settings and help");
  await tap("Blocked people");
  for (const exit of ["Cancel", "Close"]) {
    await tap("Unblock Pip");
    expect(screen.getByText("Unblock Pip?")).toBeVisible();
    await tap(exit);
  }
  await tap("Unblock Pip");
  await tap("Unblock");
  expect(screen.getByText(/Pip is still blocked/)).toBeVisible();
  await tap("Back");
  await tap("Blocked people");
  expect(screen.getByText("Waiting for sign-off")).toBeVisible();
  await tap("Take it back");
  expect(screen.getByRole("button", { name: "Unblock Pip" })).toBeVisible();
});

const update = jest.fn((apply: (current: Blocks) => Blocks) => apply);
const list = (state: Blocks) => <BlockedPeople {...props} state={state} update={update} />;

test("no list is different from an empty list and failed reads can retry", async () => {
  await show(<BlockedPeople {...props} status="updating" update={update} />);
  expect(screen.getByRole("progressbar")).toBeVisible();
  await show(<BlockedPeople {...props} status="noSignal" update={update} />);
  expect(screen.queryByText("Nobody is blocked")).toBeNull();
  await show(<BlockedPeople {...props} status="failed" update={update} />);
  await tap("Try again");
  expect(retry).toHaveBeenCalledTimes(1);
  await show(list({ saved: { ...saved, people: [] }, pending: [] }));
  expect(screen.getByText("Nobody is blocked")).toBeVisible();
});

test("account and access changes hide names and discard the open confirmation", async () => {
  for (const change of [
    { verified: false },
    { account: "two" },
    { standing: "closed" as const },
    { standing: undefined },
  ]) {
    const view = await render(list(initial), { wrapper: ThemeProvider });
    await tap("Unblock Pip");
    await view.rerender(<BlockedPeople {...props} {...change} state={initial} update={update} />);
    expect(screen.queryByText(/Pip/)).toBeNull();
    expect(screen.queryByRole("button")).toBeNull();
    await view.rerender(list(initial));
    expect(screen.queryByText("Unblock Pip?")).toBeNull();
    await view.unmount();
  }
});

const pending = { ...person, at: 3, blocked: false, seen: 4, sending: true };
const waiting = { saved, pending: [pending] };

test("merge by id, newest first, no profile link or optimistic success", async () => {
  const other = { ...pending, id: "q", firstName: "Quill", at: 5, blocked: true };
  await show(list({ saved, pending: [pending, other] }));
  expect(
    screen.getAllByText(/still blocked|isn’t blocked/).map((node) => String(node.props.children)),
  ).toEqual(["Quill isn’t blocked yet.", "Pip is still blocked."]);
  expect(screen.queryByRole("button")).toBeNull();
  expect(screen.queryByText("Nobody is blocked")).toBeNull();
});

test("confirm once against the seen revision, never reapply a stale tap", async () => {
  update.mockClear();
  await show(list(initial));
  await tap("Unblock Pip");
  await tap("Unblock");
  expect(update).toHaveBeenCalledTimes(1);
  const apply = update.mock.calls[0]?.[0];
  if (!apply) throw new Error("Missing confirmation");
  const next = apply(initial);
  expect(next.pending).toEqual([
    expect.objectContaining({ id: "p", seen: 4, blocked: false, sending: true }),
  ]);
  expect(apply(next)).toBe(next);
  const newer = { ...initial, saved: { ...saved, revision: 5 } };
  expect(apply(newer)).toBe(newer);
  const other = { ...initial, saved: { ...saved, account: "two" } };
  expect(apply(other)).toBe(other);
});

test("another phone wins, a fresh confirmation uses the new revision", async () => {
  update.mockClear();
  const refreshed = { ...saved, revision: 5 };
  const conflict = reconcile(waiting, pending, refreshed, "accepted");
  expect(conflict.pending).toHaveLength(0);
  await show(list(conflict));
  expect(screen.getByText(/another phone/)).toBeVisible();
  await tap("Unblock Pip");
  await tap("Unblock");
  expect(update.mock.calls[0]?.[0](conflict).pending[0]?.seen).toBe(5);
});

test("late and unrelated replies cannot clear pending work, refusal keeps the confirmed answer", async () => {
  expect(reconcile(waiting, pending, { ...saved, revision: 3 }, "accepted")).toBe(waiting);
  expect(reconcile(waiting, pending, { ...saved, account: "two" }, "accepted")).toBe(waiting);
  expect(reconcile(waiting, { ...pending }, saved, "accepted")).toBe(waiting);
  await show(list(reconcile(waiting, pending, saved, "refused")));
  expect(screen.getByText(/didn’t go through/)).toBeVisible();
  expect(screen.getByRole("button", { name: "Unblock Pip" })).toBeVisible();
  await show(list(reconcile(waiting, pending, { ...saved, revision: 5, people: [] }, "accepted")));
  expect(screen.getByText("Nobody is blocked")).toBeVisible();
});

test("a paused account keeps the last list on refresh failure, and a newer change still waits", async () => {
  retry.mockClear();
  const latest = { ...pending, at: 6, sending: false, blocked: true };
  const state = reconcile(
    { saved, pending: [pending, latest] },
    pending,
    { ...saved, revision: 5, people: [] },
    "accepted",
  );
  await show(
    <BlockedPeople {...props} standing="paused" state={state} status="failed" update={update} />,
  );
  expect(screen.getByText("Pip isn’t blocked yet.")).toBeVisible();
  expect(screen.getByText("Waiting to send.")).toBeVisible();
  await tap("Try again");
  expect(retry).toHaveBeenCalledTimes(1);
});
