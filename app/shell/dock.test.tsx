import { createBottomTabNavigator } from "@react-navigation/bottom-tabs";
import { NavigationContainer, useNavigation } from "@react-navigation/native";
import { fireEvent, render, screen, within } from "@testing-library/react-native";
import { useEffect } from "react";
import { SafeAreaProvider } from "react-native-safe-area-context";

import { ThemeProvider } from "../theme/theme";
import { Dock } from "./dock";

jest.mock("@expo-google-fonts/national-park/useFonts", () => ({ useFonts: () => [true, null] }));
jest.mock(
  "react-native-safe-area-context",
  () => jest.requireActual<{ default: object }>("react-native-safe-area-context/jest/mock").default,
);

const Tab = createBottomTabNavigator();
const onTabPress = jest.fn();

function Screen() {
  const navigation = useNavigation();
  useEffect(() => navigation.addListener("tabPress" as never, onTabPress), [navigation]);
  return null;
}

async function showDock() {
  await render(
    <ThemeProvider>
      <SafeAreaProvider>
        <NavigationContainer>
          <Tab.Navigator tabBar={(props) => <Dock {...props} />}>
            <Tab.Screen name="Home" component={Screen} />
            <Tab.Screen name="Quests" component={Screen} options={{ tabBarBadge: "" }} />
          </Tab.Navigator>
        </NavigationContainer>
      </SafeAreaProvider>
    </ThemeProvider>,
  );
}

test("a tab with a badge says there is something new", async () => {
  await showDock();
  expect(screen.getByRole("tab", { name: "Quests, something new" })).toBeVisible();
  expect(screen.getByRole("tab", { name: "Home" })).toBeVisible();
});

test("tapping the current tab tells its screen, so it can scroll to the top", async () => {
  await showDock();
  await fireEvent.press(screen.getByRole("tab", { name: "Home" }));
  expect(onTabPress).toHaveBeenCalledTimes(1);
});

test("the tab names are bigger than 12, so they are easy to read", async () => {
  await showDock();
  const home = within(screen.getByRole("tab", { name: "Home" }));
  expect(home.getByText("Home")).toHaveStyle({ fontSize: 13 });
});
