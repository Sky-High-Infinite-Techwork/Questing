// The picture for each kind of work: a small mountain scene in the colors of the theme.
import type { Palette } from "@questing/shared/choices";
import type { JobType } from "@questing/shared/job-types";
import { memo } from "react";
import { StyleSheet, View } from "react-native";
import { type JsxAST, parse, SvgAst } from "react-native-svg";

import type { ShownMode } from "../theme/colors";
import { useTheme } from "../theme/theme";
import { jobColors } from "./job-colors";
import { SCENES } from "./job-scenes";

type SceneName = keyof typeof SCENES;

const sceneOf: Record<JobType, SceneName> = {
  Landscaping: "leaf",
  "Yard cleanup": "leaf",
  "Snow removal": "snow",
  Moving: "box",
  "General labor": "tools",
  Handyman: "tools",
  Fencing: "fence",
  Painting: "paint",
  Cleaning: "house",
  Firewood: "wood",
  "Farm and ranch": "hay",
  "Pet care": "paw",
  "Tech help": "phone",
  Errands: "cart",
  Childcare: "home",
};

const HALO =
  '<radialGradient id="ghalo"><stop offset="0" stop-color="#FFE3AE" stop-opacity=".7"/><stop offset="1" stop-color="#FFE3AE" stop-opacity="0"/></radialGradient>';

// Reading a scene takes a moment, and a list shows the same few again and again, so each is read once.
const read = new Map<string, JsxAST | null>();

function sceneFor(scene: SceneName, palette: Palette, mode: ShownMode): JsxAST | null {
  const key = `${scene} ${palette} ${mode}`;
  let ast = read.get(key);
  if (ast === undefined) {
    const colors: Record<string, string> = jobColors[palette][mode];
    const shapes = SCENES[scene].replace(
      /var\(--(\w+)\)/g,
      (_, name: string) => colors[name] ?? "",
    );
    ast = parse(
      `<svg viewBox="0 0 320 400" preserveAspectRatio="xMidYMax slice"><defs>${HALO}</defs>${shapes}</svg>`,
    );
    read.set(key, ast);
  }
  return ast;
}

interface Props {
  jobType: JobType;
  width: number;
  height: number;
  /** The corners, when it isn't a square-cornered picture across the screen. */
  radius?: number;
}

/** Fills its box from the bottom up, so a small one keeps the work in view. It only decorates, so screen readers skip it. */
export const JobPicture = memo(function JobPicture({ jobType, width, height, radius = 0 }: Props) {
  const { appearance, colorMode } = useTheme();
  const { palette } = appearance;
  const { sk1, sk2, sk3 } = jobColors[palette][colorMode];
  return (
    <View
      testID={`job picture: ${jobType}`}
      style={[
        styles.box,
        {
          width,
          height,
          borderRadius: radius,
          backgroundImage: `linear-gradient(to bottom, ${sk1}, ${sk2} 26%, ${sk3} 50%)`,
        },
      ]}
      pointerEvents="none"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    >
      <SvgAst ast={sceneFor(sceneOf[jobType], palette, colorMode)} override={{ width, height }} />
    </View>
  );
});

const styles = StyleSheet.create({ box: { overflow: "hidden" } });
