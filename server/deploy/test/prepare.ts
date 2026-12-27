// Gets the test site's database ready for a new version: runs the migrations, then starts the made-up
// data over if TEST_DATA_ROUND changed. render.yaml runs it only after the build worked.
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

import { connectDatabase } from "../../prisma/client.ts";
import { checkTestSite } from "./check-site.ts";
import { startRound } from "./test-data.ts";

const { databaseUrl, round } = checkTestSite(process.env);

const prisma = createRequire(import.meta.url).resolve("prisma/build/index.js");
execFileSync(process.execPath, [prisma, "migrate", "deploy"], {
  cwd: fileURLToPath(new URL("../../", import.meta.url)),
  stdio: "inherit",
});

const db = connectDatabase(databaseUrl);
try {
  const wiped = await startRound(db, round);
  console.info(wiped ? `Round ${round}: the old data is gone.` : `Round ${round}: data kept.`);
} finally {
  await db.$disconnect();
}
