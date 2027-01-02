import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";

import {
  type Build,
  newestName,
  type Page,
  type PageFile,
  pageWords,
  previousName,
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
  files: () =>
    Promise.resolve([...onPage].map(([id, { name, holds }]) => ({ id, name, digest: holds }))),
  upload: async (file, name) => {
    await Promise.resolve();
    step(`upload ${name}`);
    refuseTaken(name);
    const id = nextId++;
    onPage.set(id, { name, holds: file });
    return { id, name, digest: file };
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

const snapshot = () => ({ files: structuredClone(onPage), words, nextId });
function restore(saved: ReturnType<typeof snapshot>) {
  onPage = structuredClone(saved.files);
  words = saved.words;
  nextId = saved.nextId;
}

/** Lose one request or its reply. Save the remote state at each boundary for crash tests. */
function recordingPage(stop?: number, after = false) {
  const calls: string[] = [];
  const states: ReturnType<typeof snapshot>[] = [];
  async function call<T>(name: string, work: () => Promise<T>): Promise<T> {
    const index = calls.push(name);
    if (index === stop && !after) throw new Error("lost request");
    const result = await work();
    states.push(snapshot());
    if (index === stop) throw new Error("lost reply");
    return result;
  }
  const remote: Page = {
    files: () => call("list", page.files),
    upload: (file, name) => call(`upload ${name}`, () => page.upload(file, name)),
    remove: (file) => call(`remove ${file.name}`, () => page.remove(file)),
    rename: (file, name) => call(`rename to ${name}`, () => page.rename(file, name)),
    setWords: (text) => call("words", () => page.setWords(text)),
  };
  return { remote, calls, states };
}

await test("a lost delete reply cannot leave the link empty", async () => {
  await put(101);
  await assert.rejects(
    publish(
      {
        ...page,
        remove: async (file) => {
          await page.remove(file);
          throw new Error("500 after delete");
        },
      },
      build(201),
      "new",
    ),
    /500 after delete/,
  );
  assert.ok(newest() === "build-101" || newest() === "build-201", `link holds ${String(newest())}`);
  await put(201);
  assert.equal(newest(), "build-201");
});

await test("each lost request or reply leaves a whole app, and every interrupted state recovers", async () => {
  await page.upload("notes", "notes.txt");
  for (const number of [101, 201, 301, 401, 501]) await put(number);
  await page.upload("earlier", "questing-test-previous.apk");
  await page.upload("partial", "questing-test-uploading.apk");
  await page.upload("stale", "questing-test-build-601-601aaaa.apk");
  const start = snapshot();
  const normal = recordingPage();
  const run = (remote: Page) => publish(remote, build(601), "new");
  await run(normal.remote);
  const expected = [
    "notes.txt",
    newestName,
    ...[201, 301, 401, 501, 601].map(
      (number) => `questing-test-build-${String(number)}-${build(number).commit.slice(0, 7)}.apk`,
    ),
  ].sort();
  assert.deepEqual(names(), expected);
  async function restart() {
    await run(page);
    assert.equal(newest(), "build-601");
    assert.equal(words, "new");
    assert.deepEqual(names(), expected);
    assert.equal(onPage.get(1)?.holds, "notes");
  }
  for (const [index, operation] of normal.calls.entries()) {
    for (const after of [false, true]) {
      restore(start);
      const fault = recordingPage(index + 1, after);
      await assert.rejects(run(fault.remote), /lost request|lost reply/);
      const where = `${after ? "after" : "before"} ${operation}`;
      assert.ok(newest() === "build-501" || newest() === "build-601", where);
      assert.equal(fault.calls[index + 1], "list", where);
      await restart();
    }
  }
  for (const saved of normal.states) {
    restore(saved);
    await restart();
  }
});

await test("a second outage during rollback leaves the old file recoverable on restart", async () => {
  await put(101);
  const down: Page = {
    ...page,
    rename: async (file, name) => {
      if (name === newestName) throw new Error("offline");
      await page.rename(file, name);
    },
  };
  await assert.rejects(publish(down, build(201), "new"), /restore/);
  assert.equal(newest(), undefined);
  await assert.rejects(put(101), /already up/);
  assert.equal(newest(), "build-101");
  await put(201);
  assert.equal(newest(), "build-201");
  assert.equal(names().length, 3);
});

await test("restart restores the parked download before a failed staged upload", async () => {
  await put(101);
  const [live] = (await page.files()).filter((file) => file.name === newestName);
  assert.ok(live);
  await page.rename(live, previousName);
  await page.upload("abandoned", "questing-test-uploading.apk");

  stopBefore = "upload questing-test-uploading.apk";
  await assert.rejects(put(201), /GitHub stopped answering/);
  assert.equal(newest(), "build-101");
  assert.equal(publishedCommit(words), build(101).commit);
});

await test("an abandoned upload is never promoted when no parked download exists", async () => {
  await page.upload("abandoned", "questing-test-uploading.apk");
  const { remote, calls } = recordingPage();
  stopBefore = "upload questing-test-uploading.apk";

  await assert.rejects(publish(remote, build(201), "new"), /GitHub stopped answering/);
  assert.ok(!calls.includes(`rename to ${newestName}`));
  assert.deepEqual(names(), []);
});

for (const [problem, name, change] of [
  ["a replaced live file", newestName, { id: 90 }],
  ["a replaced numbered file", "questing-test-build-201-201aaaa.apk", { id: 91 }],
  ["a missing staged name", "questing-test-uploading.apk", { name: "wrong.apk" }],
  ["a different staged ID", "questing-test-uploading.apk", { id: 92 }],
  ["a different staged digest", "questing-test-uploading.apk", { digest: "different" }],
] as const) {
  await test(`staged readback stops before the swap with ${problem}`, async () => {
    await put(101);
    const { remote, calls } = recordingPage();
    let reads = 0;
    const files = async () => {
      const listed = await remote.files();
      return ++reads === 2
        ? listed.map((file) => (file.name === name ? { ...file, ...change } : file))
        : listed;
    };

    await assert.rejects(
      publish({ ...remote, files }, build(201), "new"),
      /Could not confirm the staged upload/,
    );
    assert.ok(!calls.some((call) => call.startsWith("rename")));
    assert.equal(newest(), "build-101");
    assert.equal(publishedCommit(words), build(101).commit);
  });
}

for (const [problem, change] of [
  ["the wrong ID", { id: 90 }],
  ["the wrong name", { name: "wrong.apk" }],
  ["the wrong digest", { digest: "different" }],
] as const) {
  await test(`promoted readback keeps the previous download and words with ${problem}`, async () => {
    await put(101);
    const { remote, calls } = recordingPage();
    let reads = 0;
    const files = async () => {
      const listed = await remote.files();
      return ++reads === 3
        ? listed.map((file) => (file.name === newestName ? { ...file, ...change } : file))
        : listed;
    };

    await assert.rejects(
      publish({ ...remote, files }, build(201), "new"),
      /Could not confirm the new download/,
    );
    assert.ok(!calls.includes("words"));
    assert.ok(!calls.includes(`remove ${previousName}`));
    assert.ok(names().includes(previousName));
    assert.equal(publishedCommit(words), build(101).commit);
  });
}

await test("a recovery error keeps the original publishing error first", async () => {
  const publishError = new Error("first list failed");
  const recoveryError = new Error("recovery list also failed");
  let reads = 0;
  const remote: Page = {
    ...page,
    files: () => Promise.reject(++reads === 1 ? publishError : recoveryError),
  };

  await assert.rejects(publish(remote, build(201), "new"), (error) => {
    assert.ok(error instanceof AggregateError);
    assert.deepEqual(error.errors, [publishError, recoveryError]);
    return true;
  });
});

await test("an interrupted repeat keeps the numbered copy that blocks a downgrade", async () => {
  await put(201);
  const interrupted: Page = {
    ...page,
    remove: async (file) => {
      await page.remove(file);
      throw new Error("lost reply");
    },
    setWords: () => Promise.reject(new Error("stopped")),
  };
  await assert.rejects(publish(interrupted, build(201), "again"), /stopped/);

  await assert.rejects(put(101), /already up/);
  assert.equal(newest(), "build-201");
});

await test("a lost rollback reply is resolved by reading the restored name", async () => {
  await put(101);
  const remote: Page = {
    ...page,
    rename: async (file, name) => {
      if (file.name === "questing-test-uploading.apk") throw new Error("promotion failed");
      await page.rename(file, name);
      if (name === newestName) throw new Error("restore reply lost");
    },
  };
  await assert.rejects(publish(remote, build(201), "new"), /promotion failed/);
  assert.equal(newest(), "build-101");
  await put(201);
  assert.equal(newest(), "build-201");
});
