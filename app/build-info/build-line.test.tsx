import { act, fireEvent, render, screen } from "@testing-library/react-native";
import * as Clipboard from "expo-clipboard";
import Constants from "expo-constants";
import { AppState, type AppStateStatus, StyleSheet, useColorScheme } from "react-native";

import { themeColors } from "../theme/colors";
import { ThemeProvider } from "../theme/theme";
import { BuildInfoProvider } from "./build-info";
import { BuildLine } from "./build-line";

jest.mock("@expo-google-fonts/national-park/useFonts", () => ({ useFonts: () => [true, null] }));
jest.mock("expo-constants", () => ({ __esModule: true, default: { expoConfig: null } }));
jest.mock("expo-clipboard", () => ({ setStringAsync: jest.fn() }));
jest.mock("react-native/Libraries/Utilities/useColorScheme", () => ({
  __esModule: true,
  default: jest.fn(),
}));

const ours = "a1b2c3d".padEnd(40, "0");
const other = "9f8e7d6".padEnd(40, "0");
const wakingWords = "The test site is waking up. This can take a minute.";
const noAnswerWords = "The test site didn't answer. Tap to try again.";

const site = jest.fn<Promise<string>, [signal: AbortSignal | null | undefined]>();
const copy = jest.mocked(Clipboard.setStringAsync);
let comeBack: (state: AppStateStatus) => void;

const answers = (commit: string) => () => Promise.resolve(JSON.stringify({ commit }));
const noSignal = () => Promise.reject(new TypeError("Network request failed"));
/** Like a site that is still waking. It holds the request until the app stops waiting. */
const holds = (signal?: AbortSignal | null) =>
  new Promise<string>((_, reject) => {
    signal?.addEventListener("abort", () => {
      reject(new Error("Aborted"));
    });
  });

beforeEach(() => {
  jest.useFakeTimers();
  jest.mocked(useColorScheme).mockReturnValue("light");
  site.mockReset();
  copy.mockReset().mockResolvedValue(true);
  jest.spyOn(globalThis, "fetch").mockImplementation(async (_url, options) => {
    const body = await site(options?.signal);
    return { text: () => Promise.resolve(body) } as Response;
  });
  jest.spyOn(AppState, "addEventListener").mockImplementation((_type, listener) => {
    comeBack = listener;
    return { remove: jest.fn() };
  });
});

afterEach(() => {
  jest.restoreAllMocks();
  jest.useRealTimers();
});

async function pass(seconds: number) {
  await act(async () => {
    await jest.advanceTimersByTimeAsync(seconds * 1000);
  });
}

async function open(extra: Record<string, unknown> = {}) {
  const config = {
    name: "Questing Test",
    slug: "questing",
    extra: { site: "test", commit: ours, serverUrl: "https://site.test", ...extra },
  };
  jest.replaceProperty(Constants, "expoConfig", config);
  await render(
    <ThemeProvider>
      <BuildInfoProvider>
        <BuildLine />
      </BuildInfoProvider>
    </ThemeProvider>,
  );
  await pass(0);
}

test("shows the app's commit and the server's, and asks our server for it", async () => {
  site.mockImplementation(answers(ours));
  await open();
  expect(screen.getByText("App a1b2c3d · Server a1b2c3d")).toBeVisible();
  expect(fetch).toHaveBeenCalledWith(
    "https://site.test/build",
    expect.objectContaining({ headers: { "x-questing-app-commit": ours } }),
  );
});

test("says so when the two are different versions", async () => {
  site.mockImplementation(answers(other));
  await open();
  expect(screen.getByText("App a1b2c3d · Server 9f8e7d6 (different versions)")).toBeVisible();
});

test("a screen reader says the ids letter by letter", async () => {
  site.mockImplementation(answers(other));
  await open();
  const label = "App A 1 B 2 C 3 D, Server 9 F 8 E 7 D 6 (different versions)";
  expect(screen.getByRole("button", { name: label })).toBeVisible();
});

test("shows only its own commit while it waits for the first answer", async () => {
  site.mockImplementation(holds);
  await open();
  expect(screen.getByText("App a1b2c3d · Server …")).toBeVisible();
  await pass(4.9);
  expect(screen.getByText("App a1b2c3d · Server …")).toBeVisible();
});

test("says the site is waking after 5 seconds, and shows its commit once it answers", async () => {
  site.mockImplementation(holds);
  await open();
  await pass(5);
  expect(screen.getByRole("button", { name: wakingWords })).toBeVisible();
  site.mockImplementation(answers(ours));
  await pass(20);
  expect(screen.getByText("App a1b2c3d · Server a1b2c3d")).toBeVisible();
});

test("the host's own page is not an answer", async () => {
  site.mockResolvedValue("<html>Starting</html>");
  await open();
  await pass(5);
  expect(screen.getByText(wakingWords)).toBeVisible();
});

test("gives up after 2 minutes, and a tap tries again", async () => {
  site.mockImplementation(holds);
  await open();
  await pass(119);
  expect(screen.getByText(wakingWords)).toBeVisible();
  await pass(5);
  expect(screen.getByText(noAnswerWords)).toBeVisible();
  const asked = site.mock.calls.length;
  await pass(300);
  expect(site).toHaveBeenCalledTimes(asked);

  site.mockImplementation(answers(ours));
  await fireEvent.press(screen.getByRole("button"));
  await pass(0);
  expect(screen.getByText("App a1b2c3d · Server a1b2c3d")).toBeVisible();
  expect(copy).not.toHaveBeenCalled();
});

test("says there is no signal, and notices by itself when it is back", async () => {
  site.mockImplementation(noSignal);
  await open();
  expect(screen.getByText("App a1b2c3d · Server: no signal")).toBeVisible();
  site.mockImplementation(answers(ours));
  await pass(15);
  expect(screen.getByText("App a1b2c3d · Server a1b2c3d")).toBeVisible();
});

test("checks again when the person comes back to the app", async () => {
  site.mockImplementation(answers(ours));
  await open();
  site.mockImplementation(answers(other));
  await act(async () => {
    comeBack("active");
    await jest.advanceTimersByTimeAsync(0);
  });
  expect(screen.getByText("App a1b2c3d · Server 9f8e7d6 (different versions)")).toBeVisible();
});

test("a late answer to an older check changes nothing", async () => {
  let answerLate: (body: string) => void = () => undefined;
  site.mockImplementationOnce(() => new Promise((answer) => (answerLate = answer)));
  site.mockImplementation(answers(ours));
  await open();
  await act(async () => {
    comeBack("active");
    await jest.advanceTimersByTimeAsync(0);
    answerLate(JSON.stringify({ commit: other }));
    await jest.advanceTimersByTimeAsync(0);
  });
  expect(screen.getByText("App a1b2c3d · Server a1b2c3d")).toBeVisible();
});

test("a tap copies both, and says so for a moment", async () => {
  site.mockImplementation(answers(ours));
  await open();
  await fireEvent.press(screen.getByRole("button"));
  await pass(0);
  expect(copy).toHaveBeenCalledWith("App a1b2c3d · Server a1b2c3d");
  expect(screen.getByText("Copied")).toBeVisible();
  await pass(1.5);
  expect(screen.getByText("App a1b2c3d · Server a1b2c3d")).toBeVisible();
});

test("never says it copied when the phone refused", async () => {
  site.mockImplementation(answers(ours));
  copy.mockRejectedValue(new Error("no"));
  await open();
  await fireEvent.press(screen.getByRole("button"));
  await pass(0);
  expect(screen.queryByText("Copied")).toBeNull();
});

test("a build with no server address says so and asks no one", async () => {
  await open({ serverUrl: undefined });
  expect(screen.getByText("App a1b2c3d · No test site yet")).toBeVisible();
  expect(fetch).not.toHaveBeenCalled();
});

test("a build made on someone's computer says local", async () => {
  await open({ commit: "local", serverUrl: undefined });
  expect(screen.getByText("App local · No test site yet")).toBeVisible();
});

test("the real app shows nothing and asks no one", async () => {
  await open({ site: "live" });
  expect(screen.queryByRole("button")).toBeNull();
  expect(fetch).not.toHaveBeenCalled();
});

const everyState = [
  { words: "App a1b2c3d · Server …", answer: holds, after: 0 },
  { words: wakingWords, answer: holds, after: 5 },
  { words: noAnswerWords, answer: holds, after: 125 },
  { words: "App a1b2c3d · Server: no signal", answer: noSignal, after: 0 },
  { words: "App a1b2c3d · Server a1b2c3d", answer: answers(ours), after: 0 },
  {
    words: "App a1b2c3d · Server 9f8e7d6 (different versions)",
    answer: answers(other),
    after: 0,
  },
];

describe.each(["light", "dark"] as const)("on a phone set to %s", (mode) => {
  test.each(everyState)('"$words" can be read, and grows', async ({ words, answer, after }) => {
    jest.mocked(useColorScheme).mockReturnValue(mode);
    site.mockImplementation(answer);
    await open();
    await pass(after);

    const line = screen.getByText(words);
    expect(StyleSheet.flatten(line.props.style as object)).toMatchObject({
      color: themeColors.harbor[mode].muted,
    });
    // With large text the words wrap, so nothing may cut them off or hold the line at one height.
    expect(line.props).not.toHaveProperty("numberOfLines");
    expect(line.props).not.toHaveProperty("maxFontSizeMultiplier");
    expect(line.props.allowFontScaling).not.toBe(false);
    const box = StyleSheet.flatten(screen.getByRole("button").props.style as object);
    expect(box).toMatchObject({ minHeight: 44 });
    expect(box).not.toHaveProperty("height");
    expect(box).not.toHaveProperty("maxHeight");
  });
});
