import { fireEvent, screen } from "@testing-library/react-native";
import { type ComponentProps, useState } from "react";

import { useFeature } from "../../../flags/use-feature";
import { show } from "../../../ui/testing";
import { ToastProvider } from "../../../ui/toast";
import { type Job, newOptions, type Options } from "./options";
import { OptionsStep } from "./options-step";

jest.mock("../../../flags/use-feature", () => ({ useFeature: jest.fn(() => false) }));
jest.mock("@expo-google-fonts/national-park/useFonts", () => ({ useFonts: () => [true, null] }));
jest.mock(
  "react-native-safe-area-context",
  () => jest.requireActual<{ default: object }>("react-native-safe-area-context/jest/mock").default,
);

beforeEach(() => {
  jest.useFakeTimers();
  jest.mocked(useFeature).mockReturnValue(false);
});

afterEach(() => {
  jest.useRealTimers();
});

interface Start extends Partial<Omit<ComponentProps<typeof OptionsStep>, "options" | "job">> {
  options?: Partial<Options>;
  job?: Partial<Job>;
}

/** Holds the answers the way the form will. Gives what the form has now. */
async function open({ options, job, ...rest }: Start = {}) {
  let latest: Options = { ...newOptions, ...options };
  function Form() {
    const [held, setHeld] = useState(latest);
    latest = held;
    return (
      <OptionsStep
        options={held}
        onChange={(change) => {
          setHeld((current) => ({ ...current, ...change }));
        }}
        job={{ jobType: "Yard cleanup", kind: "paid", hiringMode: "apply", ...job }}
        {...rest}
      />
    );
  }
  await show(
    <ToastProvider>
      <Form />
    </ToastProvider>,
  );
  return () => latest;
}

const box = (name: string) => screen.getByRole("checkbox", { name });
const toggle = (name: string) => screen.getByRole("switch", { name });

const CHECK = "Inside a home, or caring for a person";
const COUNTER = "Allow counter-offers";
const OWN = "Workers can bring their own";
const VIDEO = "Short video walkthrough";

test("proof starts with photos and a note, and all of it can be off", async () => {
  const form = await open();
  expect(box("Before + after photos")).toBeChecked();
  expect(box("Written note when done")).toBeChecked();
  await fireEvent.press(box("Before + after photos"));
  await fireEvent.press(box("Written note when done"));
  expect(form().proof).toEqual({ photos: false, video: false, note: false });
});

test("a video can't be asked for until the video switch is on", async () => {
  await open();
  expect(screen.queryByRole("checkbox", { name: VIDEO })).toBeNull();
  expect(useFeature).toHaveBeenCalledWith("video");
});

test("with the video switch on, a video is offered and starts off", async () => {
  jest.mocked(useFeature).mockReturnValue(true);
  const form = await open();
  expect(box(VIDEO)).not.toBeChecked();
  await fireEvent.press(box(VIDEO));
  expect(form().proof.video).toBe(true);
});

test("a post that already asks for a video keeps it, and can change its mind both ways", async () => {
  const form = await open({
    options: { proof: { photos: true, video: true, note: false } },
    alreadyAsksForVideo: true,
  });
  await fireEvent.press(box("Written note when done"));
  expect(form().proof).toEqual({ photos: true, video: true, note: true });
  await fireEvent.press(box(VIDEO));
  expect(form().proof.video).toBe(false);
  await fireEvent.press(box(VIDEO));
  expect(form().proof.video).toBe(true);
});

test.each<Partial<Job>>([{ kind: "help" }, { hiringMode: "first_come" }])(
  "counter-offers are not offered for %j",
  async (job) => {
    await open({ job });
    expect(screen.queryByRole("switch", { name: COUNTER })).toBeNull();
    expect(toggle(CHECK)).toBeVisible();
  },
);

test("the switches turn on and off", async () => {
  const form = await open();
  expect(toggle(COUNTER)).toBeChecked();
  expect(toggle(CHECK)).not.toBeChecked();
  await fireEvent.press(toggle(COUNTER));
  await fireEvent.press(toggle(CHECK));
  await fireEvent.press(toggle("Don’t showcase this job"));
  expect(form()).toMatchObject({
    counterOffersAllowed: false,
    needsCheck: true,
    dontShowcase: true,
  });
  expect(
    screen.getByText("The worker can’t put these photos on their public profile."),
  ).toBeVisible();
});

test("Childcare keeps the background check on, and a tap says why", async () => {
  const form = await open({ job: { jobType: "Childcare" } });
  expect(toggle(CHECK)).toBeChecked();
  // A control marked as off can't be tapped with a screen reader, so nobody there would hear why.
  expect(toggle(CHECK)).toBeEnabled();
  await fireEvent.press(toggle(CHECK));
  expect(screen.getByText("Childcare always needs a background check.")).toBeTruthy();
  expect(form().needsCheck).toBe(false);
});

test("a waiting offer locks the background check, and a tap says why", async () => {
  const form = await open({ hasOffers: true });
  await fireEvent.press(toggle(CHECK));
  expect(
    screen.getByText("People have already offered on this. Post a new quest to change that."),
  ).toBeTruthy();
  expect(form().needsCheck).toBe(false);
  // Offers don't lock the rest.
  await fireEvent.press(toggle(COUNTER));
  expect(form().counterOffersAllowed).toBe(false);
});

test("workers can bring their own materials only when the job needs some", async () => {
  const form = await open();
  expect(screen.getByRole("radio", { name: "No materials needed" })).toBeChecked();
  expect(screen.queryByRole("switch", { name: OWN })).toBeNull();
  await fireEvent.press(screen.getByRole("radio", { name: "Worker buys · I pay back" }));
  expect(form().materials).toBe("worker_buys");
  expect(toggle(OWN)).toBeChecked();
  await fireEvent.press(toggle(OWN));
  expect(form().workerMaterialsAllowed).toBe(false);
});

test("the usual tool is listed until the person takes it off, and doesn't come back", async () => {
  const form = await open();
  expect(screen.getByText("Tools for the job · 1")).toBeVisible();
  expect(form().tools).toBeNull();
  await fireEvent.press(screen.getByRole("button", { name: "Remove Rake" }));
  expect(form().tools).toEqual([]);
  expect(screen.getByText("No tools listed. Workers will just show up ready.")).toBeVisible();
});
