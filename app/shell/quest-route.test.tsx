// Quest details opens over the tabs. No screen links to it yet, so a stand-in Home does.
import { useNavigation, type NavigationProp } from "@react-navigation/native";
import { fireEvent, render, screen } from "@testing-library/react-native";
import type { ComponentProps } from "react";
import { Button, Text } from "react-native";

import type { Quest } from "../screens/quest/quest";
import { ThemeProvider } from "../theme/theme";
import type { Routes } from "./routes";
import { Shell } from "./shell";

jest.mock("@expo-google-fonts/national-park/useFonts", () => ({ useFonts: () => [true, null] }));
jest.mock(
  "react-native-safe-area-context",
  () => jest.requireActual<{ default: object }>("react-native-safe-area-context/jest/mock").default,
);
jest.mock("../session/use-sign-in", () => ({ useSignIn: () => ({ place: { at: "home" } }) }));
jest.mock("../screens/home/home", () => ({ Home: () => <MockHome /> }));
jest.mock("../screens/quest/quest", () => ({
  Quest: (props: ComponentProps<typeof Quest>) => <MockQuest {...props} />,
}));

function MockHome() {
  const navigation = useNavigation<NavigationProp<Routes>>();
  const open = () => {
    navigation.navigate("Quest", { questId: "q1" });
  };
  return <Button title="Open the quest" onPress={open} />;
}

function MockQuest({ questId, isPaused, onBack, onFindWork }: ComponentProps<typeof Quest>) {
  return (
    <>
      <Text>{`Quest ${questId}, ${isPaused ? "paused" : "in sight"}`}</Text>
      <Button title="Back" onPress={onBack} />
      <Button title="Find work" onPress={onFindWork} />
    </>
  );
}

beforeEach(async () => {
  await render(
    <ThemeProvider>
      <Shell />
    </ThemeProvider>,
  );
  await fireEvent.press(screen.getByText("Open the quest"));
  expect(screen.getByText("Quest q1, in sight")).toBeOnTheScreen();
});

test("Back closes the quest and shows the tab it was opened from", async () => {
  await fireEvent.press(screen.getByText("Back"));
  expect(screen.queryByText(/^Quest q1/, { includeHiddenElements: true })).toBeNull();
  expect(screen.getByRole("tab", { name: "Home" })).toBeSelected();
});

test("Find work closes the quest and opens the map", async () => {
  await fireEvent.press(screen.getByText("Find work"));
  expect(screen.queryByText(/^Quest q1/, { includeHiddenElements: true })).toBeNull();
  expect(screen.getByRole("tab", { name: "Map" })).toBeSelected();
});
