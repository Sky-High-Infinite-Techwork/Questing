// Fails when a phone build was told too little, or when its finished file is wrong:
// `node run-check.ts settings`, or `node run-check.ts android <app file>`.
import { parseArgs } from "node:util";

import { androidProblems, readAndroidFile } from "./android-file.ts";
import { readSettings } from "./settings.ts";

const [what, file] = parseArgs({ allowPositionals: true }).positionals;
const expected = readSettings(process.env);
if (what === "android" && file) {
  const found = readAndroidFile(file);
  console.info(found.summary, found.signers, found.config.extra);
  const problems = androidProblems(found, expected);
  if (problems.length > 0) throw new Error(`The Android app is wrong:\n- ${problems.join("\n- ")}`);
} else if (what !== "settings") {
  throw new Error("Say what to check: settings, or android and the app file.");
}
console.info("Right:", expected);
