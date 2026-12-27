import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";

import {
  type Build,
  newestName,
  type Page,
  type PageFile,
  pageWords,
  publish,
  publishedCommit,
} from "./install-page.ts";

const build = (buildNumber: number): Build => ({
  file: `build-${String(buildNumber)}`,
  commit: String(buildNumber).padEnd(40, "a"),
  buildNumber,
});

/** A stand-in for GitHub's page. Like GitHub, it refuses two files with one name. */
let onPage: Map<number, { name: string; holds: string }>;
let words: string;
let stopBefore: string;
let nextId: number;

beforeEach(() => {
  onPage = new Map();
  words = "";
  stopBefore = "";
  nextId = 1;
});

function step(name: string) {
  if (name === stopBefore) throw new Error("GitHub stopped answering");
}
function refuseTaken(name: string) {
  assert.ok(![...onPage.values()].some((file) => file.name === name), `${name} is taken`);
}
const page: Page = {
  files: () => Promise.resolve([...onPage].map(([id, { name }]) => ({ id, name }))),
  upload: async (file, name) => {
    await Promise.resolve();
    step(`upload ${name}`);
    refuseTaken(name);
    const id = nextId++;
    onPage.set(id, { name, holds: file });
    return { id, name };
  },
  rename: async ({ id }: PageFile, name) => {
    await Promise.resolve();
    step("rename");
    refuseTaken(name);
    const file = onPage.get(id);
    assert.ok(file);
    file.name = name;
  },
  remove: async ({ id }) => {
    await Promise.resolve();
    assert.ok(onPage.delete(id));
  },
  setWords: (text) => {
    step("words");
    words = text;
    return Promise.resolve();
  },
};
const put = (number: number) =>
  publish(page, build(number), pageWords(build(number), "https://example.com/app"));
const names = () => [...onPage.values()].map(({ name }) => name).sort();
const newest = () => [...onPage.values()].find(({ name }) => name === newestName)?.holds;

await test("the link always gives the newest build, and the last five are kept", async () => {
  for (const number of [101, 201, 301, 401, 501, 1001]) await put(number);
  assert.equal(newest(), "build-1001");
  assert.deepEqual(names(), [
    "questing-test-build-1001-1001aaa.apk",
    "questing-test-build-201-201aaaa.apk",
    "questing-test-build-301-301aaaa.apk",
    "questing-test-build-401-401aaaa.apk",
    "questing-test-build-501-501aaaa.apk",
    newestName,
  ]);
  assert.equal(publishedCommit(words), build(1001).commit);
});

await test("an older build never replaces a newer one", async () => {
  await put(201);
  await assert.rejects(put(102), /already up/);
  assert.equal(newest(), "build-201");
});

await test("a failed upload leaves the old build behind the link", async () => {
  await put(101);
  stopBefore = "upload questing-test-uploading.apk";
  await assert.rejects(put(201));
  assert.equal(newest(), "build-101");
  assert.equal(publishedCommit(words), build(101).commit);
});

for (const place of ["rename", "words", "upload questing-test-build-201-201aaaa.apk"]) {
  await test(`a run that stopped at "${place}" can be run again`, async () => {
    await put(101);
    stopBefore = place;
    await assert.rejects(put(201));
    stopBefore = "";
    await put(201);
    assert.equal(newest(), "build-201");
    assert.equal(names().length, 3);
    assert.equal(publishedCommit(words), build(201).commit);
  });
}

await test("files with other names are left alone", async () => {
  await page.upload("notes", "read-me.txt");
  for (const number of [101, 201, 301, 401, 501, 601]) await put(number);
  assert.ok(names().includes("read-me.txt"));
});

await test("a page with no commit gives none", () => {
  assert.equal(publishedCommit("Commit: abc"), undefined);
  assert.equal(publishedCommit(""), undefined);
});
