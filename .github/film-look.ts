// TEMPORARY. Says where the dots without a pin are in each film of the moving map. Removed before the merge.
import { execFileSync } from "node:child_process";
import { readdirSync } from "node:fs";
import { join } from "node:path";

import * as recording from "../tests/journeys/map-and-search/recording.ts";

const { colorAt, differs, readFrames, tipsOn, SCALE, patches } = recording as any;
const root = process.argv[2] ?? "";
const films = (readdirSync(root, { recursive: true }) as string[])
  .filter((name) => /moves-pins-\d\.mp4$/.test(name))
  .sort();
for (const name of films) {
  console.log(`FILM ${name}`);
  let last: any;
  let at = 0;
  const shots: number[] = [];
  await readFrames(join(root, name), 411.43, (frame: any, seconds: number) => {
    if (colorAt(frame, 10, 20 * SCALE) !== "moving") return;
    if (last && !differs(last, frame)) return;
    const tips = tipsOn(frame);
    const bare = tips.filter((tip: any) => tip.distance === undefined);
    const depth = bare.map((tip: any) => Math.round(tip.fromEdge)).sort((a: number, b: number) => b - a);
    const dots = patches(frame, "dot").sort((a: any, b: any) => a.y - b.y || a.x - b.x);
    const xs = dots.map((dot: any) => dot.x).sort((a: number, b: number) => a - b);
    console.log(
      `${seconds.toFixed(3)} gap ${Math.round((seconds - at) * 1000)} ms, dots ${dots.length} (x ${Math.round(xs[0] / SCALE)} to ${Math.round(xs.at(-1) / SCALE)}), tips ${tips.length}, bare ${bare.length}, points from the edge: ${depth.join(" ")}`,
    );
    for (const tip of bare.filter((tip: any) => tip.isInside))
      console.log(`   bare inside at ${Math.round(tip.x / SCALE)},${Math.round(tip.y / SCALE)}`);
    if (bare.some((tip: any) => tip.isInside)) shots.push(at, seconds);
    last = frame;
    at = seconds;
  });
  for (const seconds of new Set(shots)) {
    const shot = execFileSync("ffmpeg", [
      ...["-v", "error", "-ss", String(seconds), "-i", join(root, name), "-frames:v", "1"],
      ...["-vf", "scale=360:-2", "-q:v", "6", "-f", "mjpeg", "-"],
    ]);
    console.log(`SHOT ${name.replaceAll("/", "_")}@${seconds.toFixed(3)} ${shot.toString("base64")}`);
  }
}
