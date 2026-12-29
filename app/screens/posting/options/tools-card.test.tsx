import type { JobType } from "@questing/shared/job-types";
import { fireEvent, screen } from "@testing-library/react-native";
import { useState } from "react";
import { AccessibilityInfo } from "react-native";

import { show } from "../../../ui/testing";
import { ToastProvider } from "../../../ui/toast";
import type { Tool } from "./options";
import { ToolsCard } from "./tools-card";

jest.mock("@expo-google-fonts/national-park/useFonts", () => ({ useFonts: () => [true, null] }));
jest.mock(
  "react-native-safe-area-context",
  () => jest.requireActual<{ default: object }>("react-native-safe-area-context/jest/mock").default,
);

let say: jest.SpyInstance;

beforeEach(() => {
  jest.useFakeTimers();
  say = jest.spyOn(AccessibilityInfo, "announceForAccessibility").mockReturnValue();
});

afterEach(() => {
  say.mockRestore();
  jest.useRealTimers();
});

const rake: Tool = { name: "Rake", source: "worker_brings" };

/** Holds the list the way the form will. Gives what the form has now. */
async function open(start: Tool[], jobType: JobType = "Yard cleanup") {
  let latest = start;
  function Form() {
    const [tools, setTools] = useState(start);
    latest = tools;
    return <ToolsCard tools={tools} jobType={jobType} onChange={setTools} />;
  }
  await show(
    <ToastProvider>
      <Form />
    </ToastProvider>,
  );
  return () => latest;
}

const press = (name: string) => fireEvent.press(screen.getByRole("button", { name }));
const type = (words: string) => fireEvent.changeText(screen.getByLabelText("Add a tool"), words);

test("the usual tools that aren't listed are suggested", async () => {
  const form = await open([rake]);
  expect(screen.getByText("Tools for the job · 1")).toBeVisible();
  expect(screen.getByRole("radio", { name: "Worker brings, Rake" })).toBeChecked();
  expect(screen.queryByRole("button", { name: "Add Rake" })).toBeNull();
  await press("Add Gloves");
  expect(form().map((tool) => tool.name)).toEqual(["Rake", "Gloves"]);
  expect(screen.queryByRole("button", { name: "Add Gloves" })).toBeNull();
  expect(say).toHaveBeenCalledWith("Gloves added");
});

test("a kind of work suggests five tools at most, and none when it has no usual ones", async () => {
  await open([], "Landscaping");
  expect(screen.getAllByRole("button", { name: /^Add ./ })).toHaveLength(5);
  await open([], "Tech help");
  expect(screen.queryByText("Common for Tech help")).toBeNull();
  expect(screen.getByText("No tools listed. Workers will just show up ready.")).toBeVisible();
});

test("the poster says which tools they have, and takes one off", async () => {
  const form = await open([rake]);
  await press("Add Gloves");
  await fireEvent.press(screen.getByRole("radio", { name: "I have it, Rake" }));
  expect(form()).toEqual([
    { name: "Rake", source: "poster_has" },
    { name: "Gloves", source: "worker_brings" },
  ]);
  expect(screen.getByText("Worker can use yours")).toBeVisible();
  await press("Remove Rake");
  await press("Remove Gloves");
  expect(form()).toEqual([]);
});

test("a typed tool goes in without the spaces around it, from the button or the keyboard", async () => {
  const form = await open([]);
  await type("  Ladder ");
  await press("Add");
  expect(screen.getByLabelText("Add a tool")).toHaveProp("value", "");
  await type("Tarp");
  await fireEvent(screen.getByLabelText("Add a tool"), "submitEditing", {});
  await type("   ");
  await press("Add");
  expect(form()).toEqual([
    { name: "Ladder", source: "worker_brings" },
    { name: "Tarp", source: "worker_brings" },
  ]);
  expect(screen.getByLabelText("Add a tool")).toHaveProp("maxLength", 60);
});

test("a repeat is not added again, however it is written", async () => {
  const form = await open([rake]);
  await type("rAKE");
  await press("Add");
  expect(screen.getByText("Rake is already on the list")).toBeTruthy();
  expect(screen.getByLabelText("Add a tool")).toHaveProp("value", "");
  expect(form()).toEqual([rake]);
});

test("a full list takes no more, and keeps what was typed", async () => {
  const tools = Array.from({ length: 50 }, (_, index) => ({
    name: `Tool ${String(index)}`,
    source: "worker_brings" as const,
  }));
  const form = await open(tools);
  await type("Ladder");
  await press("Add");
  expect(screen.getByText("You can list up to 50 tools.")).toBeTruthy();
  expect(screen.getByLabelText("Add a tool")).toHaveProp("value", "Ladder");
  expect(form()).toHaveLength(50);
});
