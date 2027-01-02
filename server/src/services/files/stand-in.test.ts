// Sends and opens files through the stand-in's own links, and tries to get around them.
import assert from "node:assert/strict";
import { test } from "node:test";

import { withTestDatabase } from "../../../../tests/database.ts";
import { runJobs } from "../../jobs/run-jobs.ts";
import { answerFileLink, standInFiles, standInJobs } from "./stand-in.ts";

const hour = 60 * 60_000;
const megabyte = 1024 * 1024;
const photo = Uint8Array.from([1, 2, 3, 0, 255]);

type Link = Awaited<ReturnType<ReturnType<typeof standInFiles>["linkToSend"]>>;
type World = ReturnType<typeof makeWorld>;

function standInTest(name: string, run: (world: World) => Promise<void>) {
  return test(name, { timeout: 60_000 }, () => withTestDatabase(({ db }) => run(makeWorld(db))));
}

function makeWorld(db: Parameters<Parameters<typeof withTestDatabase>[0]>[0]["db"]) {
  let now = new Date("2027-01-04T19:00:00Z");
  const clock = () => now;
  const store = standInFiles({ db, clock, publicUrl: "http://localhost:4310" });
  const inAnHour = new Date(now.getTime() + hour);
  const visit = (url: string, init?: RequestInit) =>
    answerFileLink(new Request(url, init), new URL(url).pathname.replace("/files/", ""), {
      db,
      clock,
    });
  return {
    store,
    inAnHour,
    visit,
    linkFor: (key: string) => store.linkToSend(key, "image/jpeg", inAnHour),
    put: async (
      link: Link,
      body: RequestInit["body"] = photo,
      more: Record<string, string> = {},
    ) => {
      // A body that arrives in pieces needs "duplex", which the types don't know yet.
      const init = { method: "PUT", headers: { ...link.headers, ...more }, body, duplex: "half" };
      return (await visit(link.url, init)).status;
    },
    pass: (ms: number) => {
      now = new Date(now.getTime() + ms);
    },
    runJobs: () => runJobs({ db, clock, kinds: standInJobs({ db, clock }) }),
  };
}

await standInTest("a file goes in once and comes back the same", async (world) => {
  const { store, inAnHour, visit, linkFor, put } = world;
  const link = await linkFor("one");
  assert.match(link.url, /^http:\/\/localhost:4310\/files\/one\?/);
  assert.equal(await store.read("one"), null);
  assert.equal((await visit(await store.linkToOpen("one", inAnHour, "other"))).status, 404);

  assert.equal(await put(link), 200);
  assert.equal(await put(link, Uint8Array.from([9])), 412);
  assert.deepEqual(await store.read("one"), photo);
  const opened = await visit(await store.linkToOpen("one", inAnHour, "other"));
  assert.equal(opened.status, 200);
  assert.equal(opened.headers.get("content-type"), "image/jpeg");
  assert.equal(opened.headers.get("cache-control"), "private, no-store");
  assert.deepEqual(new Uint8Array(await opened.arrayBuffer()), photo);

  await store.delete("one");
  await store.delete("one");
  assert.equal(await store.read("one"), null);
  assert.equal(await put(link), 403);
});

await standInTest(
  "a link works only for its own file, its own use and its own hour",
  async (world) => {
    const { store, inAnHour, visit, linkFor, put, pass } = world;
    const link = await linkFor("one");
    const other = await linkFor("two");
    const url = new URL(link.url);
    const changed = (change: (url: URL) => void) => {
      const copy = new URL(url);
      change(copy);
      return { ...link, url: copy.href };
    };
    const later = String(inAnHour.getTime() + hour);
    for (const wrong of [
      changed((copy) => (copy.pathname = "/files/two")),
      changed((copy) => (copy.pathname = "/files/none")),
      changed((copy) => {
        copy.searchParams.set("ends", later);
      }),
      changed((copy) => {
        copy.searchParams.delete("proof");
      }),
      { ...link, url: await store.linkToOpen("one", inAnHour, "other") },
    ]) {
      assert.equal(await put(wrong), 403, wrong.url);
    }
    assert.equal(await put(link), 200);
    assert.equal((await visit(link.url)).status, 403, "a link to send can't open");
    const open = await store.linkToOpen("one", inAnHour, "other");
    pass(hour);
    assert.equal((await visit(open)).status, 403);
    assert.equal(await put(other), 403);
  },
);

await standInTest("a file that is cut off, too big or another kind isn't kept", async (world) => {
  const { store, linkFor, put } = world;
  const link = await linkFor("one");
  const cut = new ReadableStream<Uint8Array>({
    start: (body) => {
      body.enqueue(photo);
    },
    pull: (body) => {
      body.error(new Error("The signal dropped"));
    },
  });
  assert.equal(await put(link, cut), 400);
  assert.equal(await put(link, photo, { "Content-Length": "6" }), 400);
  assert.equal(await put(link, new Uint8Array()), 400);
  assert.equal(await put(link, new Uint8Array(25 * megabyte + 1)), 413);
  assert.equal(await put(link, photo, { "Content-Type": "text/html" }), 403);
  assert.equal(await store.read("one"), null);
  assert.equal(await put(link), 200, "the same link still works");
});

await standInTest("files are deleted after 7 days", async (world) => {
  const { store, linkFor, put, pass, runJobs } = world;
  await put(await linkFor("one"));
  pass(7 * 24 * hour);
  await put(await linkFor("two"));
  await runJobs();
  assert.deepEqual(await store.read("one"), photo);
  pass(hour);
  await runJobs();
  assert.equal(await store.read("one"), null);
});
