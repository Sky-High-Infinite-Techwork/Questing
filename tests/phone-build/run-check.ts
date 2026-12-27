// Fails when a phone build was told too little, or when its finished file is wrong:
// `node run-check.ts settings`, `node run-check.ts android <app file>`,
// or `node run-check.ts iphone <archive> <project folder>`.
import { parseArgs } from "node:util";

import { androidProblems, readAndroidFile } from "./android-file.ts";
import { iPhoneProblems, readIPhoneFile } from "./iphone-file.ts";
import { readSettings } from "./settings.ts";

const [what, file, project] = parseArgs({ allowPositionals: true }).positionals;
const expected = readSettings(process.env);
let problems: string[] = [];
if (what === "android" && file) {
  const found = readAndroidFile(file);
  console.info(found.summary, found.signers, found.config.extra);
  problems = androidProblems(found, expected);
} else if (what === "iphone" && file && project) {
  const found = readIPhoneFile(file, project);
  console.info(found.info, found.signedFor, found.config.extra);
  problems = iPhoneProblems(found, expected);
} else if (what !== "settings") {
  throw new Error("Say what to check: settings, or a phone and its finished file.");
}
if (problems.length > 0) throw new Error(`The app is wrong:\n- ${problems.join("\n- ")}`);
console.info("Right:", expected);
