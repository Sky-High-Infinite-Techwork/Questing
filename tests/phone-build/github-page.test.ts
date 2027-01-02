// Check the publisher's GitHub boundary without credentials, APKs or network calls.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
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
