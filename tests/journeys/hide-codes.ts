// Keeps sign-in codes out of what a run prints and saves. The runs of this repo are public.
import { globSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export function hideCodes(words: string, codes: readonly string[]): string {
  return codes.reduce((hidden, code) => hidden.replaceAll(code, "[code]"), words);
}

/**
 * Rewrites every file under the folder that has a code in it, or in its name: Maestro names a file
 * after what was typed. It can't see a code inside a picture.
 */
export function hideCodesIn(folder: string, codes: readonly string[]): void {
  for (const entry of globSync("**/*", { cwd: folder, withFileTypes: true })) {
    if (!entry.isFile()) continue;
    const file = join(entry.parentPath, hideCodes(entry.name, codes));
    if (!file.endsWith(entry.name)) renameSync(join(entry.parentPath, entry.name), file);
    if (file.endsWith(".png")) continue;
    // This way of reading keeps every byte, whatever the file is.
    const words = readFileSync(file, "latin1");
    const hidden = hideCodes(words, codes);
    if (hidden !== words) writeFileSync(file, hidden, "latin1");
  }
}
