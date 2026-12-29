// Starts the test site's server, and calls its timed work every minute from inside the same machine.
// Calls from inside don't keep a free host awake, so timed work waits while the site sleeps.
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

import { callJobs } from "./call-jobs.ts";

const next = createRequire(import.meta.url).resolve("next/dist/bin/next");
// Made up at every start and known only here, so nobody outside can run the jobs.
const jobsKey = randomUUID();
const port = process.env.PORT;
if (!port) throw new Error("Set PORT.");

const server = spawn(process.execPath, [next, "start", ...process.argv.slice(2)], {
  cwd: fileURLToPath(new URL("../../", import.meta.url)),
  env: { ...process.env, QUESTING_JOBS_KEY: jobsKey },
  stdio: "inherit",
});
// The host stops a site with SIGTERM. The server then finishes what it is answering.
for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.on(signal, () => server.kill(signal));
}
server.on("exit", (code) => process.exit(code ?? 1));

await callJobs(`http://127.0.0.1:${port}`, jobsKey);
