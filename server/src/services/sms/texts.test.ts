// Which server may text, and that the stand-in delivers each text once and nowhere else.
import assert from "node:assert/strict";
import { mkdtemp, readdir, readFile, rm, stat } from "node:fs/promises";
import { Socket } from "node:net";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { test, type TestContext } from "node:test";

import { chooseTexts, createTestTexts, type Text } from "./texts.ts";

const first = { phone: "+13075550142", code: "012345" };
const second = { phone: "+13075550143", code: "000000" };

async function makeFolder(t: TestContext) {
  const folder = await mkdtemp(join(tmpdir(), "questing-texts-"));
  t.after(() => rm(folder, { recursive: true }));
  return folder;
}

async function readTexts(file: string): Promise<unknown[]> {
  const lines = (await readFile(file, "utf8")).split("\n");
  assert.equal(lines.pop(), "");
  return lines.map((line): unknown => JSON.parse(line));
}

await test("each text is delivered once, with its zeroes, and never leaves the computer", async (t) => {
  const connect = t.mock.method(Socket.prototype, "connect");
  const delivered: Text[] = [];
  const texts = createTestTexts((text) => void delivered.push(text));
  await texts.sendCode(first.phone, first.code);
  assert.deepEqual(delivered, [first]);
  await texts.sendCode(second.phone, second.code);
  assert.deepEqual(delivered, [first, second]);
  const notice = { phone: first.phone, words: "Your number was changed." };
  await texts.sendNotice(notice.phone, notice.words);
  assert.deepEqual(delivered, [first, second, notice]);
  assert.equal(connect.mock.callCount(), 0);
});

await test("a text counts as sent only once its delivery is finished", async () => {
  const delivery = Promise.withResolvers<undefined>();
  let isSent = false;
  const sending = createTestTexts(() => delivery.promise)
    .sendCode(first.phone, first.code)
    .then(() => (isSent = true));
  await new Promise(setImmediate);
  assert.equal(isSent, false);
  delivery.resolve(undefined);
  await sending;
  assert.equal(isSent, true);
});

await test("a failed delivery is a failed text, and the next one can work", async () => {
  const delivered: Text[] = [];
  let isDown = true;
  const texts = createTestTexts((text) => {
    if (isDown) throw new Error("texts are down");
    delivered.push(text);
  });
  await assert.rejects(texts.sendCode(first.phone, first.code), /texts are down/);
  assert.deepEqual(delivered, []);
  isDown = false;
  await texts.sendCode(first.phone, second.code);
  assert.deepEqual(delivered, [{ phone: first.phone, code: second.code }]);
});

await test("a test server adds each text to its file, even when they come at once", async (t) => {
  const file = join(await makeFolder(t), "texts.jsonl");
  const texts = chooseTexts({ QUESTING_SITE: "test", QUESTING_TEXTS_FILE: file });
  await texts.sendCode(first.phone, first.code);
  assert.deepEqual(await readTexts(file), [first]);
  const more = Array.from({ length: 20 }, (_, n) => ({
    phone: second.phone,
    code: String(n).padStart(6, "0"),
  }));
  await Promise.all(more.map(({ phone, code }) => texts.sendCode(phone, code)));
  const [kept, ...added] = await readTexts(file);
  assert.deepEqual(kept, first);
  // They can land in any order. Each one must be there once, on a line of its own.
  const inOrder = (texts: unknown[]) => texts.map((text) => JSON.stringify(text)).sort();
  assert.deepEqual(inOrder(added), inOrder(more));
  assert.equal((await stat(file)).mode & 0o777, 0o600);
});

await test("a file that can't be written fails the text and keeps the number and code out of the error", async (t) => {
  const folder = await makeFolder(t);
  const texts = chooseTexts({ QUESTING_SITE: "test", QUESTING_TEXTS_FILE: folder });
  await assert.rejects(texts.sendCode(first.phone, first.code), (error) => {
    assert.ok(error instanceof Error);
    assert.doesNotMatch(String(error.stack), /3075550142|012345/);
    return true;
  });
});

await test("a delivery that is passed in is used instead of the file", async (t) => {
  const folder = await makeFolder(t);
  const delivered: Text[] = [];
  const settings = { QUESTING_SITE: "test", QUESTING_TEXTS_FILE: join(folder, "texts.jsonl") };
  await chooseTexts(settings, (text) => void delivered.push(text)).sendCode(
    first.phone,
    first.code,
  );
  assert.deepEqual(delivered, [first]);
  assert.deepEqual(await readdir(folder), []);
});

await test("every server but a test one with somewhere to deliver refuses all texts", async (t) => {
  const folder = await makeFolder(t);
  const file = join(folder, "texts.jsonl");
  const delivered: Text[] = [];
  const deliver = (text: Text) => void delivered.push(text);
  const refusals = {
    "no setting": chooseTexts({}),
    "no setting, with a file and a delivery": chooseTexts({ QUESTING_TEXTS_FILE: file }, deliver),
    "live, with a file": chooseTexts({ QUESTING_SITE: "live", QUESTING_TEXTS_FILE: file }),
    "live, with a delivery": chooseTexts({ QUESTING_SITE: "live" }, deliver),
    "a near miss": chooseTexts({ QUESTING_SITE: "Test", QUESTING_TEXTS_FILE: file }, deliver),
    "an empty setting": chooseTexts({ QUESTING_SITE: "", QUESTING_TEXTS_FILE: file }, deliver),
    "test, with no file": chooseTexts({ QUESTING_SITE: "test" }),
    "test, with an empty file name": chooseTexts({
      QUESTING_SITE: "test",
      QUESTING_TEXTS_FILE: "",
    }),
    "test, with only spaces": chooseTexts({ QUESTING_SITE: "test", QUESTING_TEXTS_FILE: "  " }),
    "test, with part of a path": chooseTexts({
      QUESTING_SITE: "test",
      QUESTING_TEXTS_FILE: relative(process.cwd(), file),
    }),
  };
  const noService = { message: "There is no texts service on this server" };
  for (const [name, texts] of Object.entries(refusals)) {
    await assert.rejects(texts.sendCode(first.phone, first.code), noService, name);
    await assert.rejects(texts.sendNotice(first.phone, "Hello"), noService, name);
  }
  assert.deepEqual(delivered, []);
  assert.deepEqual(await readdir(folder), []);
});
