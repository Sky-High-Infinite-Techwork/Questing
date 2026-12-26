import type { Palette } from "@questing/shared/choices";

import type { ShownMode } from "../theme/colors";
import { rgb } from "./color";
import { paint, type Weather } from "./paint";
import { LOOKS_IN_A_YEAR, seasonOf } from "./seasons";

const themes: [Palette, ShownMode][] = [
  ["harbor", "light"],
  ["harbor", "dark"],
  ["sage", "light"],
  ["sage", "dark"],
];
const weathers: Weather[] = ["clear", "cloudy", "rain", "snow"];

function scene({
  look = 12,
  sunHeight = 50,
  weather = "clear",
  palette = "harbor",
  colorMode = "light",
}: {
  look?: number;
  sunHeight?: number;
  weather?: Weather;
  palette?: Palette;
  colorMode?: ShownMode;
} = {}) {
  const sky = { sunHeight, isAfternoon: false };
  return paint({ season: seasonOf(look), sky, weather, palette, colorMode });
}

function luminance(hex: string): number {
  const [red = 0, green = 0, blue = 0] = rgb(hex).map((channel) => {
    const share = channel / 255;
    return share <= 0.04045 ? share / 12.92 : ((share + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
}

test.each(themes)(
  "white words stay readable on the top of the %s %s sky, at any hour",
  (...theme) => {
    const [palette, colorMode] = theme;
    for (const weather of weathers) {
      for (let sunHeight = -70; sunHeight <= 71; sunHeight += 1) {
        const [top] = scene({ palette, colorMode, weather, sunHeight }).sky;
        expect(1.05 / (luminance(top) + 0.05)).toBeGreaterThanOrEqual(4.5);
      }
    }
  },
);

test.each(themes)("every color is whole in every look, hour and weather in %s %s", (...theme) => {
  const [palette, colorMode] = theme;
  for (let look = 0; look < LOOKS_IN_A_YEAR; look += 1) {
    for (const weather of weathers) {
      for (const sunHeight of [-40, -5, 1, 60]) {
        const { sky, sunColor, ranges, ground, land, cloud } = scene({
          look,
          sunHeight,
          weather,
          palette,
          colorMode,
        });
        const colors = [
          ...sky,
          ...ground,
          ...Object.values(land),
          ...ranges.flatMap((range) => Object.values(range).flat()),
          sunColor,
          cloud,
        ];
        expect(colors.filter((color) => !/^#[0-9a-f]{6}$/.test(color))).toEqual([]);
      }
    }
  }
});

test("the sun, moon and stars take turns, and cloud hides them", () => {
  expect(scene({ sunHeight: 50 })).toMatchObject({
    sunStrength: 1,
    moonStrength: 0,
    starStrength: 0,
  });
  expect(scene({ sunHeight: -40 })).toMatchObject({
    sunStrength: 0,
    moonStrength: 1,
    starStrength: 1,
  });
  const covered = { sunStrength: 0, moonStrength: 0, starStrength: 0 };
  expect(scene({ sunHeight: 50, weather: "rain" })).toMatchObject(covered);
  expect(scene({ sunHeight: -40, weather: "snow" })).toMatchObject(covered);
});

test("night is darker than day, and a low sun warms the peaks", () => {
  const [noon, dusk, midnight] = [50, 1, -40].map((sunHeight) => scene({ sunHeight }));
  expect(luminance(midnight?.ground[0] ?? "")).toBeLessThan(luminance(noon?.ground[0] ?? "") / 3);
  const redness = (color = "") => rgb(color)[0] - rgb(color)[2];
  expect(redness(dusk?.ranges[1].sunny[0])).toBeGreaterThan(redness(noon?.ranges[1].sunny[0]) + 20);
});

test("snow covers the valley in winter and not in summer", () => {
  expect(luminance(scene({ look: 2 }).ground[0])).toBeGreaterThan(0.75);
  expect(luminance(scene({ look: 11 }).ground[0])).toBeLessThan(0.5);
});

test("in June the peaks are still under snow and the slopes below are bare", () => {
  const highRange = (snowLine: number) =>
    paint({
      season: { ...seasonOf(11), snowLine },
      sky: { sunHeight: 50, isAfternoon: false },
      weather: "clear",
      palette: "harbor",
      colorMode: "light",
    }).ranges[1].sunny;
  const [june, allSnow, noSnow] = [seasonOf(11).snowLine, 0, 20_000].map(highRange);
  expect(june?.[0]).toBe(allSnow?.[0]);
  expect(june?.at(-1)).toBe(noSnow?.at(-1));
  expect(luminance(allSnow?.at(-1) ?? "")).toBeGreaterThan(luminance(noSnow?.at(-1) ?? "") + 0.1);
});

test.each(themes)("a covered %s %s sky is grayer than a clear one", (palette, colorMode) => {
  const colorfulness = (weather: Weather) => {
    const channels = rgb(scene({ weather, palette, colorMode }).sky[0]);
    return Math.max(...channels) - Math.min(...channels);
  };
  expect(colorfulness("rain")).toBeLessThan(colorfulness("clear"));
  expect(colorfulness("cloudy")).toBeLessThan(colorfulness("clear"));
});

test("the air holds what the season and the weather bring", () => {
  expect(scene({ look: 11 }).air).toEqual({ cloud: 0, snow: 0, rain: 0, seeds: 1, leaves: 0 });
  expect(scene({ look: 18 }).air.leaves).toBe(1);
  expect(scene({ look: 11, weather: "snow" }).air.snow).toBe(1);
  expect(scene({ look: 0, weather: "rain" }).air).toMatchObject({ rain: 1, snow: 0 });
});
