// The mountain valley behind a screen's heading. It follows the season, the hour and the weather.
import { memo } from "react";
import { Animated, StyleSheet, View } from "react-native";
import Svg, { Circle, Defs, G, LinearGradient, Path, Stop } from "react-native-svg";

import { useReduceMotion } from "../theme/motion";
import { useTheme } from "../theme/theme";
import { Clouds, FallingAir, useClock } from "./air";
import { MOUNTAINS } from "./mountains";
import type { Scene } from "./paint";
import { Aspen, at, FAR_MEADOW, NEAR_MEADOW, Pine, Plants } from "./plants";
import type { Season } from "./seasons";
import type { ArcPoint } from "./sun";
import type { ValleyView } from "./use-view";

/** The scene is drawn 390 by 490, then sized to the screen's width. */
const WIDTH = 390;
const HEIGHT = 490;
/** How much of the scene's foot hangs below the heading. */
const OVERHANG = 26;
const RANGE_TOP = 206;
const MEADOW_TOP = 270;
/** Where each range's peaks and feet are, for its colors. */
const RANGE_HEIGHTS = [
  [52, 126],
  [26, 128],
  [60, 150],
] as const;
const SIDES = ["middle", "shade", "sunny"] as const;

interface Props {
  view: ValleyView;
  width: number;
  /** Set while the screen is out of sight, so nothing moves for nobody. */
  isPaused: boolean;
}

/** Fills the box it is put in, with the valley at the bottom. It is only a picture, so screen readers skip it. */
export function Scenery({ view, width, isPaused }: Props) {
  const { colors } = useTheme();
  const isMoving = !useReduceMotion() && !isPaused;
  const { season, sky, scene } = view;
  const [top, middle, horizon] = scene.sky;
  const scale = width / WIDTH;

  return (
    <View
      style={[
        StyleSheet.absoluteFill,
        styles.box,
        {
          backgroundColor: top,
          backgroundImage: `linear-gradient(to bottom, ${top} 24%, ${middle} ${String(58 - 3 * scene.glow)}%, ${horizon} ${String(76 - 11 * scene.glow)}%)`,
        },
      ]}
      pointerEvents="none"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    >
      <View
        style={[
          styles.scene,
          { bottom: -OVERHANG * scale, transform: [{ scale }], transformOrigin: "0% 100%" },
        ]}
      >
        <Stars strength={scene.starStrength} />
        <View
          testID="sun"
          style={[
            styles.sun,
            place(sky.sun),
            { opacity: scene.sunStrength, backgroundImage: sunLight(scene.sunColor) },
          ]}
        />
        <View
          testID="moon"
          style={[styles.moon, place(sky.moon), { opacity: scene.moonStrength }]}
        />
        <Clouds scene={scene} isMoving={isMoving} />
        <Land scene={scene} season={season} />
        <Flowers scene={scene} season={season} isMoving={isMoving} />
        {isMoving && <FallingAir scene={scene} height={HEIGHT} />}
      </View>
      <View
        style={[
          styles.foot,
          {
            backgroundImage: `linear-gradient(to bottom, ${colors.background}00, ${colors.background})`,
          },
        ]}
      />
    </View>
  );
}

/** Centers the sun or moon on its arc, which is higher and wider in summer. */
function place({ side, climb, top }: ArcPoint) {
  const rise = 38 + 134 * ((top - 23.9) / 46.8);
  return {
    transform: [{ translateX: WIDTH / 2 + 1.45 * side }, { translateY: 301 - rise * climb }],
  };
}

const sunLight = (color: string) =>
  `radial-gradient(circle at 50% 50%, ${color} 0%, ${color} 6.4%, ${color}9E 7.4%, ${color}42 26%, ${color}00 68%)`;

const STARS = [
  [34, 70, 1.1],
  [76, 128, 0.8],
  [122, 64, 0.9],
  [168, 104, 1.2],
  [214, 58, 0.8],
  [252, 118, 0.9],
  [318, 72, 1.2],
  [360, 132, 0.8],
  [300, 160, 0.7],
  [56, 176, 0.8],
  [196, 162, 0.7],
  [140, 150, 0.6],
] as const;

function Stars({ strength }: { strength: number }) {
  if (strength === 0) return null;
  return (
    <Svg width={WIDTH} height={HEIGHT} style={StyleSheet.absoluteFill} opacity={strength}>
      {STARS.map(([x, y, size]) => (
        <Circle key={x} cx={x} cy={y} r={size} fill="#FFFFFF" />
      ))}
    </Svg>
  );
}

/** The mountains, the ground and the trees. They only change with the season, the light and the weather. */
const Land = memo(function Land({ scene, season }: { scene: Scene; season: Season }) {
  const { land } = scene;
  const { snowDepth, snowPatches, valleySnow, aspenLeaves } = season;
  const pineSnow = Math.min(1, Math.max(valleySnow * 1.2, scene.air.snow * 0.8));
  const [near, far] = scene.ground;
  return (
    <Svg width={WIDTH} height={HEIGHT} style={StyleSheet.absoluteFill}>
      <Defs>
        {scene.ranges.flatMap((range, index) =>
          SIDES.map((side) => (
            <LinearGradient
              key={side + String(index)}
              id={side + String(index)}
              gradientUnits="userSpaceOnUse"
              x1={0}
              x2={0}
              y1={RANGE_HEIGHTS[index]?.[0]}
              y2={RANGE_HEIGHTS[index]?.[1]}
            >
              {range[side].map((color, step, steps) => (
                <Stop key={step} offset={step / (steps.length - 1)} stopColor={color} />
              ))}
            </LinearGradient>
          )),
        )}
      </Defs>
      <G transform={at(0, RANGE_TOP)}>
        {MOUNTAINS.map((range, index) => (
          <G key={index}>
            {SIDES.map((side) => (
              <Path key={side} d={range[side]} fill={`url(#${side}${String(index)})`} />
            ))}
          </G>
        ))}
      </G>
      <G transform={at(0, MEADOW_TOP)}>
        <Pine x={20} y={65.8} height={46} land={land} snow={pineSnow} depth={snowDepth} />
        <Pine x={38} y={66.6} height={33} land={land} snow={pineSnow} depth={snowDepth} />
        <Pine x={376} y={62.2} height={50} land={land} snow={pineSnow} depth={snowDepth} />
        <Aspen x={58} y={66.1} height={38} land={land} leaves={aspenLeaves} />
        <Aspen x={73} y={65.1} height={29} land={land} leaves={aspenLeaves} />
        <Aspen x={322} y={62.1} height={32} land={land} leaves={aspenLeaves} />
        <Aspen x={338} y={62.6} height={43} land={land} leaves={aspenLeaves} />
        <Aspen x={356} y={62.6} height={35} land={land} leaves={aspenLeaves} />
        <Path
          transform={at(0, snowDepth * -12)}
          d="M-6 260V62C30 66 60 66 102 62S170 63 198 60S246 56 270 57S330 62 396 61V260z"
          fill={far}
        />
        <Path
          transform={at(0, snowDepth * -18)}
          d="M-6 260V71C30 75 60 75 102 71S170 72 198 69S246 65 270 66S330 71 396 70V260z"
          fill={near}
        />
        {snowPatches > 0 &&
          SNOW_PATCHES.map(([x, y, wide]) => (
            <Path
              key={x}
              transform={at(x, y, snowPatches * 0.7)}
              d={`M${String(-wide)} 0q${String(wide * 0.4)} -4 ${String(wide)} -3.4t${String(wide)} 3.4q${String(-wide * 0.5)} 4 ${String(-wide)} 3.2t${String(-wide)} -3.2z`}
              fill={land.snow}
            />
          ))}
      </G>
    </Svg>
  );
});

const SNOW_PATCHES = [
  [24, 74, 32],
  [96, 72, 23],
  [164, 76, 39],
  [246, 73, 28],
  [322, 77, 36],
  [376, 74, 22],
] as const;

/** Grass and flowers, swaying together from their roots. */
function Flowers({ scene, season, isMoving }: { scene: Scene; season: Season; isMoving: boolean }) {
  const clock = useClock(5.5, isMoving, true);
  const sway = clock.interpolate({ inputRange: [0, 1], outputRange: ["-1.6deg", "1.8deg"] });
  const skewX = isMoving ? sway : "0deg";
  return (
    <Animated.View testID="flowers" style={[styles.flowers, { transform: [{ skewX }] }]}>
      <Svg width={WIDTH} height={90}>
        <Plants meadow={FAR_MEADOW} season={season} land={scene.land} />
        <Plants meadow={NEAR_MEADOW} season={season} land={scene.land} />
      </Svg>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  box: { overflow: "hidden" },
  scene: { position: "absolute", left: 0, width: WIDTH, height: HEIGHT },
  sun: { position: "absolute", left: -140, top: -140, width: 280, height: 280, borderRadius: 140 },
  moon: {
    position: "absolute",
    left: -75,
    top: -75,
    width: 150,
    height: 150,
    borderRadius: 75,
    // Three craters, over the moon and its glow.
    backgroundImage:
      "radial-gradient(circle at 46.5% 47%, rgba(120, 140, 180, 0.5) 2%, rgba(120, 140, 180, 0) 2.4%), radial-gradient(circle at 53% 52.5%, rgba(120, 140, 180, 0.42) 2.7%, rgba(120, 140, 180, 0) 3.1%), radial-gradient(circle at 51.5% 45.5%, rgba(120, 140, 180, 0.35) 1.2%, rgba(120, 140, 180, 0) 1.6%), radial-gradient(circle at 50% 50%, #F1F4FF 0%, #F1F4FF 9.6%, rgba(206, 220, 255, 0.34) 10.6%, rgba(170, 195, 255, 0.12) 28%, rgba(170, 195, 255, 0) 66%)",
  },
  flowers: {
    position: "absolute",
    top: MEADOW_TOP,
    width: WIDTH,
    height: 90,
    transformOrigin: "50% 100%",
  },
  foot: { position: "absolute", left: 0, right: 0, bottom: 0, height: 110 },
});
