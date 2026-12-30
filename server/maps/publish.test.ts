import type { TestContext } from "node:test";
import assert from "node:assert/strict";
import { appendFile, cp, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import type { Shelf } from "./shelf.ts";
import { createMapAnswers, mapFileName } from "./answer-map.ts";
import { sha256Of } from "./area-file.ts";
import { goBack, publish } from "./publish.ts";
import { bucketShelf, folderShelf } from "./shelf.ts";

const tiny = fileURLToPath(new URL("tiny/", import.meta.url));

async function emptyFolder(t: TestContext): Promise<string> {
  const folder = await mkdtemp(join(tmpdir(), "publish-"));
  t.after(() => rm(folder, { recursive: true }));
  return folder;
}

/** A whole map that differs from the others by the bytes after its end. */
async function newMap(t: TestContext, extra: string) {
  const from = await emptyFolder(t);
  await cp(tiny, from, { recursive: true });
  await appendFile(join(from, mapFileName), extra);
  const hash = await sha256Of(join(from, mapFileName));
  await writeFile(join(from, "area.build.json"), JSON.stringify({ sha256: hash }));
  return { from, hash };
}

/** The real map answers, reading the folder that maps are published to. */
async function setUp(t: TestContext) {
  const live = await emptyFolder(t);
  const answers = createMapAnswers({ folder: live }, "https://questing.test", () => undefined);
  const server = createServer((request, response) => {
    const path = new URL(request.url ?? "", "http://localhost").pathname.replace("/map/", "");
    void answers(new Request("http://localhost/map"), path).then(async (answer) => {
      response.writeHead(answer.status).end(Buffer.from(await answer.arrayBuffer()));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => {
    server.close();
    server.closeAllConnections();
  });
  const at = server.address();
  assert.ok(at && typeof at === "object");
  const address = `http://127.0.0.1:${String(at.port)}`;
  const logged: string[] = [];
  const log = (line: string) => logged.push(line);
  const send = (from: string, shelf: Shelf = folderShelf(live)) =>
    publish({ from, shelf, address, log });
  const hashOf = (name: string) => sha256Of(join(live, name));
  return { live, send, log, logged, hashOf };
}

test("the first publish has no previous map, and says so", async (t) => {
  const { live, send, logged, hashOf } = await setUp(t);
  const map = await newMap(t, "one");
  await send(map.from);
  assert.equal(await hashOf(mapFileName), map.hash);
  assert.ok(!(await readdir(live)).includes("area-previous.pmtiles"));
  assert.match(logged.join("\n"), /no map live yet/);
  assert.deepEqual(await readdir(join(live, "fonts")), await readdir(join(tiny, "fonts")));
  assert.deepEqual(await readdir(join(live, "sprites")), await readdir(join(tiny, "sprites")));
});

test("the second publish keeps the first, and going back restores it", async (t) => {
  const { live, send, log, hashOf } = await setUp(t);
  const [one, two] = [await newMap(t, "one"), await newMap(t, "two")];
  await send(one.from);
  await send(two.from);
  assert.equal(await hashOf(mapFileName), two.hash);
  assert.equal(await hashOf("area-previous.pmtiles"), one.hash);
  await goBack(folderShelf(live), log);
  assert.equal(await hashOf(mapFileName), one.hash);
});

test("publishing the live map again keeps the real previous one", async (t) => {
  const { send, hashOf } = await setUp(t);
  const [one, two] = [await newMap(t, "one"), await newMap(t, "two")];
  await send(one.from);
  await send(two.from);
  await send(two.from);
  assert.equal(await hashOf("area-previous.pmtiles"), one.hash);
});

test("going back with no previous map changes nothing", async (t) => {
  const { live, send, log, hashOf } = await setUp(t);
  const one = await newMap(t, "one");
  await send(one.from);
  const before = await readdir(live);
  await assert.rejects(goBack(folderShelf(live), log), /no map to go back to/);
  assert.equal(await hashOf(mapFileName), one.hash);
  assert.deepEqual(await readdir(live), before);
});

test("a stop at any step leaves a whole live map, and a second try finishes", async (t) => {
  const [one, two] = [await newMap(t, "one"), await newMap(t, "two")];
  let stops = 0;
  for (let step = 1; ; step += 1) {
    const { live, send, hashOf } = await setUp(t);
    await send(one.from);
    let left = step;
    const stopping = <Given extends unknown[], Got>(does: (...given: Given) => Promise<Got>) => {
      return (...given: Given): Promise<Got> => {
        left -= 1;
        return left > 0 ? does(...given) : Promise.reject(new Error("stopped"));
      };
    };
    const shelf = folderShelf(live);
    const finished = await send(two.from, {
      has: stopping(shelf.has),
      put: stopping(shelf.put),
      copy: stopping(shelf.copy),
      hash: stopping(shelf.hash),
    }).then(
      () => true,
      (error: unknown) => {
        assert.match(String(error), /stopped/);
        return false;
      },
    );
    if (finished) break;
    stops += 1;
    assert.ok([one.hash, two.hash].includes(await hashOf(mapFileName)));
    await send(two.from);
    assert.equal(await hashOf(mapFileName), two.hash);
    assert.equal(await hashOf("area-previous.pmtiles"), one.hash);
  }
  assert.ok(stops > 8);
});

test("a map that changed on its way up never goes live", async (t) => {
  const { live, send, hashOf } = await setUp(t);
  const [one, two] = [await newMap(t, "one"), await newMap(t, "two")];
  await send(one.from);
  const shelf = folderShelf(live);
  const put: Shelf["put"] = async (file, name) => {
    await shelf.put(file, name);
    if (name === "area-next.pmtiles") await appendFile(join(live, name), "x");
  };
  await assert.rejects(send(two.from, { ...shelf, put }), /changed on its way up/);
  assert.equal(await hashOf(mapFileName), one.hash);
});

test("a map that isn't the one its notes describe is refused", async (t) => {
  const { live, send } = await setUp(t);
  const one = await newMap(t, "one");
  await appendFile(join(one.from, mapFileName), "x");
  await assert.rejects(send(one.from), /build notes/);
  assert.deepEqual(await readdir(live), []);
});

test("a server that doesn't read the new map is noticed", async (t) => {
  const { send } = await setUp(t);
  const one = await newMap(t, "one");
  const elsewhere = folderShelf(await emptyFolder(t));
  await assert.rejects(send(one.from, elsewhere), /the server doesn't give its tiles \(503\)/);
});

test("a bucket is asked for the same things, and only 404 means a file isn't there", async (t) => {
  const folder = await emptyFolder(t);
  const ran: string[] = [];
  let fault = "An error occurred (404) when calling the HeadObject operation: Not Found";
  const shelf = bucketShelf("s3://maps/", async (...args) => {
    ran.push(args.join(" "));
    if (args[1] === "head-object") throw new Error(fault);
    const [, , from = "", to = ""] = args;
    const local = (address: string) => address.replace("s3://maps", folder);
    await writeFile(local(to), await readFile(local(from)));
  });
  await shelf.put(join(tiny, mapFileName), "area-next.pmtiles");
  await shelf.copy("area-next.pmtiles", mapFileName);
  assert.equal(await shelf.hash(mapFileName), await sha256Of(join(tiny, mapFileName)));
  assert.match(ran[1] ?? "", /^s3 cp s3:\/\/maps\/area-next.pmtiles s3:\/\/maps\/area.pmtiles /);

  assert.equal(await shelf.has(mapFileName), false);
  fault = "An error occurred (403) when calling the HeadObject operation: Forbidden";
  await assert.rejects(shelf.has(mapFileName), /403/);
});
