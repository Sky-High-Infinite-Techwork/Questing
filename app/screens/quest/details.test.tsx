import { screen } from "@testing-library/react-native";

import { show } from "../../ui/testing";
import { Details } from "./details";
import type { Quest } from "./places";
import { testQuest } from "./testing";

jest.mock("@expo-google-fonts/national-park/useFonts", () => ({ useFonts: () => [true, null] }));
jest.mock(
  "react-native-safe-area-context",
  () => jest.requireActual<{ default: object }>("react-native-safe-area-context/jest/mock").default,
);

const now = new Date("2027-06-10T16:00:00.000Z");
const read = (changes: Partial<Quest>) =>
  show(<Details quest={testQuest(changes)} now={now} milesAway={null} />);

test("a help request says it is unpaid", async () => {
  await read({ kind: "help", pay: null });
  expect(screen.getByText(/^Help requests are unpaid\. Dana picks who helps/)).toBeOnTheScreen();
});

test.each([
  [15, /Within 15 min\? Tap I’m here to claim it\.$/],
  [null, /The first person there gets this job\.$/],
])("first come with a claim range of %s says how to get it", async (claimRangeMinutes, words) => {
  await read({ hiring: { mode: "first_come", claimRangeMinutes } });
  expect(screen.getByText("First come")).toBeOnTheScreen();
  expect(screen.getByText(words)).toBeOnTheScreen();
  expect(screen.queryByText("Apply")).toBeNull();
});

test("once someone has the job, it no longer says how to get it", async () => {
  await read({ status: "booked", needsCheck: true });
  expect(screen.getByText("Paid job")).toBeOnTheScreen();
  expect(screen.queryByText("Apply")).toBeNull();
  expect(screen.queryByText(/picks who gets the job/)).toBeNull();
  expect(screen.queryByText(/background check/)).toBeNull();
});

test("a job in a home says it needs a background check", async () => {
  await read({ needsCheck: true });
  expect(screen.getByText(/needs a background check before you can apply\.$/)).toBeOnTheScreen();
});

test("it shows tools, materials, and an address once there is one", async () => {
  await read({
    materials: "poster_supplies",
    workerMaterialsAllowed: true,
    tools: [
      { name: "Post digger", source: "poster_has" },
      { name: "Gloves", source: "worker_brings" },
    ],
    exactPlace: {
      latitude: 43.6123,
      longitude: -116.2034,
      address: "12 Test Lane",
      town: "Boise",
      state: "ID",
    },
  });
  expect(screen.getByText("Dana has it · yours to use")).toBeOnTheScreen();
  expect(screen.getByText("Bring one")).toBeOnTheScreen();
  expect(
    screen.getByText(
      "Dana supplies the materials. You can offer to use your own, and Dana OKs them first.",
    ),
  ).toBeOnTheScreen();
  expect(screen.getByText("12 Test Lane\nBoise, ID")).toBeOnTheScreen();
});

test("what the poster left out is not shown as an empty card", async () => {
  await read({ description: "", proof: { photos: false, video: false, note: false } });
  expect(screen.getByText("Rebuild a garden fence")).toBeOnTheScreen();
  for (const words of ["What needs doing", "Tools", "Materials", "Address", /^Proof/])
    expect(screen.queryByText(words)).toBeNull();
});
