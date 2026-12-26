import { useFonts } from "@expo-google-fonts/national-park/useFonts";
import { fireEvent, render, screen } from "@testing-library/react-native";
import {
  Appearance as PhoneAppearance,
  Pressable,
  StyleSheet,
  useColorScheme,
  useWindowDimensions,
} from "react-native";

import { themeColors } from "./colors";
import { Text } from "./text";
import { type Appearance, ThemeProvider, useTheme } from "./theme";

jest.mock("@expo-google-fonts/national-park/useFonts", () => ({ useFonts: jest.fn() }));
jest.mock("react-native/Libraries/Utilities/useColorScheme", () => ({
  __esModule: true,
  default: jest.fn(),
}));
jest.mock("react-native/Libraries/Utilities/useWindowDimensions", () => ({
  __esModule: true,
  default: jest.fn(),
}));

function setPhone({
  mode = "light",
  fontScale = 1,
}: {
  mode?: "light" | "dark";
  fontScale?: number;
}) {
  jest.mocked(useColorScheme).mockReturnValue(mode);
  jest
    .mocked(useWindowDimensions)
    .mockReturnValue({ width: 390, height: 844, scale: 3, fontScale });
}

/** One line of text, with a button that makes the given change in Appearance. */
function Sample({ change = {} }: { change?: Partial<Appearance> }) {
  const { changeAppearance } = useTheme();
  return (
    <Pressable
      onPress={() => {
        changeAppearance(change);
      }}
    >
      <Text kind="body">Mow the lawn</Text>
    </Pressable>
  );
}

async function show(change?: Partial<Appearance>) {
  await render(
    <ThemeProvider>
      <Sample {...(change ? { change } : {})} />
    </ThemeProvider>,
  );
}

function textStyle() {
  return StyleSheet.flatten(screen.getByText("Mow the lawn").props.style as object) as {
    color: string;
    fontFamily?: string;
    fontSize: number;
    fontWeight?: string;
  };
}

beforeEach(() => {
  jest.mocked(useFonts).mockReturnValue([true, null]);
  jest.spyOn(PhoneAppearance, "setColorScheme").mockImplementation(() => undefined);
  setPhone({});
});

afterEach(() => {
  jest.restoreAllMocks();
});

test("starts as Harbor and follows the phone's light or dark setting", async () => {
  await show();
  expect(textStyle().color).toBe(themeColors.harbor.light.ink);

  setPhone({ mode: "dark" });
  await screen.rerender(
    <ThemeProvider>
      <Sample />
    </ThemeProvider>,
  );
  expect(textStyle().color).toBe(themeColors.harbor.dark.ink);
});

test("a picked theme wins over the phone, and the phone's own controls match it", async () => {
  await show({ palette: "sage", colorMode: "dark" });
  expect(PhoneAppearance.setColorScheme).toHaveBeenLastCalledWith("unspecified");

  await fireEvent.press(screen.getByText("Mow the lawn"));

  expect(textStyle().color).toBe(themeColors.sage.dark.ink);
  expect(PhoneAppearance.setColorScheme).toHaveBeenLastCalledWith("dark");
});

test("going back to Auto follows the phone again", async () => {
  setPhone({ mode: "dark" });
  await show({ colorMode: "light" });
  await fireEvent.press(screen.getByText("Mow the lawn"));
  expect(textStyle().color).toBe(themeColors.harbor.light.ink);

  await screen.rerender(
    <ThemeProvider>
      <Sample change={{ colorMode: "auto" }} />
    </ThemeProvider>,
  );
  await fireEvent.press(screen.getByText("Mow the lawn"));
  expect(textStyle().color).toBe(themeColors.harbor.dark.ink);
  expect(PhoneAppearance.setColorScheme).toHaveBeenLastCalledWith("unspecified");
});

test("changing one choice keeps the others", async () => {
  await show({ largerText: true });
  await fireEvent.press(screen.getByText("Mow the lawn"));
  expect(textStyle()).toMatchObject({ color: themeColors.harbor.light.ink, fontSize: 14 * 1.24 });
});

test("larger text never makes text smaller, or doubles up on a phone set to big text", async () => {
  setPhone({ fontScale: 1.5 });
  await show({ largerText: true });
  await fireEvent.press(screen.getByText("Mow the lawn"));
  expect(textStyle().fontSize).toBe(14);
});

test("waits for the typeface before showing words", async () => {
  jest.mocked(useFonts).mockReturnValue([false, null]);
  await show();
  expect(screen.queryByText("Mow the lawn")).toBeNull();
});

test("still shows words, in the phone's typeface, when ours cannot load", async () => {
  jest.mocked(useFonts).mockReturnValue([false, new Error("no font")]);
  await show();
  expect(textStyle().fontFamily).toBeUndefined();
  expect(textStyle().fontWeight).toBe("400");
});

test("useTheme says what is wrong when the provider is missing", async () => {
  jest.spyOn(console, "error").mockImplementation(() => undefined);
  await expect(render(<Text>Alone</Text>)).rejects.toThrow("ThemeProvider");
});
