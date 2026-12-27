// Keeps sign-in codes out of what a run prints and saves. The runs of this repo are public.
import { globSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export function hideCodes(words: string, codes: readonly string[]): string {
  return codes.reduce((hidden, code) => hidden.replaceAll(code, "[code]"), words);
}

/** Rewrites every file under the folder that has a code in it. It can't see one inside a picture. */
export function hideCodesIn(folder: string, codes: readonly string[]): void {
  for (const entry of globSync("**/*", { cwd: folder, withFileTypes: true })) {
    if (!entry.isFile() || entry.name.endsWith(".png")) continue;
    const file = join(entry.parentPath, entry.name);
    // This way of reading keeps every byte, whatever the file is.
    const words = readFileSync(file, "latin1");
    const hidden = hideCodes(words, codes);
    if (hidden !== words) writeFileSync(file, hidden, "latin1");
  }
}
