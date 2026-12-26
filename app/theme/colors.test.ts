import { type Colors, themeColors } from "./colors";

const themes = Object.entries(themeColors).flatMap(([palette, modes]) =>
  Object.entries(modes).map(([mode, colors]) => ({ name: `${palette} ${mode}`, colors })),
);

/** The WCAG contrast ratio of two solid colors, from 1 to 21. */
function contrast(one: string, other: string): number {
  const [darker = 0, lighter = 0] = [luminance(one), luminance(other)].sort((a, b) => a - b);
  return (lighter + 0.05) / (darker + 0.05);
}

function luminance(hex: string): number {
  // Without this, a mistyped color gives NaN, which is never "too faint".
  if (!/^#[0-9A-F]{6}$/i.test(hex)) throw new Error(`"${hex}" is not a six-digit hex color.`);
  const [red = 0, green = 0, blue = 0] = [1, 3, 5].map((start) => {
    const share = Number.parseInt(hex.slice(start, start + 2), 16) / 255;
    return share <= 0.04045 ? share / 12.92 : ((share + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
}

test.each(["", "#FFF", "#GGGGGG", "#FFFFFF00", "white"])(
  "the contrast check refuses the mistyped color %j",
  (typo) => {
    expect(() => contrast(typo, "#FFFFFF")).toThrow("hex color");
    expect(() => contrast("#FFFFFF", typo)).toThrow("hex color");
  },
);

const readableOn: [text: keyof Colors, behind: (keyof Colors)[]][] = [
  ["ink", ["background", "surface", "surfaceSoft", "segment"]],
  ["muted", ["background", "surface", "surfaceSoft", "segment"]],
  ["accentText", ["background", "surface", "accentSoft"]],
  ["onAccent", ["accent"]],
  ["onPrimary", ["primary"]],
  ["good", ["surface", "goodSoft"]],
  ["help", ["surface", "helpSoft"]],
  ["care", ["surface", "careSoft"]],
  ["danger", ["background", "surface"]],
  ["dockIcon", ["dock"]],
];

describe.each(themes)("$name", ({ colors }) => {
  test.each(readableOn)("%s text is readable on %j", (text, behind) => {
    const tooFaint = behind.filter(
      (name) => contrast(colors[text] ?? "", colors[name] ?? "") < 4.5,
    );
    expect(tooFaint).toEqual([]);
  });
});
