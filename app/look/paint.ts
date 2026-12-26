// Works out every color in the scenery for one moment: the season, the hour, the weather and the theme.
import type { Palette } from "@questing/shared/choices";

import type { ShownMode } from "../theme/colors";
import { clamp, ease, hex, mix, rgb, type Rgb } from "./color";
import type { Season } from "./seasons";
import type { Sky } from "./sun";

export type Weather = "clear" | "cloudy" | "rain" | "snow";

interface WeatherAmounts {
  cloud: number;
  gray: number;
  rain: number;
  snow: number;
}

const WEATHER: Record<Weather, WeatherAmounts> = {
  clear: { cloud: 0, gray: 0, rain: 0, snow: 0 },
  cloudy: { cloud: 0.85, gray: 0.4, rain: 0, snow: 0 },
  rain: { cloud: 1, gray: 0.7, rain: 1, snow: 0 },
  snow: { cloud: 1, gray: 0.5, rain: 0, snow: 1 },
};

/** Top, middle and horizon. */
type Three<Value> = readonly [Value, Value, Value];

interface SkyStep {
  sunHeight: number;
  colors: Three<string>;
}

/** The sky as the sun climbs, for each palette. */
const SKY: Record<Palette, readonly [SkyStep, SkyStep, ...SkyStep[]]> = {
  harbor: [
    { sunHeight: -14, colors: ["#050B1D", "#0C1C40", "#1C3565"] },
    { sunHeight: -7, colors: ["#091735", "#1A3870", "#5A5C92"] },
    { sunHeight: -1, colors: ["#11295E", "#3B62AC", "#F0A070"] },
    { sunHeight: 5, colors: ["#17459C", "#5486D8", "#FFCB98"] },
    { sunHeight: 14, colors: ["#1A57C8", "#5C96EC", "#FFE7C4"] },
    { sunHeight: 35, colors: ["#1B5ED6", "#649FF2", "#E4EFFF"] },
  ],
  sage: [
    { sunHeight: -14, colors: ["#04120E", "#0B2B22", "#1B4A3D"] },
    { sunHeight: -7, colors: ["#082219", "#17503E", "#6F7F6C"] },
    { sunHeight: -1, colors: ["#114537", "#3B846A", "#EBB07C"] },
    { sunHeight: 5, colors: ["#175A45", "#4C977A", "#FBD6A2"] },
    { sunHeight: 14, colors: ["#1B6A50", "#559F81", "#FFF0CF"] },
    { sunHeight: 35, colors: ["#1D7055", "#5BA787", "#E8F4E6"] },
  ],
};

interface Range {
  middle: string;
  shade: string;
  sunny: string;
}

/** A theme's own cast over the land. Snow colors run from the far range to the near one. */
interface Cast {
  haze: string;
  tint: string;
  rangeSnow: Three<Range>;
  snow: string;
  snowShade: string;
}

// prettier-ignore
const CAST: Record<Palette, Record<ShownMode, Cast>> = {
  harbor: {
    light: {
      haze: "#A9C4EE", tint: "#5B86CC", snow: "#FFFFFF", snowShade: "#DCE8FA",
      rangeSnow: [
        { middle: "#A9C4EE", shade: "#8CADE0", sunny: "#E3EDFC" },
        { middle: "#6E95D3", shade: "#5179BB", sunny: "#A9C6F1" },
        { middle: "#3F68AE", shade: "#2C5092", sunny: "#6C95D8" },
      ],
    },
    dark: {
      haze: "#5273B0", tint: "#1C3C78", snow: "#D5E2F7", snowShade: "#A5BCE2",
      rangeSnow: [
        { middle: "#6C8CC6", shade: "#5273B0", sunny: "#A9C1EA" },
        { middle: "#3C619F", shade: "#294A84", sunny: "#6E92CF" },
        { middle: "#21427A", shade: "#173160", sunny: "#3B63A8" },
      ],
    },
  },
  sage: {
    light: {
      haze: "#B5D5C6", tint: "#5E9C82", snow: "#FFFFFF", snowShade: "#E1EFE8",
      rangeSnow: [
        { middle: "#B5D5C6", shade: "#98C0AE", sunny: "#EAF5EF" },
        { middle: "#7FB09B", shade: "#619782", sunny: "#B6D8C8" },
        { middle: "#4C8470", shade: "#366B58", sunny: "#7DB19D" },
      ],
    },
    dark: {
      haze: "#548A75", tint: "#123C2E", snow: "#DCEBE2", snowShade: "#AFCDBD",
      rangeSnow: [
        { middle: "#6FA590", shade: "#548A75", sunny: "#B0D6C3" },
        { middle: "#3A735E", shade: "#275846", sunny: "#6CA68F" },
        { middle: "#1F4D3D", shade: "#15392D", sunny: "#3A7560" },
      ],
    },
  },
};

/** The palettes' skies when the theme is dark, and under full cloud. */
const DUSKY_SKY: Record<Palette, Three<string>> = {
  harbor: ["#0A1A3A", "#1F4C96", "#F0B487"],
  sage: ["#07211A", "#1D6049", "#EBC07F"],
};
const CLOUDY_SKY: Record<Palette, Three<string>> = {
  harbor: ["#38537C", "#6C83A5", "#AEBBCC"],
  sage: ["#33594C", "#678A7C", "#AFC2B8"],
};

/** The three mountain ranges, far to near: their feet and peaks in feet, and how much haze they stand in. */
const RANGES = [
  { foot: 6700, peak: 9600, haze: 0.42, fog: 0.2 },
  { foot: 6500, peak: 10900, haze: 0.2, fog: 0.1 },
  { foot: 6200, peak: 8700, haze: 0.04, fog: 0.03 },
] as const;

/** The shaded side keeps its snow longest and the sunny side loses it first. */
const SIDES = {
  middle: {
    snowLag: 0,
    pine: "#4C7F5C",
    rock: "#8D93A3",
    aspens: 0.42,
    goldAspens: 0.2,
    deepen: 0.6,
  },
  shade: {
    snowLag: 420,
    pine: "#33624A",
    rock: "#6C7387",
    aspens: 0.12,
    goldAspens: 0.12,
    deepen: 0.7,
  },
  sunny: {
    snowLag: -420,
    pine: "#6B9C6C",
    rock: "#B7BCC8",
    aspens: 0.8,
    goldAspens: 0,
    deepen: 0.45,
  },
} as const;

const STOPS = 8;

/** Every color and strength the scenery needs for one moment. */
export interface Scene {
  sky: Three<string>;
  /** How strongly a low sun warms the sky, from 0 to 1. */
  glow: number;
  sunColor: string;
  sunStrength: number;
  moonStrength: number;
  starStrength: number;
  /** Colors from each range's peaks down to its feet, far range first. */
  ranges: Three<Record<keyof typeof SIDES, string[]>>;
  /** The valley floor, near and middle. */
  ground: readonly [near: string, middle: string];
  land: Record<LandColor, string>;
  cloud: string;
  /** What is in the air, from 0 to 1. */
  air: { cloud: number; snow: number; rain: number; seeds: number; leaves: number };
}

const LAND = {
  pine: "#3E7355",
  pineShade: "#2A5843",
  wood: "#B98F58",
  hay: "#E3C46C",
  hayShade: "#BE9644",
} as const;
const FLOWERS = {
  yellow: "#F7C53B",
  yellowHeart: "#A9691F",
  blue: "#5C62D6",
  blueLight: "#7F86F0",
  red: "#E4532F",
  redLight: "#F47B4C",
  white: "#FFFDF6",
  whiteHeart: "#F2B93A",
} as const;
type LandColor =
  | keyof typeof LAND
  | keyof typeof FLOWERS
  | "aspen"
  | "aspenLight"
  | "aspenShade"
  | "trunk"
  | "grass"
  | "snow"
  | "snowShade";

interface Moment {
  season: Season;
  sky: Pick<Sky, "sunHeight" | "isAfternoon">;
  weather: Weather;
  palette: Palette;
  colorMode: ShownMode;
}

export function paint({ season, sky, weather, palette, colorMode }: Moment): Scene {
  const { cloud, gray, rain, snow } = WEATHER[weather];
  const { sunHeight, isAfternoon } = sky;
  const isDark = colorMode === "dark";
  const isSage = palette === "sage";
  // The dark themes stay deeper by day. At night both are the same.
  const day = ease(-7, 9, sunHeight);
  const night = 1 - ease(-13, 1, sunHeight);
  const depth = isDark ? 1 - 0.42 * day : 1 - day;

  const { light, dark } = CAST[palette];
  const cast = (from: (theme: Cast) => string) => mix(from(light), from(dark), depth);
  const [haze, tint] = [cast((theme) => theme.haze), cast((theme) => theme.tint)];
  const snowWhite = cast((theme) => theme.snow);
  const snowShade = cast((theme) => theme.snowShade);

  /** Casts the theme over a color. Farther things sit in more haze. */
  const tone = (color: Rgb | string, far = 0, share = 1) =>
    mix(mix(color, tint, (0.16 + 0.24 * depth + (isSage ? -0.04 : 0.05)) * share), haze, far);

  // Moonlight at night, flat gray under cloud, and a warm glow on the sunny side when the sun is low.
  const glow = clamp(1 - Math.abs(sunHeight - 1.5) / 6.5) * (1 - 0.85 * cloud);
  const rose = isSage ? "#F0B48C" : "#F3A08A";
  const lit = (color: Rgb, sunny = 0) => {
    const [red, green, blue] = color;
    const moonlit: Rgb = isSage
      ? [red * 0.4, green * 0.56, blue * 0.6]
      : [red * 0.4, green * 0.5, blue * 0.74];
    const shown = mix(color, moonlit, night * (isDark ? 0.8 : 0.86));
    const plain = shown[0] * 0.3 + shown[1] * 0.55 + shown[2] * 0.15;
    const flat: Rgb = isSage
      ? [plain * 0.94, plain * 1.03, plain]
      : [plain * 0.93, plain * 0.98, Math.min(255, plain * 1.07)];
    return hex(
      mix(mix(mix(shown, flat, gray * 0.55), "#000612", gray * 0.16), rose, glow * sunny * 0.55),
    );
  };

  const skyColors = paintSky({ sunHeight, palette, isDark, day, cloud, gray });
  const [, middleSky, horizon] = skyColors;

  // Fall gold stays bright in the dark themes, so the season reads at a glance.
  const { meadow, aspen, snowLine, snowDepth, valleySnow } = season;
  const gold = season.fallingLeaves;
  const mist = mix(
    mix(horizon, middleSky, 0.35),
    mix(CLOUDY_SKY[palette][2], SKY[palette][0].colors[2], 1 - day * (isDark ? 0.55 : 0.92)),
    0.85 * cloud,
  );

  const paintRange = (index: 0 | 1 | 2) => {
    const range = RANGES[index];
    const paintSide = (name: keyof typeof SIDES) => {
      const side = SIDES[name];
      const winter = cast((theme) => theme.rangeSnow[index][name]);
      const deeper =
        name === "sunny"
          ? snowWhite
          : cast((theme) => theme.rangeSnow[index][name === "shade" ? "middle" : "sunny"]);
      const white = mix(winter, deeper, (snowDepth - 0.15) * side.deepen);
      const sunny = { middle: 0.7, shade: isAfternoon ? 1 : 0.1, sunny: isAfternoon ? 0.15 : 1 }[
        name
      ];
      return Array.from({ length: STOPS + 1 }, (_, step) => {
        const down = step / STOPS;
        const feet = range.peak - (range.peak - range.foot) * down;
        const trees = mix(side.pine, side.rock, ease(9000, 10300, feet));
        const aspens = 1 - ease(7400, 9100, feet);
        const leafy = mix(trees, aspen, aspens * (side.aspens + side.goldAspens * gold));
        const land = mix(leafy, meadow, (1 - ease(6200, 7200, feet)) * 0.5);
        const snowy = mix(
          tone(land, range.haze, 1 - 0.37 * gold * depth),
          white,
          ease(-650, 650, feet - snowLine + side.snowLag),
        );
        return lit(mix(snowy, mist, cloud * range.fog + rain * 0.12), sunny * (1 - down * 0.75));
      });
    };
    return { middle: paintSide("middle"), shade: paintSide("shade"), sunny: paintSide("sunny") };
  };

  const paintGround = (far: number, shade: string, shadeShare: number, white: Rgb, extra: number) =>
    lit(
      mix(
        tone(mix(meadow, shade, shadeShare), far, 1 - 0.28 * depth),
        white,
        valleySnow * 1.25 + extra,
      ),
    );

  const leaves = (color: Rgb | string) => lit(tone(color, 0, 0.7 * (1 - 0.62 * gold * depth)));
  const isColdSnow = Math.max(season.fallingSnow * (0.6 + 0.4 * cloud) * (rain ? 0 : 1), snow);

  return {
    sky: [hex(skyColors[0]), hex(middleSky), hex(horizon)],
    glow,
    sunColor: hex(mix(isDark ? "#FFD795" : "#FFE0A0", "#FFC27A", glow * 0.8)),
    sunStrength: ease(-8, -1, sunHeight) * (1 - cloud) ** 2,
    moonStrength: ease(0, 5, -sunHeight) * (1 - cloud) ** 2,
    starStrength: Math.max(night, isDark ? 0.3 * (1 - ease(4, 20, sunHeight)) : 0) * (1 - cloud),
    ranges: [paintRange(0), paintRange(1), paintRange(2)],
    ground: [
      paintGround(
        0,
        "#FFFFFF",
        0.1,
        mix(snowWhite, snowShade, 0.5 - 0.25 * depth),
        -0.25 * (1 - valleySnow),
      ),
      paintGround(0.06, "#5E7F4E", 0.12, snowShade, -0.08),
    ],
    land: {
      pine: lit(tone(LAND.pine)),
      pineShade: lit(tone(LAND.pineShade)),
      wood: lit(tone(LAND.wood, 0, 0.6)),
      hay: lit(tone(LAND.hay, 0, 0.55)),
      hayShade: lit(tone(LAND.hayShade, 0, 0.55)),
      aspen: leaves(aspen),
      aspenLight: leaves(mix(aspen, "#FFF3C4", 0.3)),
      aspenShade: leaves(mix(aspen, gold > 0.4 ? "#9A5A1E" : "#2F4A3A", 0.3)),
      trunk: lit(mix(tone("#EFE9DC", 0.1), snowWhite, snowDepth * 0.7)),
      grass: lit(tone(mix(meadow, "#3F7A3E", 0.26))),
      snow: lit(snowWhite),
      snowShade: lit(snowShade),
      yellow: lit(rgb(FLOWERS.yellow)),
      yellowHeart: lit(rgb(FLOWERS.yellowHeart)),
      blue: lit(rgb(FLOWERS.blue)),
      blueLight: lit(rgb(FLOWERS.blueLight)),
      red: lit(rgb(FLOWERS.red)),
      redLight: lit(rgb(FLOWERS.redLight)),
      white: lit(rgb(FLOWERS.white)),
      whiteHeart: lit(rgb(FLOWERS.whiteHeart)),
    },
    cloud: hex(
      mix(
        mix(middleSky, "#FFFFFF", 0.08 + 0.2 * day * (1 - 0.7 * gray) * (isDark ? 0.5 : 1)),
        rose,
        glow * 0.4,
      ),
    ),
    air: {
      cloud,
      snow: isColdSnow,
      rain,
      seeds: season.driftingSeeds * (1 - cloud) * (1 - night),
      leaves: season.fallingLeaves * (1 - 0.6 * rain),
    },
  };
}

interface SkyMoment {
  sunHeight: number;
  palette: Palette;
  isDark: boolean;
  day: number;
  cloud: number;
  gray: number;
}

function paintSky({ sunHeight, palette, isDark, day, cloud, gray }: SkyMoment): Three<Rgb> {
  const steps = SKY[palette];
  const above = steps.findIndex((step) => step.sunHeight > sunHeight);
  // Lower than the first step stays at the first, and higher than the last stays at the last.
  const next = steps[above === -1 ? steps.length - 1 : Math.max(1, above)] ?? steps[1];
  const last = steps[steps.indexOf(next) - 1] ?? steps[0];
  const climbed = ease(last.sunHeight, next.sunHeight, sunHeight);
  const nightCloud = palette === "sage" ? "#0A1F1A" : "#0A1428";
  const paintBand = (band: 0 | 1 | 2) => {
    const open = mix(last.colors[band], next.colors[band], climbed);
    const themed = isDark
      ? mix(open, DUSKY_SKY[palette][band], 0.72 * ease(-3, 10, sunHeight))
      : open;
    const covered = mix(
      CLOUDY_SKY[palette][band],
      mix(nightCloud, steps[0].colors[band], 0.6),
      1 - day * (isDark ? 0.45 : 0.92),
    );
    return mix(themed, covered, cloud * 0.55 + gray * 0.42);
  };
  return [paintBand(0), paintBand(1), paintBand(2)];
}
