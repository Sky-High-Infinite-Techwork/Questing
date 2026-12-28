import { render, screen } from "@testing-library/react-native";

import { ThemeProvider } from "../theme/theme";
import { SkyText } from "./sky-text";

jest.mock("@expo-google-fonts/national-park/useFonts", () => ({ useFonts: () => [true, null] }));

test("small words get more shadow, and a screen reader still reads them once", async () => {
  await render(
    <ThemeProvider>
      <SkyText kind="label">Saturday, December 26</SkyText>
    </ThemeProvider>,
  );
  expect(screen.getAllByText("Saturday, December 26")).toHaveLength(1);
  expect(
    screen.getAllByText("Saturday, December 26", { includeHiddenElements: true }),
  ).toHaveLength(3);
});

test("big words are drawn once", async () => {
  await render(
    <ThemeProvider>
      <SkyText kind="screenTitle">Good evening</SkyText>
    </ThemeProvider>,
  );
  expect(screen.getAllByText("Good evening", { includeHiddenElements: true })).toHaveLength(1);
});
