import assert from "node:assert/strict";
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { once } from "node:events";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { test } from "node:test";

import { phoneTools } from "./phone-journey.ts";
import { phones } from "./phones.ts";
import { createRelay } from "./relay.ts";
import { freePort } from "./wait.ts";

/** Runs one file of taps with a stand-in for Maestro, which asks the relay like the app would. */
async function tapsWith(standIn: (relayUrl: string) => string, runner = process.execPath) {
  const folder = mkdtempSync(join(tmpdir(), "taps-"));
  const server = createServer((_, reply) => reply.end("{}")).listen(0, "127.0.0.1");
  await once(server, "listening");
  const serverUrl = `http://127.0.0.1:${String((server.address() as AddressInfo).port)}`;
  const port = await freePort();
  const relay = createRelay(serverUrl, port);
  const path = process.env.PATH ?? "";
  try {
    const script = `#!${runner}\n${standIn(`http://127.0.0.1:${String(port)}/posted`)}`;
    writeFileSync(join(folder, "maestro"), script);
    chmodSync(join(folder, "maestro"), 0o755);
    process.env.PATH = `${folder}${delimiter}${path}`;
    await relay.open();
    const phone = { ...phones.iphone("none", "none"), commitInApp: () => undefined };
    const world = { serverUrl, databaseUrl: "", serverLog: () => "", stop: () => undefined };
    const tools = phoneTools({ device: "none", phone, world, relay, proof: folder });
    await tools.taps("smoke/tabs.yaml");
    return relay.seen.map(({ path: asked }) => asked);
  } finally {
    process.env.PATH = path;
    await relay.close();
    server.close();
    server.closeAllConnections();
    rmSync(folder, { recursive: true });
  }
}

await test("the server answers the app while the taps run", async () => {
  const asked = await tapsWith(
    (url) => `fetch("${url}", { signal: AbortSignal.timeout(5000) })
      .then(({ ok }) => process.exit(ok ? 0 : 1), () => process.exit(1));`,
  );
  assert.deepEqual(asked, ["/posted"]);
});

await test("taps that fail stop the journey, and name their file and Maestro's reason", async () => {
  const report = `<testsuites><failure>App crashed (SIGABRT)</failure></testsuites>`;
  await assert.rejects(
    tapsWith(
      () => `const file = process.argv[process.argv.indexOf("--output") + 1];
        require("node:fs").writeFileSync(file, "${report}");
        process.exit(1);`,
    ),
    /smoke\/tabs\.yaml failed\. App crashed \(SIGABRT\)/,
  );
  await assert.rejects(
    tapsWith(() => "process.exit(1);"),
    /smoke\/tabs\.yaml failed\. Maestro gave no reason/,
  );
});

await test("a Maestro that can't start stops the journey, with no timer left behind", async () => {
  const timers = () => process.getActiveResourcesInfo().filter((kind) => kind === "Timeout").length;
  const before = timers();
  await assert.rejects(
    tapsWith(() => "", "/no/such/program"),
    /Maestro couldn't start/,
  );
  assert.equal(timers(), before);
});
