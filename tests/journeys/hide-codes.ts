// Keeps sign-in codes out of what a run prints and saves. The runs of this repo are public.
import {
  cpSync,
  globSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

/** Also finds a code with spaces in it, as a screen reader or a log can spell it: "4 8 2 9 1 3" or "482 913". */
export function hideCodes(words: string, codes: readonly string[]): string {
  return codes.reduce(
    // A code is only letters and numbers, so none of it means anything else to the search.
    (hidden, code) => hidden.replace(new RegExp(code.replace(/\B/g, " ?"), "g"), "[code]"),
    words,
  );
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

interface HiddenProof {
  /** Where everything is written first. GitHub never sees this folder. */
  readonly folder: string;
  /** Hides the codes in all of it, and only then puts it where GitHub saves it. */
  readonly save: (codes: readonly string[]) => void;
}

/**
 * Logs are written while the taps still type codes. A run that breaks can't hide them any more, and GitHub
 * saves its proof anyway. So nothing gets into `proof` before its codes are hidden.
 */
export function hiddenProof(proof: string): HiddenProof {
  const folder = mkdtempSync(join(tmpdir(), "proof-"));
  return {
    folder,
    save: (codes) => {
      hideCodesIn(folder, codes);
      cpSync(folder, proof, { recursive: true });
      rmSync(folder, { recursive: true });
    },
  };
}
