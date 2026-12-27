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
async function tapsWith(
  standIn: (relayUrl: string) => string,
  { runner = process.execPath, isOn = true } = {},
) {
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
    const phone = {
      ...phones.iphone("none", "none"),
      commitInApp: () => undefined,
      isOn: () => isOn,
    };
    const world = {
      serverUrl,
      databaseUrl: "",
      textsFile: "",
      serverLog: () => "",
      stop: () => undefined,
    };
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
    tapsWith(() => "", { runner: "/no/such/program" }),
    /Maestro couldn't start/,
  );
  assert.equal(timers(), before);
});

/** A Maestro that asks the relay, so each start is counted, then says `words` and fails until start `good`. */
const failsUntil = (good: number, words: string) => (url: string) => `
  const fs = require("node:fs");
  const file = __filename + ".starts";
  const start = (fs.existsSync(file) ? Number(fs.readFileSync(file, "utf8")) : 0) + 1;
  fs.writeFileSync(file, String(start));
  fetch("${url}?" + start).then(() => {
    if (start >= ${String(good)}) return;
    console.error("${words}");
    process.exitCode = 1;
  });`;
const notFound = "Device none was requested, but it is not connected.";

await test("a Maestro that didn't find a phone that is on starts once more, and only then", async () => {
  assert.equal((await tapsWith(failsUntil(2, notFound))).length, 2);
  await assert.rejects(tapsWith(failsUntil(3, notFound)), /smoke\/tabs\.yaml failed/);
  // A phone that stopped, and any failure after that, still end the journey at once.
  await assert.rejects(tapsWith(failsUntil(2, notFound), { isOn: false }), /failed/);
  await assert.rejects(tapsWith(failsUntil(2, "Assertion is false")), /failed/);
});
