// Runs the red row and the stop at the first tap on a real database and a stand-in server.
import type { ActionResult } from "@questing/shared/action";
import type { loadMyAccount } from "@questing/shared/actions/accounts";
import { NavigationContainer } from "@react-navigation/native";
import { act, fireEvent, screen, waitFor } from "@testing-library/react-native";
import { Button } from "react-native";

import { openReads, type Reads } from "../../../data/open-reads";
import { ReadsContext } from "../../../data/use-read";
import { type Database, openDatabase } from "../../../store/database";
import { newFolder } from "../../../store/fake-sqlite";
import { steps } from "../../../store/tables";
import { show } from "../../../ui/testing";
import { StandingRow } from "./standing-row";
import { useUnlessPaused } from "./use-standing";

jest.mock("../../../outbox/good-moments", () => ({ onGoodMoment: () => jest.fn() }));
jest.mock("expo-sqlite", () => jest.requireActual<object>("../../../store/fake-sqlite"));
jest.mock("expo-crypto", () => {
  const { randomUUID } = jest.requireActual<{ randomUUID: () => string }>("node:crypto");
  return { randomUUID };
});

jest.mock("@expo-google-fonts/national-park/useFonts", () => ({ useFonts: () => [true, null] }));
jest.mock(
  "react-native-safe-area-context",
  () => jest.requireActual<{ default: object }>("react-native-safe-area-context/jest/mock").default,
);

type Account = Extract<ActionResult<typeof loadMyAccount>, { ok: true }>["data"];

let database: Database;
let hasSignal: boolean;
let standing: Account["standing"];
let reads: Reads;

beforeEach(async () => {
  hasSignal = true;
  standing = "paused";
  jest.spyOn(globalThis, "fetch").mockImplementation(() => {
    if (!hasSignal) return Promise.reject(new TypeError("Network request failed"));
    const data: Account = {
      accountId: "11111111-1111-4111-8111-111111111111",
      firstName: "Pat",
      town: "Boise",
      findsWork: true,
      postsQuests: false,
      isIdVerified: true,
      standing,
    };
    return Promise.resolve(Response.json({ ok: true, data }));
  });
  database = await openDatabase(newFolder(), "ab".repeat(32), steps);
  reads = openPhone();
});

afterEach(async () => {
  await database.close();
  jest.restoreAllMocks();
});

const openPhone = () =>
  openReads({
    store: { accountId: "pat", read: database.read, write: database.write },
    signIn: { accountId: "pat", token: "pat-token" },
    serverUrl: "https://questing.test",
    onSignInEnded: jest.fn(),
    onUpdateNeeded: jest.fn(),
  });

const open = () =>
  show(
    <ReadsContext value={reads}>
      <NavigationContainer>
        <Post />
      </NavigationContainer>
    </ReadsContext>,
  );

const onSeeWhy = jest.fn();
const onStart = jest.fn();

function Post() {
  const unlessPaused = useUnlessPaused(onSeeWhy);
  return (
    <>
      <StandingRow onSeeWhy={onSeeWhy} />
      <Button
        title="Post a quest"
        onPress={() => {
          unlessPaused(onStart);
        }}
      />
    </>
  );
}

test("the row and the stop at the first tap work with no signal, and go once it is lifted", async () => {
  onSeeWhy.mockClear();
  const first = await open();
  await screen.findByText("Your account is paused");
  await first.unmount();
  hasSignal = false;
  reads = openPhone();
  const second = await open();
  await fireEvent.press(await screen.findByText("Your account is paused"));
  await fireEvent.press(screen.getByText("Post a quest"));
  expect(onSeeWhy).toHaveBeenCalledTimes(2);
  expect(onStart).not.toHaveBeenCalled();
  await second.unmount();

  hasSignal = true;
  standing = "fine";
  reads = openPhone();
  await open();
  await waitFor(() => {
    expect(screen.queryByText("Your account is paused")).toBeNull();
  });
  await act(() => Promise.resolve());
  await fireEvent.press(screen.getByText("Post a quest"));
  expect(onStart).toHaveBeenCalledTimes(1);
});
