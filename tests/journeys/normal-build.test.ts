// The probe and plain http are only for the simulated phone run, and the gallery is only for looking
// at the shared parts. A normal build must have none of them.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

import { relayPort } from "./relay.ts";

const run = promisify(execFile);
const app = fileURLToPath(new URL("../../app/", import.meta.url));
const expo = createRequire(join(app, "package.json")).resolve("expo/bin/cli");

const phoneRun = {
  EXPO_PUBLIC_QUESTING_JOURNEY: "1",
  QUESTING_SERVER_URL: `http://localhost:${String(relayPort)}`,
};
const normal = {
  EXPO_PUBLIC_QUESTING_JOURNEY: "",
  QUESTING_SERVER_URL: "https://example.com",
};

async function runExpo(settings: Record<string, string>, ...words: string[]): Promise<string> {
  const { stdout } = await run(process.execPath, [expo, ...words], {
    cwd: app,
    env: { ...process.env, NODE_ENV: "production", EXPO_NO_TELEMETRY: "1", ...settings },
    maxBuffer: 50_000_000,
  });
  return stdout;
}

/** The app's finished code, readable because it is not turned into bytecode. */
async function appCode(settings: Record<string, string>): Promise<string> {
  const folder = await mkdtemp(join(tmpdir(), "app-code-"));
  try {
    const where = ["--platform", "android", "--no-bytecode", "--output-dir", folder];
    await runExpo(settings, "export", ...where);
    const files = (await readdir(folder, { recursive: true })).filter((file) =>
      file.endsWith(".js"),
    );
    assert.ok(files.length > 0, "the export made no code");
    return (await Promise.all(files.map((file) => readFile(join(folder, file), "utf8")))).join();
  } finally {
    await rm(folder, { recursive: true });
  }
}

await test("only the phone run's app holds the probe", async () => {
  assert.match(await appCode(phoneRun), /x-questing-app-commit/);
  assert.doesNotMatch(await appCode(normal), /x-questing-app-commit/);
});

await test("only a gallery build holds the gallery of shared parts", async () => {
  const words = /Waiting to go out/;
  assert.match(await appCode({ ...normal, EXPO_PUBLIC_QUESTING_GALLERY: "1" }), words);
  assert.doesNotMatch(await appCode({ ...normal, EXPO_PUBLIC_QUESTING_GALLERY: "" }), words);
});

await test("only the phone run's Android app allows plain http", async () => {
  const allowed = /"android:usesCleartextTraffic": ?"true"/;
  const manifest = ["config", "--type", "introspect", "--json"];
  assert.match(await runExpo(phoneRun, ...manifest), allowed);
  assert.doesNotMatch(await runExpo(normal, ...manifest), allowed);
});
