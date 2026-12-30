// Reads a film or a picture of the map proof screen: does the picture keep moving, and does each pin's tip stay on
// the dot the map draws under it? The colors are the ones app/journey/map-proof.tsx and the dots' style use.
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";

/** Every picture is made this many pixels wide for each point of the phone's screen. */
export const SCALE = 2;

export interface Frame {
  readonly width: number;
  readonly height: number;
  /** Red, green and blue of each pixel. */
  readonly rgb: Uint8Array;
}

type Color = "map" | "dot" | "tip" | "moving" | "middle" | "tile" | "other";

export function colorAt({ width, rgb }: Frame, x: number, y: number): Color {
  const at = (y * width + x) * 3;
  const [r = 0, g = 0, b = 0] = [rgb[at], rgb[at + 1], rgb[at + 2]];
  if (r > 200 && b > 200 && g < 90) return "moving";
  if (b > 130 && r < 90 && g < 90) return "tip";
  if (r > 150 && g < 80 && b < 80) return "dot";
  if (r < 80 && g > 110 && b < 90) return "middle";
  if (r > 220 && g > 130 && g < 190 && b < 70) return "tile";
  if (Math.abs(r - 208) < 14 && Math.abs(g - 220) < 14 && Math.abs(b - 232) < 14) return "map";
  return "other";
}

export interface Spot {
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

/**
 * How far each pin's tip is from the middle of its dot, in points. The dot shows as a red ring around the tip.
 * A tip with too little red around it is off its dot, and counts as 99.
 */
export function tipDistances(frame: Frame): number[] {
  const whole = Math.PI * (2 * SCALE) ** 2;
  const edge = 20 * SCALE;
  return patches(frame, "tip")
    .filter(({ size, x, y }) => {
      const isWhole = size > whole * 0.55 && size < whole * 1.6;
      return isWhole && x > edge && x < frame.width - edge && y < frame.height - edge;
    })
    .map((tip) => fromDot(frame, tip) / SCALE);
}

/** Looks from the tip to the left, the right and down for the dot's edge. The stem is above it. */
function fromDot(frame: Frame, tip: Spot): number {
  const [x, y] = [Math.round(tip.x), Math.round(tip.y)];
  const edgeAt = (stepX: number, stepY: number) => {
    let last = 0;
    for (let away = 1; away <= 14 * SCALE; away += 1)
      if (colorAt(frame, x + stepX * away, y + stepY * away) === "dot") last = away;
      else if (last > 0) break;
    return last;
  };
  const [left, right, down] = [edgeAt(-1, 0), edgeAt(1, 0), edgeAt(0, 1)];
  if (left === 0 || right === 0 || down === 0) return 99 * SCALE;
  return Math.hypot((right - left) / 2, down - 6 * SCALE);
}

/** True when the map looks different, leaving out the bar at the top. */
export function differs(one: Frame, other: Frame): boolean {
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

/** Every picture in a film or a PNG, one after the other. `points` is how wide the phone's screen is. */
export async function readFrames(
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
  /** Tips more than 3 points from the middle of their dot. */
  readonly tipsOff: number;
  readonly farthest: number;
  /** Half of the tips, and 99 of 100, were at least this close. */
  readonly halfWithin: number;
  readonly mostWithin: number;
  /** Each picture with a tip off its dot: when, how many dots and tips it shows, how many are off. */
  readonly bad: readonly string[];
}

/** Looks at the part of a film in which the bar at the top says the map is moving. */
export async function readFilm(file: string, points: number): Promise<FilmReport> {
  let last: Frame | undefined;
  let [firstAt, lastAt, newAt, pictures, longestStop] = [-1, 0, 0, 0, 0];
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
    const found = tipDistances(frame);
    distances.push(...found);
    const off = found.filter((distance) => distance > 3).length;
    if (off === 0) return;
    const dots = patches(frame, "dot").length;
    bad.push(`${seconds.toFixed(3)} s: ${[dots, found.length, off].join(" ")}`);
  });
  const sorted = distances.sort((one, other) => one - other);
  const at = (share: number) => sorted[Math.floor((sorted.length - 1) * share)] ?? 0;
  return {
    pictures,
    seconds: lastAt - firstAt,
    longestStop: Math.round(longestStop * 1000),
    tips: sorted.length,
    tipsOff: sorted.filter((distance) => distance > 3).length,
    farthest: at(1),
    halfWithin: at(0.5),
    mostWithin: at(0.99),
    bad,
  };
}

/** Saves the picture a film shows at a time as a PNG. */
export function savePicture(film: string, seconds: number, file: string): void {
  const words = ["-v", "error", "-y", "-ss", String(seconds), "-i", film, "-frames:v", "1", file];
  execFileSync("ffmpeg", words);
}
