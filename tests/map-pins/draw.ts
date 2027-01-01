// Draws the pictures the map shows under each pin's words, in the theme's colors and the design's shape.
// After a change to either, run `npm run draw-pins --workspace tests`. The test beside this file says when.
import { mkdirSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import sharp, { type Sharp } from "sharp";

import {
  BODY_MIDDLE,
  BODY_ROUND,
  BUBBLE_ROUND,
  HEART,
  PICTURE_HEIGHT,
  PICTURE_SIDE,
  type PinLook,
  WIDTHS,
  WORDS,
  wordsWidth,
} from "../../app/screens/map/canvas/pin-shapes.ts";
import { themeColors } from "../../app/theme/colors.ts";

/** How many pixels a point gets in each file of a picture, and how its name then ends. */
const scales = [
  [1, ""],
  [3, "@3x"],
] as const;
export const folder = fileURLToPath(new URL("../../app/screens/map/canvas/pins/", import.meta.url));

const shadows = {
  light: { color: "#0B1F3A", near: 0.05, far: 0.09 },
  dark: { color: "#000000", near: 0.3, far: 0 },
} as const;

/** The design's heart, in a box of 24. */
const HEART_LINE =
  "M12 21.2c-.4 0-.7-.1-1-.3C5.6 17.2 2 13.6 2 9.3 2 6 4.5 3.6 7.5 3.6c1.8 0 3.4.9 4.5 2.3 1.1-1.4 2.7-2.3 4.5-2.3C19.5 3.6 22 6 22 9.3c0 4.3-3.6 7.9-9 11.6-.3.2-.6.3-1 .3z";

type Mode = keyof typeof shadows;

function colorsOf(mode: Mode, look: Exclude<PinLook, "bubble">) {
  const c = themeColors[mode];
  return {
    ordinary: { back: c.surface, words: c.ink, line: c.line },
    help: { back: c.careSoft, words: c.care, line: c.care },
    booked: { back: c.goodSoft, words: c.good, line: c.good },
    live: { back: c.good, words: c.surface, line: c.good },
    picked: { back: c.primary, words: c.onPrimary, line: c.primary },
  }[look];
}

function picture(mode: Mode, width: number, shape: string, shadowShape: string): string {
  const { color, near, far } = shadows[mode];
  const soft = (id: string, by: number) =>
    `<filter id="${id}" x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation="${String(by)}"/></filter>`;
  const shadow = (id: string, down: number, opacity: number) =>
    `<g filter="url(#${id})" transform="translate(0 ${String(down)})" fill="${color}" opacity="${String(opacity)}">${shadowShape}</g>`;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${String(width)}" height="${String(PICTURE_HEIGHT)}" viewBox="${[-width / 2, 0, width, PICTURE_HEIGHT].join(" ")}">${soft("near", 1)}${soft("far", 2)}${shadow("far", 2, far)}${shadow("near", 1, near)}${shape}</svg>`;
}

function pin(
  mode: Mode,
  look: Exclude<PinLook, "bubble">,
  width: number,
  heartWith?: string,
): string {
  const { back, words, line } = colorsOf(mode, look);
  const top = PICTURE_HEIGHT - BODY_MIDDLE - BODY_ROUND;
  const border = 1.5;
  const body = (inset: number) =>
    `x="${String(-width / 2 + inset)}" y="${String(top + inset)}" width="${String(width - inset * 2)}" height="${String(BODY_ROUND * 2 - inset * 2)}" rx="${String(BODY_ROUND - inset)}"`;
  // A square of 9 on its corner. Its two lower sides have the border, and its upper half hides the body's.
  const turned = `transform="translate(0 ${String(PICTURE_HEIGHT - 7.5)}) rotate(45)"`;
  const tip = `<g ${turned}><rect x="-4.5" y="-4.5" width="9" height="9" fill="${back}"/><path d="M3.75 -4.5V3.75H-4.5" fill="none" stroke="${line}" stroke-width="${String(border)}"/></g>`;
  const shadowShape = `<rect ${body(0)}/><rect x="-4.5" y="-4.5" width="9" height="9" ${turned}/>`;
  const size = WORDS * 1.05;
  const left = heartWith === undefined ? 0 : -(HEART + wordsWidth(heartWith)) / 2;
  const heart = `<path d="${HEART_LINE}" fill="${words}" transform="translate(${String(left)} ${String(top + BODY_ROUND - size / 2)}) scale(${String(size / 24)})"/>`;
  const shape = `<rect ${body(border / 2)} fill="${back}" stroke="${line}" stroke-width="${String(border)}"/>${tip}${heartWith === undefined ? "" : heart}`;
  const wide = Math.max(width + PICTURE_SIDE * 2, PICTURE_HEIGHT);
  return picture(mode, wide, shape, shadowShape);
}

function bubble(mode: Mode): string {
  const { primary, surface } = themeColors[mode];
  const circle = (round: number, color = "") =>
    `<circle cx="0" cy="${String(PICTURE_HEIGHT / 2)}" r="${String(round)}"${color && ` fill="${color}"`}/>`;
  const shape = circle(BUBBLE_ROUND, surface) + circle(BUBBLE_ROUND - 3, primary);
  return picture(mode, PICTURE_HEIGHT, shape, circle(BUBBLE_ROUND));
}

/** Every picture by its file name. */
export function drawings(): Map<string, Sharp> {
  const made = new Map<string, Sharp>();
  for (const mode of ["light", "dark"] as const) {
    const add = (name: string, drawing: string) => {
      for (const [scale, ending] of scales)
        made.set(
          `${mode}-${name}${ending}.png`,
          sharp(Buffer.from(drawing), { density: 72 * scale }),
        );
    };
    for (const look of ["ordinary", "help", "booked", "live", "picked"] as const)
      for (const width of WIDTHS) add(`${look}-${String(width)}`, pin(mode, look, width));
    add("help-72-heart", pin(mode, "help", 72, "Help"));
    add("booked-92-heart", pin(mode, "booked", 92, "Helping"));
    add("picked-72-heart", pin(mode, "picked", 72, "Help"));
    add("picked-92-heart", pin(mode, "picked", 92, "Helping"));
    add("bubble", bubble(mode));
  }
  return made;
}

if (import.meta.main) {
  mkdirSync(folder, { recursive: true });
  for (const [name, drawing] of drawings())
    writeFileSync(folder + name, await drawing.png({ compressionLevel: 9 }).toBuffer());
}
