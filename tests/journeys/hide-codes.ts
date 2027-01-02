// Keeps sign-in codes out of what a run prints and saves. The runs of this repo are public.
import {
  cpSync,
  mkdirSync,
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
  redact(folder, codes, folder);
}

// While taps run, hide in place for diagnostics. At publication, write only inspected bytes to
// a separate tree. A second walk of the live logs could pick up new files or late writes.
function redact(folder: string, codes: readonly string[], output: string): void {
  const inPlace = folder === output;
  // Unlike a glob, each read must succeed, including in an otherwise empty subfolder.
  for (const entry of readdirSync(folder, { withFileTypes: true })) {
    const source = join(folder, entry.name);
    const target = join(output, hideCodes(entry.name, codes));
    if (entry.isDirectory()) {
      if (!inPlace) mkdirSync(target);
      redact(source, codes, inPlace ? source : target);
      continue;
    }
    if (!entry.isFile()) throw new Error("Unexpected entry in phone proof.");
    if (inPlace && target !== source) renameSync(source, target);
    if (target.endsWith(".png")) {
      if (!inPlace) writeFileSync(target, readFileSync(source));
      continue;
    }
    // This way of reading keeps every byte, whatever the file is.
    const words = readFileSync(inPlace ? target : source, "latin1");
    const hidden = hideCodes(words, codes);
    if (!inPlace || hidden !== words) writeFileSync(target, hidden, "latin1");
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
      const snapshot = mkdtempSync(join(tmpdir(), "proof-clean-"));
      try {
        redact(folder, codes, snapshot);
        cpSync(snapshot, proof, { recursive: true });
      } finally {
        rmSync(snapshot, { recursive: true });
      }
      rmSync(folder, { recursive: true });
    },
  };
}
