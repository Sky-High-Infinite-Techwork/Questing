// Which server may email, and that the stand-in sends one email for each key and nowhere else.
import assert from "node:assert/strict";
import { mkdtemp, readdir, readFile, rm, stat } from "node:fs/promises";
import { Socket } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";

import type { Email } from "../slots.ts";
import { chooseEmail, createTestEmail } from "./email.ts";

const first = {
  to: "rowan@example.com",
  subject: "Your copy",
  text: "Open it here.\nIt’s private.",
};
const second = { to: "june@example.com", subject: "Your copy", text: "Open it here." };
const invalid = { name: "ServiceRefusal", reason: "invalid" };

async function makeFolder(t: TestContext) {
  const folder = await mkdtemp(join(tmpdir(), "questing-emails-"));
  t.after(() => rm(folder, { recursive: true }));
  return folder;
}

async function readEmails(file: string): Promise<unknown[]> {
  const lines = (await readFile(file, "utf8")).split("\n");
  assert.equal(lines.pop(), "");
  return lines.map((line): unknown => JSON.parse(line));
}

function setUp() {
  const delivered: Email[] = [];
  return { delivered, email: createTestEmail((email) => void delivered.push(email)) };
}

await test("each key sends one email, whole, and never leaves the computer", async (t) => {
  const connect = t.mock.method(Socket.prototype, "connect");
  const { delivered, email } = setUp();
  await email.send("one", first);
  await email.send("one", { ...first });
  assert.deepEqual(delivered, [first]);
  await email.send("two", second);
  await email.send("three", first);
  assert.deepEqual(delivered, [first, second, first]);
  assert.equal(connect.mock.callCount(), 0);
});

await test("the same email asked for twice at once goes out once, and both wait for it", async () => {
  const delivery = Promise.withResolvers<undefined>();
  let deliveries = 0;
  let finished = 0;
  const email = createTestEmail(() => {
    deliveries += 1;
    return delivery.promise;
  });
  const sending = [1, 2].map(() => email.send("one", first).then(() => (finished += 1)));
  await new Promise(setImmediate);
  assert.deepEqual([deliveries, finished], [1, 0]);
  delivery.resolve(undefined);
  await Promise.all(sending);
  assert.deepEqual([deliveries, finished], [1, 2]);
});

await test("a used key refuses a different email", async () => {
  const { delivered, email } = setUp();
  await email.send("one", first);
  for (const change of [{ to: second.to }, { subject: "Hello" }, { text: "Hello" }]) {
    await assert.rejects(email.send("one", { ...first, ...change }), invalid);
  }
  await email.send("one", first);
  assert.deepEqual(delivered, [first]);
});

await test("a blank key, address, subject or text is refused, and the key stays unused", async () => {
  const { delivered, email } = setUp();
  for (const blank of ["", " \n"]) {
    await assert.rejects(email.send(blank, first), invalid);
    for (const part of ["to", "subject", "text"]) {
      await assert.rejects(email.send("one", { ...first, [part]: blank }), invalid, part);
    }
  }
  assert.deepEqual(delivered, []);
  await email.send("one", first);
  assert.deepEqual(delivered, [first]);
});

await test("a failed delivery is unclear, not a clear no, and the same key can try again", async () => {
  const delivered: Email[] = [];
  let isDown = true;
  const email = createTestEmail((sent) => {
    if (isDown) throw new Error("email is down");
    delivered.push(sent);
  });
  const down = { name: "Error", message: "email is down" };
  const both = [email.send("one", first), email.send("one", first)];
  await Promise.all(both.map((sending) => assert.rejects(sending, down)));
  isDown = false;
  await email.send("one", first);
  await email.send("one", first);
  assert.deepEqual(delivered, [first]);
});

await test("a test server adds each email to its file, even when they come at once", async (t) => {
  const file = join(await makeFolder(t), "emails.jsonl");
  const email = chooseEmail({ QUESTING_SITE: "test", QUESTING_EMAILS_FILE: file });
  await email.send("one", first);
  assert.deepEqual(await readEmails(file), [first]);
  const more = Array.from({ length: 20 }, (_, n) => ({ ...second, subject: String(n) }));
  await Promise.all(more.map((message) => email.send(message.subject, message)));
  const [kept, ...added] = await readEmails(file);
  assert.deepEqual(kept, first);
  // They can land in any order. Each one must be there once, on a line of its own.
  const inOrder = (emails: unknown[]) => emails.map((sent) => JSON.stringify(sent)).sort();
  assert.deepEqual(inOrder(added), inOrder(more));
  assert.equal((await stat(file)).mode & 0o777, 0o600);
});

await test("a file that can't be written fails the email and keeps it out of the error", async (t) => {
  const folder = await makeFolder(t);
  const email = chooseEmail({ QUESTING_SITE: "test", QUESTING_EMAILS_FILE: folder });
  await assert.rejects(email.send("one", first), (error) => {
    assert.ok(error instanceof Error);
    assert.doesNotMatch(String(error.stack), /rowan|Your copy|Open it/);
    return true;
  });
});

await test("a delivery that is passed in is used instead of the file", async (t) => {
  const folder = await makeFolder(t);
  const delivered: Email[] = [];
  const settings = { QUESTING_SITE: "test", QUESTING_EMAILS_FILE: join(folder, "emails.jsonl") };
  await chooseEmail(settings, (email) => void delivered.push(email)).send("one", first);
  assert.deepEqual(delivered, [first]);
  assert.deepEqual(await readdir(folder), []);
});

await test("every server but a test one with somewhere to deliver refuses all emails", async (t) => {
  const folder = await makeFolder(t);
  const file = join(folder, "emails.jsonl");
  const delivered: Email[] = [];
  const deliver = (email: Email) => void delivered.push(email);
  const refusals = {
    "no setting": chooseEmail({}),
    "no setting, with a file and a delivery": chooseEmail({ QUESTING_EMAILS_FILE: file }, deliver),
    "live, with a file": chooseEmail({ QUESTING_SITE: "live", QUESTING_EMAILS_FILE: file }),
    "live, with a delivery": chooseEmail({ QUESTING_SITE: "live" }, deliver),
    "a near miss": chooseEmail({ QUESTING_SITE: "Test", QUESTING_EMAILS_FILE: file }, deliver),
    "an empty setting": chooseEmail({ QUESTING_SITE: "", QUESTING_EMAILS_FILE: file }, deliver),
    "test, with no file": chooseEmail({ QUESTING_SITE: "test" }),
    "test, with an empty file name": chooseEmail({
      QUESTING_SITE: "test",
      QUESTING_EMAILS_FILE: "",
    }),
  };
  const message = "There is no email service on this server";
  for (const [name, email] of Object.entries(refusals)) {
    await assert.rejects(email.send("one", first), { name: "Error", message }, name);
  }
  assert.deepEqual(delivered, []);
  assert.deepEqual(await readdir(folder), []);
});
