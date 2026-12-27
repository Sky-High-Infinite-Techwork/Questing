// `npm run test:full` runs every server journey: tests/journeys/<section>/<number>-<name>.journey.ts.
import { spawnSync } from "node:child_process";
import { globSync } from "node:fs";

import { buildServer } from "./world.ts";

const files = globSync("*/*.journey.ts", { cwd: import.meta.dirname }).sort();
if (files.length === 0) throw new Error("No server journeys were found, so nothing was proven.");
console.info(`Server journeys:\n${files.map((file) => `- ${file}`).join("\n")}`);

buildServer();
const { status } = spawnSync(process.execPath, ["--test", "--test-concurrency=2", ...files], {
  cwd: import.meta.dirname,
  stdio: "inherit",
});
process.exitCode = status ?? 1;
