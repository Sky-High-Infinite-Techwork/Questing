// Reads a film or a picture of the map proof screen: does the picture keep moving, is each pin's tip on the dot
// the map draws under it, and are its words whole and inside its shape? The colors are the ones the "live" pins,
// the dots' style in pins.ts and app/journey/map-proof.tsx use.
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";

import sharp from "sharp";

import {
  BODY_MIDDLE,
  BODY_ROUND,
  BUBBLE_MIDDLE,
  BUBBLE_ROUND,
  type Pin,
  pinWidth,
} from "../../../app/screens/map/canvas/pin-shapes.ts";

/** Every picture is made this many pixels wide for each point of the phone's screen. */
export const SCALE = 2;

export interface Frame {
  readonly width: number;
  readonly height: number;
  /** Red, green and blue of each pixel. */
  readonly rgb: Uint8Array;
}

type Color = "dot" | "pin" | "moving" | "other";

const rgbAt = ({ width, rgb }: Frame, x: number, y: number) => {
  const at = (y * width + x) * 3;
  return [rgb[at] ?? 0, rgb[at + 1] ?? 0, rgb[at + 2] ?? 0] as const;
};

function colorAt(frame: Frame, x: number, y: number): Color {
  const [r, g, b] = rgbAt(frame, x, y);
  if (r > 200 && b > 200 && g < 90) return "moving";
  if (r > 150 && g < 80 && b < 80) return "dot";
  if (r < 80 && g > 90 && b < 110) return "pin";
  return "other";
}

interface Spot {
  readonly x: number;
  readonly y: number;
}

interface Patch extends Spot {
  readonly size: number;
  readonly left: number;
  readonly right: number;
  readonly top: number;
  readonly bottom: number;
}

/** Every separate patch of one color under the bar at the top, with its middle. */
export function patches(frame: Frame, color: Color): Patch[] {
  const { width, height } = frame;
  const seen = new Uint8Array(width * height);
  const found: Patch[] = [];
  for (let from = 90 * SCALE * width; from < width * height; from += 1) {
    if (seen[from] || colorAt(frame, from % width, Math.floor(from / width)) !== color) continue;
    const queue = [from];
    seen[from] = 1;
    let [sumX, sumY] = [0, 0];
    let [left, right, top, bottom] = [width, 0, height, 0];
    for (const at of queue) {
      const [x, y] = [at % width, Math.floor(at / width)];
      [left, right] = [Math.min(left, x), Math.max(right, x)];
      [top, bottom] = [Math.min(top, y), Math.max(bottom, y)];
      sumX += x;
      sumY += y;
      for (const [nextX, nextY] of [
        [x - 1, y],
        [x + 1, y],
        [x, y - 1],
        [x, y + 1],
      ] as const) {
        const next = nextY * width + nextX;
        if (nextX < 0 || nextX >= width || nextY < 0 || nextY >= height || seen[next]) continue;
        if (colorAt(frame, nextX, nextY) !== color) continue;
        seen[next] = 1;
        queue.push(next);
      }
    }
    const size = queue.length;
    found.push({ x: sumX / size, y: sumY / size, size, left, right, top, bottom });
  }
  return found;
}

/** A pin's tip ends this far above its spot. */
const TIP_ABOVE = 1.1;

interface Tip {
  /** True when its dot is well inside the map, where a moving map can't have just brought it in. */
  readonly isInside: boolean;
  /** From the dot's middle, in points. Undefined when no pin is near the dot. */
  readonly distance: number | undefined;
}

/** A moving map fades a new pin in, up to about 80 points from the edge it came over (seen on Android). */
const COMING_IN = 120;

/**
 * Each live pin's tip against the middle of the dot drawn on its spot. A pin covers the upper part of its dot
 * only, so the dot's sides and bottom still say where its middle is. Each row of pins must be far enough from
 * the next that none covers another's dot.
 */
function tipsOn(frame: Frame): Tip[] {
  const edge = 20 * SCALE;
  const whole = Math.PI * (DOT * SCALE) ** 2;
  return patches(frame, "dot")
    .filter(
      ({ size, left, right, top, bottom }) =>
        size > whole * 0.3 &&
        left > edge &&
        right < frame.width - edge &&
        top > 96 * SCALE &&
        bottom < frame.height - edge,
    )
    .map(({ left, right, bottom }) => {
      const [x, y] = [(left + right) / 2, bottom - DOT * SCALE];
      const tip = tipNear(frame, Math.round(x), Math.round(y));
      const fromEdge = Math.min(x, frame.width - x, y - 80 * SCALE, frame.height - y) / SCALE;
      return {
        isInside: fromEdge > COMING_IN,
        distance: tip && Math.hypot(tip.x - x, tip.y + TIP_ABOVE * SCALE - y) / SCALE,
      };
    });
}

/** How far each tip is from its dot on a map that stands still. A dot with no pin near it counts as 99. */
export const tipDistances = (frame: Frame): number[] =>
  tipsOn(frame).map(({ distance }) => distance ?? 99);

export interface MovingTips {
  readonly distances: readonly number[];
  /** Dots that show well inside the screen's edges. */
  readonly dots: number;
  readonly bare: number;
  /** Dots well inside the map whose pins may still be on their way. */
  readonly waiting: number;
}

/**
 * The same on a map that moves, where a dot near the edge may still wait for its pin. `dotsBefore` is how many
 * dots the last picture with every pin had. A slow phone that zooms out can go from 11 dots to 75 in one picture,
 * and the map loads the pins of the new part after that. So a dot well inside may wait too, but only when half
 * again as many dots show as before, and no more wait than came in. Any other pin that is gone counts as 99.
 */
export function movingTips(frame: Frame, dotsBefore = Infinity): MovingTips {
  const tips = tipsOn(frame);
  const bare = tips.filter(({ distance }) => distance === undefined);
  const mayWait = tips.length >= dotsBefore * 1.5 && bare.length <= tips.length - dotsBefore;
  return {
    distances: tips.flatMap(({ distance, isInside }) =>
      distance === undefined && (mayWait || !isInside) ? [] : [distance ?? 99],
    ),
    dots: tips.length,
    bare: bare.length,
    waiting: mayWait ? bare.filter(({ isInside }) => isInside).length : 0,
  };
}

/** The dots' radius, in points. */
export const DOT = 6;

/** The middle of the lowest row of the pin's color near a dot. */
function tipNear(frame: Frame, x: number, y: number): Spot | undefined {
  for (let row = y + 8 * SCALE; row > y - 20 * SCALE; row -= 1) {
    const found: number[] = [];
    for (let at = x - 14 * SCALE; at <= x + 14 * SCALE; at += 1)
      if (colorAt(frame, at, row) === "pin") found.push(at);
    const [first, last] = [found[0], found.at(-1)];
    if (first !== undefined && last !== undefined) return { x: (first + last) / 2, y: row };
  }
  return undefined;
}

/** How wide the ring around a bubble is. See tests/map-pins/draw.ts. */
const RING = 3;

export interface WordsSeen {
  /** From the nearest edge of the words to the pin's own edge, in points at the usual text size. */
  readonly sides: readonly [left: number, right: number];
  readonly ends: readonly [top: number, bottom: number];
  readonly width: number;
}

/**
 * Where the words on a pin are, from the pixels that aren't its own color. `spot` is where it points, in points
 * of the screen. Words that touch the pin's edge, or go past it, have a side of 3 or less.
 */
export function wordsOn(
  frame: Frame,
  pin: Pin,
  spot: Spot,
  textSize: number,
): WordsSeen | undefined {
  const isBubble = pin.look === "bubble";
  // A bubble's own color starts inside its ring.
  const round = isBubble ? BUBBLE_ROUND - RING : BODY_ROUND;
  const middle = isBubble ? BUBBLE_MIDDLE : BODY_MIDDLE;
  const half = isBubble ? round : pinWidth(pin) / 2;
  const one = textSize * SCALE;
  const [x, y] = [spot.x * SCALE, (spot.y - middle * textSize) * SCALE];
  const back = rgbAt(frame, Math.round(x - (half - 5) * one), Math.round(y));
  let [left, right, top, bottom] = [Infinity, -Infinity, Infinity, -Infinity];
  for (let row = Math.ceil(y - round * one); row <= y + round * one; row += 1)
    for (let at = Math.ceil(x - half * one); at <= x + half * one; at += 1) {
      const [across, down] = [(at - x) / one, (row - y) / one];
      const pastStraightPart = Math.max(0, Math.abs(across) - (half - round));
      if (Math.hypot(pastStraightPart, down) > round - 2.5) continue;
      const color = rgbAt(frame, at, row);
      const away = color.reduce((sum, part, i) => sum + Math.abs(part - (back[i] ?? 0)), 0);
      if (away < 110) continue;
      [left, right] = [Math.min(left, across), Math.max(right, across)];
      [top, bottom] = [Math.min(top, down), Math.max(bottom, down)];
    }
  if (left > right) return undefined;
  return {
    sides: [half + left, half - right],
    ends: [round + top, round - bottom],
    width: right - left,
  };
}

/** How many pixels have nearly this "#RRGGBB" color, under the bar or in a box given in points. */
export function countOf(
  frame: Frame,
  color: string,
  { left, right, top, bottom } = {
    ...{ left: 0, right: frame.width / SCALE, top: 90, bottom: frame.height / SCALE },
  },
): number {
  const wanted = [1, 3, 5].map((at) => parseInt(color.slice(at, at + 2), 16));
  let count = 0;
  for (let y = Math.round(top * SCALE); y < Math.round(bottom * SCALE); y += 1)
    for (let x = Math.round(left * SCALE); x < Math.round(right * SCALE); x += 1)
      if (rgbAt(frame, x, y).every((part, i) => Math.abs(part - (wanted[i] ?? 0)) < 14)) count += 1;
  return count;
}

/** A picture of the phone's screen, which is this many points wide. */
export async function readPicture(
  file: string | Buffer,
  points: number,
): Promise<Frame & { readonly pixelsPerPoint: number }> {
  const picture = sharp(file);
  const { width: real } = await picture.metadata();
  const { data, info } = await picture
    .resize({ width: Math.round(points * SCALE) })
    .removeAlpha()
    .toColorspace("srgb")
    .raw()
    .toBuffer({ resolveWithObject: true });
  return { width: info.width, height: info.height, rgb: data, pixelsPerPoint: real / points };
}

/** True when the map looks different, leaving out the bar at the top. */
function differs(one: Frame, other: Frame): boolean {
  let changed = 0;
  for (let at = 90 * SCALE * one.width * 3; at < one.rgb.length; at += 3)
    if (Math.abs((one.rgb[at] ?? 0) - (other.rgb[at] ?? 0)) > 40 && ++changed > 60) return true;
  return false;
}

const sizeOf = (file: string) => {
  const ask = ["-v", "error", "-select_streams", "v:0", "-show_entries", "stream=width,height"];
  const said = execFileSync("ffprobe", [...ask, "-of", "csv=p=0", file], { encoding: "utf8" });
  const [width = 0, height = 0] = said.trim().split(",").map(Number);
  return { width, height };
};

/** Every picture in a film, one after the other. `points` is how wide the phone's screen is. */
async function readFrames(
  file: string,
  points: number,
  onFrame: (frame: Frame, seconds: number) => void,
): Promise<void> {
  const real = sizeOf(file);
  const width = Math.round((points * SCALE) / 2) * 2;
  const height = Math.round((real.height * width) / real.width / 2) * 2;
  const ask = ["-v", "error", "-select_streams", "v:0", "-show_entries", "frame=pts_time"];
  const times = execFileSync("ffprobe", [...ask, "-of", "csv=p=0", file], {
    encoding: "utf8",
    maxBuffer: 50_000_000,
  })
    .split("\n")
    .filter((line) => line !== "")
    .map((line) => Number.parseFloat(line));
  const how = ["-vf", `scale=${String(width)}:${String(height)}`, "-pix_fmt", "rgb24"];
  const words = ["-v", "error", "-i", file, "-fps_mode", "passthrough", ...how];
  const reading = spawn("ffmpeg", [...words, "-f", "rawvideo", "-"], {
    stdio: ["ignore", "pipe", "inherit"],
  });
  const ended = once(reading, "close");
  const bytes = width * height * 3;
  let count = 0;
  let filled = 0;
  let rgb = new Uint8Array(bytes);
  for await (const piece of reading.stdout as AsyncIterable<Buffer>) {
    for (let from = 0; from < piece.length;) {
      const part = piece.subarray(from, from + bytes - filled);
      rgb.set(part, filled);
      filled += part.length;
      from += part.length;
      if (filled < bytes) continue;
      onFrame({ width, height, rgb }, times[count] ?? 0);
      count += 1;
      filled = 0;
      rgb = new Uint8Array(bytes);
    }
  }
  const [status] = (await ended) as [number | null];
  if (status !== 0) throw new Error(`ffmpeg couldn't read ${file}.`);
}

export interface FilmReport {
  /** Different pictures of the map while it moved. */
  readonly pictures: number;
  readonly seconds: number;
  /** The longest time the picture stood still, in milliseconds. */
  readonly longestStop: number;
  /** Tips looked at, over all pictures. */
  readonly tips: number;
  /** Tips that are not on their dot. */
  readonly tipsOff: number;
  /** Pictures with a part that just came in, well inside the map, still without its pins. */
  readonly waiting: number;
  readonly farthest: number;
  /** Half of the tips, and 99 of 100, were at least this close. */
  readonly halfWithin: number;
  readonly mostWithin: number;
  /** The first 10 pictures with a tip off its dot: when, how many dots and tips it shows, how many are off. */
  readonly bad: readonly string[];
}

/** Looks at the part of a film in which the bar at the top says the map is moving. */
export async function readFilm(file: string, points: number): Promise<FilmReport> {
  let last: Frame | undefined;
  let [firstAt, lastAt, newAt, pictures, longestStop, waiting] = [-1, 0, 0, 0, 0, 0];
  let dotsBefore: number | undefined;
  const distances: number[] = [];
  const bad: string[] = [];
  await readFrames(file, points, (frame, seconds) => {
    if (colorAt(frame, 10, 20 * SCALE) !== "moving") return;
    if (firstAt < 0) firstAt = seconds;
    if (last && !differs(last, frame)) return;
    // The moves start half a second after the bar turns, so the wait for the first one doesn't count.
    if (pictures > 1) longestStop = Math.max(longestStop, seconds - newAt);
    pictures += 1;
    newAt = seconds;
    lastAt = seconds;
    last = frame;
    const tips = movingTips(frame, dotsBefore);
    if (tips.bare === 0) dotsBefore = tips.dots;
    if (tips.waiting > 0) waiting += 1;
    distances.push(...tips.distances);
    const off = tips.distances.filter((distance) => distance > DOT).length;
    if (off === 0) return;
    const dots = patches(frame, "dot").length;
    bad.push(`${seconds.toFixed(3)} s: ${[dots, tips.distances.length, off].join(" ")}`);
  });
  const sorted = distances.sort((one, other) => one - other);
  const at = (share: number) => sorted[Math.floor((sorted.length - 1) * share)] ?? 0;
  return {
    pictures,
    seconds: lastAt - firstAt,
    longestStop: Math.round(longestStop * 1000),
    tips: sorted.length,
    tipsOff: sorted.filter((distance) => distance > DOT).length,
    waiting,
    farthest: at(1),
    halfWithin: at(0.5),
    mostWithin: at(0.99),
    bad: bad.slice(0, 10),
  };
}

/** Saves the picture a film shows at a time as a PNG. */
export function savePicture(film: string, seconds: number, file: string): void {
  const words = ["-v", "error", "-y", "-ss", String(seconds), "-i", film, "-frames:v", "1", file];
  execFileSync("ffmpeg", words);
}
