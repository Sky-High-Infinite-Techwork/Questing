import { jobTypes } from "@questing/shared/job-types";
import { fireEvent, screen } from "@testing-library/react-native";
import { StyleSheet } from "react-native";

import { useTheme } from "../theme/theme";
import { Button } from "./button";
import { jobColors } from "./job-colors";
import { JobPicture } from "./job-picture";
import { SCENES } from "./job-scenes";
import { show } from "./testing";

jest.mock("@expo-google-fonts/national-park/useFonts", () => ({ useFonts: () => [true, null] }));
jest.mock(
  "react-native-safe-area-context",
  () => jest.requireActual<{ default: object }>("react-native-safe-area-context/jest/mock").default,
);

const colorNames = Object.values(SCENES).flatMap((scene) =>
  [...scene.matchAll(/var\(--(\w+)\)/g)].map(([, name = ""]) => name),
);
const everyTheme = (["harbor", "sage"] as const).flatMap((palette) =>
  (["light", "dark"] as const).map((mode) => ({ palette, mode })),
);

test.each(everyTheme)("$palette $mode has a color for everything in the scenes", (theme) => {
  const colors: Record<string, string> = jobColors[theme.palette][theme.mode];
  expect(
    [...new Set(colorNames)].filter((name) => !/^#[0-9A-F]{6}$/i.test(colors[name] ?? "")),
  ).toEqual([]);
});

test.each(jobTypes)("%s has a picture that screen readers skip", async (jobType) => {
  await show(<JobPicture jobType={jobType} width={56} height={56} radius={18} />);
  expect(screen.queryByTestId(`job picture: ${jobType}`)).toBeNull();
  const picture = screen.getByTestId(`job picture: ${jobType}`, { includeHiddenElements: true });
  expect(StyleSheet.flatten(picture.props.style)).toMatchObject({
    width: 56,
    height: 56,
    borderRadius: 18,
  });
});

function Switcher() {
  const { changeAppearance } = useTheme();
  return (
    <>
      <Button
        label="Go dark Sage"
        onPress={() => {
          changeAppearance({ palette: "sage", colorMode: "dark" });
        }}
      />
      <JobPicture jobType="Fencing" width={390} height={488} />
    </>
  );
}

test("the picture follows the theme", async () => {
  await show(<Switcher />);
  const drawn = () => JSON.stringify(screen.toJSON());
  expect(drawn()).toContain(jobColors.harbor.light.sk1);
  await fireEvent.press(screen.getByRole("button", { name: "Go dark Sage" }));
  expect(drawn()).toContain(jobColors.sage.dark.sk1);
  expect(drawn()).not.toContain(jobColors.harbor.light.sk1);
  expect(drawn()).not.toContain("var(");
});
