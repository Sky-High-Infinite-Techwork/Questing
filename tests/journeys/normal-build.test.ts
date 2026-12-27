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

/** Every file inside the finished app, like "/app/App.tsx". The app's source map lists them. */
async function filesInApp(settings: Record<string, string>): Promise<string[]> {
  const folder = await mkdtemp(join(tmpdir(), "app-code-"));
  try {
    const where = ["--platform", "android", "--no-bytecode", "--source-maps"];
    await runExpo(settings, "export", ...where, "--output-dir", folder);
    const maps = (await readdir(folder, { recursive: true })).filter((file) =>
      file.endsWith(".map"),
    );
    const files = await Promise.all(
      maps.map(async (file) => {
        const map = JSON.parse(await readFile(join(folder, file), "utf8")) as SourceMap;
        return map.sections.flatMap((section) => section.map.sources);
      }),
    );
    return files.flat();
  } finally {
    await rm(folder, { recursive: true });
  }
}
interface SourceMap {
  readonly sections: readonly { readonly map: { readonly sources: readonly string[] } }[];
}

// It looks for the probe's folder, not for words, because the app's own code may use the same words.
await test("only the phone run's app holds the probe", async () => {
  const isProbe = (file: string) => file.startsWith("/app/journey/");
  assert.ok((await filesInApp(phoneRun)).some(isProbe));
  const files = await filesInApp(normal);
  assert.ok(files.includes("/app/App.tsx"), "the export listed none of the app's files");
  assert.deepEqual(files.filter(isProbe), []);
});

await test("only a gallery build holds the gallery of shared parts", async () => {
  const isGallery = (file: string) => file.startsWith("/app/ui/gallery/");
  const files = (setting: string) =>
    filesInApp({ ...normal, EXPO_PUBLIC_QUESTING_GALLERY: setting });
  assert.ok((await files("1")).some(isGallery));
  assert.deepEqual((await files("")).filter(isGallery), []);
});

await test("only the phone run's Android app allows plain http", async () => {
  const allowed = /"android:usesCleartextTraffic": ?"true"/;
  const manifest = ["config", "--type", "introspect", "--json"];
  assert.match(await runExpo(phoneRun, ...manifest), allowed);
  assert.doesNotMatch(await runExpo(normal, ...manifest), allowed);
});
