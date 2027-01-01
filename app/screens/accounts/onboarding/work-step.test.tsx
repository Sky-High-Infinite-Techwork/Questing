import { jobTypes } from "@questing/shared/job-types";
import { fireEvent, render, screen } from "@testing-library/react-native";
import { useState } from "react";
import { AccessibilityInfo, StyleSheet } from "react-native";

import { ThemeProvider } from "../../../theme/theme";
import { type Goals, WorkStep } from "./work-step";

jest.mock("@expo-google-fonts/national-park/useFonts", () => ({ useFonts: () => [true, null] }));
jest.mock(
  "react-native-safe-area-context",
  () => jest.requireActual<{ default: object }>("react-native-safe-area-context/jest/mock").default,
);

beforeEach(() => {
  jest.useFakeTimers();
  jest.spyOn(AccessibilityInfo, "isReduceMotionEnabled").mockResolvedValue(true);
});

afterEach(() => {
  jest.restoreAllMocks();
  jest.useRealTimers();
});

async function open() {
  const onNext = jest.fn<undefined, [Goals]>();
  const onBack = jest.fn();
  function Step() {
    const [goals, setGoals] = useState<Goals>({
      findsWork: false,
      postsQuests: false,
      jobTypes: [],
    });
    return (
      <WorkStep
        goals={goals}
        onChange={(change) => {
          setGoals((current) => ({ ...current, ...change }));
        }}
        onBack={onBack}
        onNext={() => {
          onNext(goals);
        }}
      />
    );
  }
  await render(
    <ThemeProvider>
      <Step />
    </ThemeProvider>,
  );
  return { onNext, onBack };
}

const next = () => fireEvent.press(screen.getByRole("button", { name: "Continue" }));
const toggle = (name: string) => fireEvent.press(screen.getByRole("checkbox", { name }));

test("someone who finds work picks the kinds they want", async () => {
  const { onNext } = await open();
  expect(screen.queryByText("What kind of work?")).toBeNull();
  await toggle("Find work");
  expect(screen.getByText("Pick a few")).toBeVisible();
  // Two goals and fifteen kinds of work.
  expect(screen.getAllByRole("checkbox")).toHaveLength(17);
  await toggle("Firewood");
  await toggle("Moving");
  await toggle("Firewood");
  await toggle("Pet care");
  expect(screen.getByText("2 picked")).toBeVisible();
  expect(screen.getByRole("checkbox", { name: "Moving" })).toBeChecked();
  expect(screen.getByRole("checkbox", { name: "Firewood" })).not.toBeChecked();
  await next();
  expect(onNext).toHaveBeenCalledWith({
    findsWork: true,
    postsQuests: false,
    jobTypes: ["Moving", "Pet care"],
  });
});

test("someone who only posts is not asked for kinds of work", async () => {
  const { onNext } = await open();
  await toggle("Post quests");
  expect(screen.queryByText("What kind of work?")).toBeNull();
  await next();
  expect(onNext).toHaveBeenCalledTimes(1);
});

test("Continue says what is missing until it is picked", async () => {
  const { onNext } = await open();
  await next();
  expect(screen.getByText("Pick at least one")).toBeVisible();
  await toggle("Find work");
  expect(screen.queryByText("Pick at least one")).toBeNull();
  await next();
  expect(screen.getByText("Pick a few kinds of work")).toBeVisible();
  expect(onNext).not.toHaveBeenCalled();
});

test("Back goes back", async () => {
  const { onBack } = await open();
  await fireEvent.press(screen.getByRole("button", { name: "Back" }));
  expect(onBack).toHaveBeenCalledTimes(1);
});

test("the count moves under the question when larger text fills the line", async () => {
  await open();
  await toggle("Find work");
  const question = screen.getByText("What kind of work?");
  // Tests have no real layout, so this pins the two styles that keep both readable.
  expect(StyleSheet.flatten(question.parent?.props.style)).toMatchObject({ flexWrap: "wrap" });
  expect(StyleSheet.flatten(question.props.style)).toMatchObject({ flexShrink: 1 });
});

/** The outline of every shape drawn in a control, without its colors. */
function outlines(name: string): string[] {
  const drawn: string[] = [];
  const look = (node: ReturnType<typeof screen.toJSON>) => {
    if (node === null || typeof node === "string") return;
    if (Array.isArray(node)) {
      node.forEach(look);
      return;
    }
    if (typeof node.props.d === "string") drawn.push(node.props.d);
    node.children.forEach((child) => {
      look(typeof child === "string" ? null : child);
    });
  };
  look(screen.getByRole("checkbox", { name }).toJSON());
  return drawn;
}

test("every choice shows it is picked by a check, not only by color", async () => {
  await open();
  const check = "M19.5 6.8 9.8 16.8 4.8 11.9";
  await toggle("Find work");
  for (const name of ["Post quests", ...jobTypes]) {
    const before = outlines(name);
    expect(before.length).toBeGreaterThan(0);
    expect(before).not.toContain(check);
    await toggle(name);
    expect(outlines(name)).toContain(check);
    await toggle(name);
    expect(outlines(name)).toEqual(before);
  }
  expect(outlines("Find work")).toContain(check);
});
