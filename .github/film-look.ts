// TEMPORARY. Reads the films of finished runs with the changed check. Removed before the merge.
import { execFileSync } from "node:child_process";
import { readdirSync } from "node:fs";
import { join } from "node:path";

import { readFilm } from "../tests/journeys/map-and-search/recording.ts";

const root = process.argv[2] ?? "";
const films = (readdirSync(root, { recursive: true }) as string[])
  .filter((name) => /moves-pins-\d\.mp4$/.test(name))
  .sort();
for (const name of films)
  console.log(`FILM ${name} ${JSON.stringify(await readFilm(join(root, name), 411.43))}`);
if (process.argv[3] === "53230318932") {
  // The same picture, but straight after one with all 72 pins: now the missing pins were there before.
  const film = join(root, films[0] ?? "");
  const cut = join(root, "gone.mp4");
  execFileSync("ffmpeg", [
    ...["-v", "error", "-i", film, "-filter_complex"],
    "[0:v]trim=2.0:2.6,setpts=PTS-STARTPTS[a];[0:v]trim=10.7:11.1,setpts=PTS-STARTPTS[b];[a][b]concat=n=2:v=1[c]",
    ...["-map", "[c]", "-r", "30", cut],
  ]);
  console.log(`GONE ${JSON.stringify(await readFilm(cut, 411.43))}`);
}
