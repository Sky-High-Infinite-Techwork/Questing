// The trees, grass, flowers and hay bales in the meadow. Each is drawn at the ground, growing up.
import { Circle, Ellipse, G, Path } from "react-native-svg";

import type { Scene } from "./paint";

type Land = Scene["land"];

/** Moves a drawing to its spot, then sizes it. */
export const at = (x: number, y: number, size = 1) =>
  `translate(${String(x)} ${String(y)}) scale(${String(size)})`;

/** Spots are [across, down, size]. */
type Spot = readonly [number, number, number];

/** The eight petals of a daisy shape, as one path. */
function petals(long: number, wide: number, out: number): string {
  return Array.from({ length: 8 }, (_, index) => {
    const angle = index * 45;
    const [sin, cos] = [Math.sin((angle * Math.PI) / 180), Math.cos((angle * Math.PI) / 180)];
    const point = (distance: number) =>
      `${(sin * distance).toFixed(2)} ${(-cos * distance).toFixed(2)}`;
    const round = `${String(long)} ${String(wide)} ${String(angle - 90)} 1 1`;
    return `M${point(out - long)}A${round} ${point(out + long)}A${round} ${point(out - long)}z`;
  }).join("");
}

const PETALS = { yellow: petals(3, 1.7, 3.4), white: petals(2.6, 1.3, 2.9) };
const STEM = "M-.7 0Q-1.2 -9 0 -16L1 -16Q.2 -8 .8 0z";
/** The two blues sit side by side and swap on each row, getting smaller toward the tip. */
const LUPINE = [-7, -9.9, -12.8, -15.7, -18.6, -21.5].map((down, row) => ({
  down,
  out: 2.3 - row * 0.3,
  wide: 2.5 - row * 0.28,
  isSwapped: row % 2 === 1,
}));

const PLANTS = {
  grass: (land: Land) => (
    <Path
      d="M-5 0Q-6 -7 -9 -10Q-4 -8 -3 0zM-2.6 0Q-3 -10 -2 -15Q0 -9 .4 0zM.6 0Q2 -9 6 -13Q4.4 -6 3.6 0zM3.4 0Q6 -5 10 -7Q7 -3 6 0z"
      fill={land.grass}
    />
  ),
  yellowFlowers: (land: Land) => (
    <>
      <Path d={STEM} fill={land.grass} />
      <Path d="M-.4 -2Q-7 -3 -8 -9Q-2 -8 -.4 -2zM.4 -2Q7 -2 9 -7Q3 -8 .4 -2z" fill={land.grass} />
      <G transform="translate(0 -18)">
        <Path d={PETALS.yellow} fill={land.yellow} />
        <Circle r={2.1} fill={land.yellowHeart} />
      </G>
    </>
  ),
  blueFlowers: (land: Land) => (
    <>
      <Path d="M-.6 0V-22H.6V0z" fill={land.grass} />
      {LUPINE.map(({ down, out, wide, isSwapped }) => (
        <G key={down}>
          <Ellipse
            cx={-out}
            cy={down}
            rx={wide}
            ry={1.8}
            fill={isSwapped ? land.blueLight : land.blue}
          />
          <Ellipse
            cx={out}
            cy={down}
            rx={wide}
            ry={1.8}
            fill={isSwapped ? land.blue : land.blueLight}
          />
        </G>
      ))}
      <Path
        d="M0 -3Q-6 -4 -7 -8M0 -3Q6 -4 7 -8"
        stroke={land.grass}
        strokeWidth={1.3}
        strokeLinecap="round"
        fill="none"
      />
    </>
  ),
  redFlowers: (land: Land) => (
    <>
      <Path d={STEM} fill={land.grass} />
      <Path
        d="M.4 -13Q-5 -15 -4.6 -21Q-1.6 -18 -1 -17Q-1.6 -22 .4 -25.5Q2.6 -22 1.8 -17Q2.6 -19 5.4 -21Q5.6 -15 .4 -13z"
        fill={land.red}
      />
      <Path d="M.4 -13Q-2 -15 -1 -17Q-1.6 -22 .4 -25.5z" fill={land.redLight} />
    </>
  ),
  whiteFlowers: (land: Land) => (
    <>
      <Path d={STEM} fill={land.grass} />
      <G transform="translate(0 -17)">
        <Path d={PETALS.white} fill={land.white} />
        <Circle r={1.7} fill={land.whiteHeart} />
      </G>
    </>
  ),
  hayBales: (land: Land) => (
    <>
      <Path d="M-3 -10H4Q8 -10 8 -5T4 0H-3z" fill={land.hayShade} />
      <Ellipse cx={-3} cy={-5} rx={4.2} ry={5} fill={land.hay} />
      <Path d="M-3 -7.5A1.9 2.5 0 1 0 -1 -5" stroke={land.hayShade} strokeWidth={0.9} fill="none" />
    </>
  ),
};

type PlantName = keyof typeof PLANTS;
export type Meadow = Record<PlantName, readonly Spot[]>;

// prettier-ignore
export const FAR_MEADOW: Meadow = {
  grass: [[13, 67, .7], [46, 68, .7], [58, 68, .7], [88, 65, .6], [104, 64, .7], [145, 64, .8], [157, 64, .7], [187, 64, .5], [200, 63, .6], [234, 59, .8], [250, 59, .7], [281, 60, .6], [303, 62, .8], [327, 64, .6], [359, 66, .8], [380, 64, .6]],
  yellowFlowers: [[15, 68, .8], [71, 68, .7], [138, 66, .7], [199, 64, .8], [266, 61, .7], [325, 65, .7]],
  blueFlowers: [[19, 69, .7], [96, 66, .8], [147, 66, .8], [216, 63, .7], [274, 61, .6], [341, 66, .7]],
  redFlowers: [[77, 68, .7], [205, 64, .8], [333, 66, .8]],
  whiteFlowers: [[50, 70, .7], [112, 66, .6], [169, 66, .7], [238, 61, .9], [296, 63, .8], [365, 65, .7]],
  hayBales: [[128, 68, .9], [150, 70, 1], [200, 67, .9], [268, 64, .9], [292, 67, 1]],
};
// prettier-ignore
export const NEAR_MEADOW: Meadow = {
  grass: [[10, 76, 1], [102, 75, .9], [202, 72, .8], [286, 71, .8]],
  yellowFlowers: [[32, 78, .9], [160, 74, .9], [214, 71, .9], [348, 74, 1]],
  blueFlowers: [[52, 78, 1], [145, 74, 1], [245, 69, 1], [328, 74, 1]],
  redFlowers: [[69, 77, 1], [183, 74, .9], [265, 69, 1], [372, 74, .9]],
  whiteFlowers: [[112, 74, 1], [299, 72, 1]],
  hayBales: [],
};

/** Everything growing in one meadow, each as tall as the season has it. */
export function Plants({
  meadow,
  season,
  land,
}: {
  meadow: Meadow;
  season: Readonly<Record<PlantName, number>>;
  land: Land;
}) {
  return (Object.keys(PLANTS) as PlantName[])
    .filter((name) => season[name] > 0)
    .flatMap((name) =>
      meadow[name].map(([x, y, size]) => (
        <G key={`${name} ${String(x)}`} transform={at(x, y, size * season[name])}>
          {PLANTS[name](land)}
        </G>
      )),
    );
}

interface TreeProps {
  x: number;
  y: number;
  height: number;
  land: Land;
}

const PINE_SIDE =
  "M0 -46L3.1 -35.6L1.7 -37L6.2 -25.3L3.4 -26.7L9.3 -15L5.1 -16.3L12.4 -4.6L6.8 -6L0 -4z";

/** `snow` is how much sits on the branches, and `depth` how thick it is. */
export function Pine({
  x,
  y,
  height,
  land,
  snow,
  depth,
}: TreeProps & { snow: number; depth: number }) {
  return (
    <G transform={at(x, y, height / 46)}>
      <Path d={PINE_SIDE} transform="scale(-1 1)" fill={land.pine} />
      <Path d={PINE_SIDE} fill={land.pineShade} />
      <Path d="M-1.6 0V-5H1.6V0z" fill={land.wood} />
      {snow > 0 && (
        <Path
          d="M0 -43.5L-3.1 -35.6L-1.4 -37.3L0 -36.1L.9 -37.9zM0 -33.1L-6.2 -25.3L-2.8 -26.9L0 -25.8L1.9 -27.6zM0 -22.8L-9.3 -15L-4.2 -16.6L0 -15.4L2.8 -17.3zM0 -12.4L-12.4 -4.6L-5.6 -6.2L0 -5.1L3.7 -6.9z"
          fill={land.snowShade}
          stroke={land.snowShade}
          strokeWidth={depth * 2.6}
          strokeLinejoin="round"
          opacity={snow}
        />
      )}
    </G>
  );
}

/** `leaves` is how full the tree is, from bare (0) to full (1). */
export function Aspen({ x, y, height, land, leaves }: TreeProps & { leaves: number }) {
  return (
    <G transform={at(x, y, height / 38)}>
      <Path d="M-1.7 0L-1 -30.4H1L1.7 0z" fill={land.trunk} />
      <Path
        d="M-1 -16L-8 -25.1M.6 -13.7L8 -22.8M0 -22.8L-5 -33.4M0 -21.3L5 -31.9M0 -26.6V-37.2"
        stroke={land.trunk}
        strokeWidth={1.1}
        strokeLinecap="round"
      />
      {leaves > 0 && (
        <G transform={at(0, -26.6, leaves)}>
          <Ellipse cx={4.6} cy={5.3} rx={7.2} ry={8.1} fill={land.aspenShade} />
          <Ellipse cx={-5} cy={3.8} rx={7} ry={7.8} fill={land.aspen} />
          <Ellipse cx={2} cy={-3.8} rx={7.4} ry={8.3} fill={land.aspen} />
          <Ellipse cx={-2.6} cy={-7.6} rx={5} ry={5.6} fill={land.aspenLight} />
          <Ellipse cx={-6.4} cy={1.5} rx={3.6} ry={4} fill={land.aspenLight} />
        </G>
      )}
    </G>
  );
}
