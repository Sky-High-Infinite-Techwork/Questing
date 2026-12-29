import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { type AddressInfo, createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import { connectDatabase } from "../../server/prisma/client.ts";
import { findNpmCopy, startPostgres } from "./postgres.ts";
import { freePort } from "./wait.ts";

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

await test("Postgres gets another port when the one it was given is taken", async () => {
  const other = createServer().listen(0, "127.0.0.1");
  await once(other, "listening");
  const taken = (other.address() as AddressInfo).port;
  const free = await freePort();
  const given = [taken, free];
  try {
    const postgres = await startPostgres(undefined, () => Promise.resolve(given.shift() ?? taken));
    postgres.stop();
    assert.equal(new URL(postgres.url).port, String(free));
    await assert.rejects(
      startPostgres(undefined, () => Promise.resolve(taken)),
      /Every port Postgres was given was taken/,
    );
  } finally {
    other.close();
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
