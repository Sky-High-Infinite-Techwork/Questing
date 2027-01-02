// Keeps sign-in codes out of what a run prints and saves. The runs of this repo are public.
import {
  cpSync,
  readdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

export function hideCodes(words: string, codes: readonly string[]): string {
  return codes.reduce((hidden, code) => hidden.replaceAll(code, "[code]"), words);
}

/**
 * Rewrites every file under the folder that has a code in it, or in its name: Maestro names a file
 * after what was typed. It can't see a code inside a picture.
 */
export function hideCodesIn(folder: string, codes: readonly string[]): void {
  // globSync silently skips unreadable folders. Nothing can be published after a partial scan.
  for (const entry of readdirSync(folder, { recursive: true, withFileTypes: true })) {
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
