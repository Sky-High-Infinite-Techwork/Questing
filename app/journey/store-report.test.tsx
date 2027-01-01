// The phone run's app once waited for its storage report to be answered before it opened. A connection
// that hung left it on the wrong screen, with nothing wrong in the app itself (job 787).
import { render, screen, waitFor } from "@testing-library/react-native";

import { Text } from "../theme/text";
import { ThemeProvider } from "../theme/theme";
import JourneyApp from "./journey-app";

jest.mock("expo-constants", () => ({
  expoConfig: { extra: { serverUrl: "https://questing.test", commit: "abc1234" } },
}));
jest.mock("expo-crypto", () => jest.requireActual<object>("../store/fake-crypto"));
jest.mock("expo-file-system", () => jest.requireActual<object>("../store/fake-files"));
jest.mock("expo-secure-store", () => jest.requireActual<object>("../store/fake-secure-store"));
jest.mock("expo-sqlite", () => jest.requireActual<object>("../store/fake-sqlite"));
jest.mock("./probe", () => ({}));
jest.mock("./outbox-check", () => ({
  watchStandIn: () => () => undefined,
  lookAtStandIn: () => false,
  people: null,
}));
// Only whether the app opens matters here, not what it opens on.
jest.mock("../App", () => ({ __esModule: true, default: () => mockApp() }));

function mockApp() {
  return (
    <ThemeProvider>
      <Text>The app is open</Text>
    </ThemeProvider>
  );
}

const ask = jest.spyOn(globalThis, "fetch").mockReturnValue(new Promise(() => undefined));

test("the app opens while its storage report is never answered", async () => {
  await render(<JourneyApp />);
  await waitFor(() => {
    expect(ask).toHaveBeenCalledWith(
      expect.stringContaining("https://questing.test/journey/store/"),
      expect.anything(),
    );
  });
  expect(await screen.findByText("The app is open")).toBeOnTheScreen();
});
