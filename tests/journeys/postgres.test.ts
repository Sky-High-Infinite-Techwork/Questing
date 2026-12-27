import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import { connectDatabase } from "../../server/prisma/client.ts";
import { findNpmCopy, startPostgres } from "./postgres.ts";

await test("with no Postgres 16 installed, the npm copy runs, or the error says to install it", async () => {
  if (process.platform !== "linux") {
    await assert.rejects(startPostgres([]), /not installed, and there is no npm copy/);
    return;
  }
  const postgres = await startPostgres([]);
  try {
    const db = connectDatabase(postgres.url);
    const rows = await db.$queryRaw`SELECT current_setting('server_version') AS version,
      current_setting('unix_socket_directories') AS sockets`;
    await db.$disconnect();
    assert.deepEqual(rows, [{ version: "16.16", sockets: "" }]);
  } finally {
    postgres.stop();
  }
});

await test("an installed Postgres 16 is used first", async () => {
  const folder = mkdtempSync(join(tmpdir(), "installed-"));
  try {
    writeFileSync(join(folder, "postgres"), "");
    // This one can't start, so the error shows which one was tried.
    await assert.rejects(startPostgres([folder]), { path: join(folder, "initdb") });
  } finally {
    rmSync(folder, { recursive: true });
  }
});

await test("a machine with no npm copy fails, and the message says why", () => {
  assert.throws(() => findNpmCopy("darwin arm64"), /no npm copy for darwin arm64/);
});

await test("a copy npm did not install fails, and the message names it", () => {
  const other = process.arch === "x64" ? "arm64" : "x64";
  assert.throws(
    () => findNpmCopy(`linux ${other}`),
    new RegExp(`npm copy @embedded-postgres/linux-${other} is missing`),
  );
});
