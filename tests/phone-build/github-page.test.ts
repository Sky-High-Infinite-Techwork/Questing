// Check the publisher's GitHub boundary without credentials, APKs or network calls.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { openPage } from "./github-page.ts";
import { newestName } from "./install-page.ts";

await test("only a complete, matching upload can be promoted", async (t) => {
  const fixture = fileURLToPath(import.meta.url);
  const bytes = await readFile(fixture);
  const digest = "sha256:" + createHash("sha256").update(bytes).digest("hex");
  const good = { id: 7, name: "stage.apk", state: "uploaded", size: bytes.length, digest };
  let answer: unknown = { id: 10, body: "" };
  t.mock.method(globalThis, "fetch", () => Promise.resolve(Response.json(answer)));
  const page = await openPage("example/test", "fake", true);
  assert.ok(page);
  for (const bad of [
    { id: 0 },
    { id: 0.5 },
    { id: "7" },
    { name: newestName },
    { state: "starter" },
    { size: 0 },
    { size: bytes.length - 1 },
    { digest: "sha256:other" },
  ]) {
    answer = { ...good, ...bad };
    await assert.rejects(page.upload(fixture, good.name));
  }
  for (const key of Object.keys(good)) {
    answer = Object.fromEntries(Object.entries(good).filter(([field]) => field !== key));
    await assert.rejects(page.upload(fixture, good.name));
  }
  answer = good;
  assert.equal((await page.upload(fixture, good.name)).id, good.id);
  for (answer of [
    null,
    {},
    [null],
    [good, good],
    [{ ...good, name: newestName, state: "starter" }],
    [{ ...good, name: newestName, size: 0 }],
    [good, { ...good, id: 8 }],
    [{ ...good, id: -1 }],
  ]) {
    await assert.rejects(page.files());
  }
  answer = [{ ...good, state: "starter", size: 0 }];
  assert.equal((await page.files())[0]?.id, good.id);
});

await test("a 100-file page is accepted only when there is no next page", async (t) => {
  const assets = Array.from({ length: 100 }, (_, index) => ({
    id: index + 1,
    name: `file-${String(index)}.apk`,
    state: "uploaded",
    size: 1,
  }));
  const fetch = t.mock.method(globalThis, "fetch", () =>
    Promise.resolve(Response.json({ id: 10, body: "" })),
  );
  const page = await openPage("example/test", "fake", false);
  assert.ok(page);
  const first = '<https://example.test/assets?page=1>; rel="prev"';
  fetch.mock.mockImplementation(() =>
    Promise.resolve(Response.json(assets, { headers: { link: first } })),
  );
  assert.equal((await page.files()).length, 100);

  const next = '<https://example.test/assets?page=2>; rel="next"';
  fetch.mock.mockImplementation(() =>
    Promise.resolve(Response.json(assets, { headers: { link: `${first}, ${next}` } })),
  );
  await assert.rejects(page.files(), /Could not read the complete install page/);
  assert.equal(fetch.mock.callCount(), 3);
});

await test("an empty APK is refused before sending an upload", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "questing-empty-apk-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const file = join(dir, "empty.apk");
  await writeFile(file, "");
  const fetch = t.mock.method(globalThis, "fetch", () =>
    Promise.resolve(Response.json({ id: 10, body: "" })),
  );
  const page = await openPage("example/test", "fake", false);
  assert.ok(page);

  await assert.rejects(page.upload(file, "stage.apk"), /The app file is empty/);
  assert.equal(fetch.mock.callCount(), 1);
});
