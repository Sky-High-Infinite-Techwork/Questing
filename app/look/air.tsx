// What moves through the air: clouds, snow, rain, seeds and falling leaves.
// Each kind runs on one clock on the phone's own animation thread, so it stays smooth and light.
import { useEffect } from "react";
import { Animated, Easing, StyleSheet, useAnimatedValue, View, type ViewStyle } from "react-native";
import Svg, { Path } from "react-native-svg";

import type { Scene } from "./paint";

const steady = (share: number) => share;
const easeInOut = Easing.inOut((share) => Easing.sin(share));

/** Runs from 0 to 1 over and over while it is moving. */
export function useClock(seconds: number, isMoving: boolean, backAndForth = false): Animated.Value {
  const clock = useAnimatedValue(0);
  useEffect(() => {
    if (!isMoving) return;
    const run = (toValue: number) =>
      Animated.timing(clock, {
        toValue,
        duration: seconds * 1000,
        easing: backAndForth ? easeInOut : steady,
        useNativeDriver: true,
      });
    const loop = Animated.loop(backAndForth ? Animated.sequence([run(1), run(0)]) : run(1));
    loop.start();
    return () => {
      loop.stop();
    };
  }, [backAndForth, clock, isMoving, seconds]);
  return clock;
}

interface Kind {
  count: number;
  /** One round of the clock. A piece crosses the scene a whole number of times in it. */
  seconds: number;
  crossings: readonly number[];
  style: ViewStyle;
  /** Where it is at the start, on the way and at the end, as shares of the height, and how far sideways. */
  path: readonly { at: number; down: number; side: number; turn: number; opacity: number }[];
}

const FALL = [
  { at: 0, down: -0.02, side: 0, turn: 0, opacity: 0 },
  { at: 0.12, down: 0.1, side: 5, turn: 0, opacity: 0.85 },
  { at: 0.5, down: 0.46, side: 12, turn: 0, opacity: 0.8 },
  { at: 0.85, down: 0.81, side: 0, turn: 0, opacity: 0.7 },
  { at: 1, down: 0.96, side: -6, turn: 0, opacity: 0 },
];

const KINDS = {
  snow: {
    count: 20,
    seconds: 60,
    crossings: [5, 4, 6],
    style: { width: 5, height: 5, borderRadius: 3 },
    path: FALL,
  },
  rain: {
    count: 24,
    seconds: 6,
    crossings: [8, 7, 9],
    style: { width: 1.5, height: 20, borderRadius: 1 },
    path: [
      { at: 0, down: -0.06, side: 14, turn: 7, opacity: 0.6 },
      { at: 1, down: 1.05, side: -34, turn: 7, opacity: 0.6 },
    ],
  },
  seeds: {
    count: 5,
    seconds: 80,
    crossings: [4, 3, 5],
    style: { width: 4, height: 4, borderRadius: 2 },
    path: [
      { at: 0, down: 0.78, side: -20, turn: 0, opacity: 0 },
      { at: 0.2, down: 0.69, side: 0, turn: 0, opacity: 0.7 },
      { at: 0.6, down: 0.52, side: 34, turn: 0, opacity: 0.65 },
      { at: 1, down: 0.44, side: 76, turn: 0, opacity: 0 },
    ],
  },
  leaves: {
    count: 8,
    seconds: 64,
    crossings: [4, 3, 5],
    style: { width: 9, height: 7, borderTopRightRadius: 7, borderBottomLeftRadius: 7 },
    path: [
      { at: 0, down: 0.34, side: 0, turn: 0, opacity: 0 },
      { at: 0.12, down: 0.4, side: 7, turn: 45, opacity: 0.95 },
      { at: 0.4, down: 0.56, side: 24, turn: 150, opacity: 0.95 },
      { at: 0.7, down: 0.76, side: 4, turn: 250, opacity: 0.9 },
      { at: 1, down: 0.96, side: 30, turn: 400, opacity: 0 },
    ],
  },
} as const satisfies Record<string, Kind>;

/** Spreads a number evenly over 0 to 1, so the pieces do not line up. */
const spread = (index: number) => (index * 0.618) % 1;

function Falling({
  kind,
  color,
  amount,
  height,
}: {
  kind: Kind;
  color: string;
  amount: number;
  height: number;
}) {
  const clock = useClock(kind.seconds, true);
  const inputRange = kind.path.map(({ at }) => at);
  return (
    <View style={[StyleSheet.absoluteFill, { opacity: amount }]}>
      {Array.from({ length: kind.count }, (_, index) => {
        const crossings = kind.crossings[index % kind.crossings.length] ?? 1;
        const place = Animated.modulo(
          Animated.add(Animated.multiply(clock, crossings), spread(index * 3)),
          1,
        );
        const follow = (outputRange: number[] | string[]) =>
          place.interpolate<number | string>({ inputRange, outputRange });
        return (
          <Animated.View
            key={index}
            style={[
              kind.style,
              styles.piece,
              {
                left: `${String(spread(index) * 100)}%`,
                backgroundColor: color,
                opacity: follow(kind.path.map(({ opacity }) => opacity)),
                transform: [
                  { translateX: follow(kind.path.map(({ side }) => side)) },
                  { translateY: follow(kind.path.map(({ down }) => down * height)) },
                  { rotate: follow(kind.path.map(({ turn }) => `${String(turn)}deg`)) },
                  { scale: 0.6 + (index % 4) * 0.18 },
                ],
              },
            ]}
          />
        );
      })}
    </View>
  );
}

interface AirProps {
  scene: Scene;
  height: number;
}

/** Snow, rain, seeds and leaves. Leave it out when Reduce Motion is on. */
export function FallingAir({ scene: { air, land }, height }: AirProps) {
  const colors = { snow: land.snow, rain: "#D6E6FF", seeds: "#FFFBEF", leaves: land.aspenLight };
  return (Object.keys(KINDS) as (keyof typeof KINDS)[])
    .filter((name) => air[name] > 0)
    .map((name) => (
      <Falling
        key={name}
        kind={KINDS[name]}
        color={colors[name]}
        amount={air[name]}
        height={height}
      />
    ));
}

/** Snow over a picture, whatever the season. Leave it out when Reduce Motion is on. */
export function Snowfall({ height }: { height: number }) {
  return <Falling kind={KINDS.snow} color="#FFFFFF" amount={0.85} height={height} />;
}

const CLOUDS = [
  { top: -20, size: 1.15, crossings: 2 },
  { top: -4, size: 0.85, crossings: 3 },
  { top: -26, size: 1.3, crossings: 1 },
  { top: 2, size: 0.7, crossings: 3 },
  { top: -14, size: 1, crossings: 2 },
  { top: -8, size: 0.95, crossings: 1 },
];

/** Low clouds along the mountains. With Reduce Motion on they stay where they are. */
export function Clouds({ scene, isMoving }: { scene: Scene; isMoving: boolean }) {
  const clock = useClock(200, isMoving);
  if (scene.air.cloud === 0) return null;
  return (
    <View style={[StyleSheet.absoluteFill, { opacity: scene.air.cloud }]}>
      {CLOUDS.map(({ top, size, crossings }, index) => {
        const place = Animated.modulo(
          Animated.add(Animated.multiply(clock, crossings), index / CLOUDS.length),
          1,
        );
        const translateX = place.interpolate({ inputRange: [0, 1], outputRange: [-220, 420] });
        return (
          <Animated.View
            key={top}
            style={[styles.cloud, { top: 270 + top, transform: [{ translateX }, { scale: size }] }]}
          >
            <Svg width={150} height={46} viewBox="0 0 150 46">
              <Path
                d="M8 40Q-4 40 0 31Q4 23 15 25Q18 12 33 14Q41 -1 60 3Q76 5 79 17Q92 9 104 18Q111 23 110 28Q126 22 138 29Q152 40 138 41z"
                fill={scene.cloud}
              />
              <Path
                d="M8 40Q-4 40 0 31Q8 36 20 33Q34 39 48 33Q66 40 84 33Q100 39 114 33Q128 37 144 34Q148 41 138 41z"
                fill={scene.sky[1]}
                opacity={0.5}
              />
            </Svg>
          </Animated.View>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  piece: { position: "absolute", top: 0 },
  cloud: { position: "absolute", left: 0 },
});
