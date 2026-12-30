import assert from "node:assert/strict";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import { withTestDatabase } from "../../../tests/database.ts";
import { inboxPassword } from "../../deploy/test/check-site.ts";
import { startRound } from "../../deploy/test/test-data.ts";
import { chooseTexts } from "../../src/services/sms/texts.ts";
import { isGoodPass, makePass, passSeconds, tryPassword } from "./door.ts";
import { type Database, deliverToInbox, readInbox } from "./inbox.ts";

const password = "a-made-up-password";
const settings = { QUESTING_SITE: "test", TEST_INBOX_PASSWORD: password };

async function withInbox(run: (db: Database) => Promise<void>): Promise<void> {
  await withTestDatabase(async ({ db }) => {
    await startRound(db, "1");
    await run(db);
  });
}

const words = async (db: Database) => (await readInbox(db)).map((message) => message.words);

await test("there is an inbox only on a test site with a password", async () => {
  assert.equal(inboxPassword(settings), password);
  await withInbox((db) => {
    for (const changes of [
      { QUESTING_SITE: "live" },
      { QUESTING_SITE: undefined },
      { TEST_INBOX_PASSWORD: "" },
    ]) {
      assert.equal(inboxPassword({ ...settings, ...changes }), undefined);
      assert.equal(deliverToInbox({ ...settings, ...changes }, db), undefined);
    }
    const toFile = { ...settings, QUESTING_TEXTS_FILE: join(tmpdir(), "texts.jsonl") };
    assert.equal(deliverToInbox(toFile, db), undefined, "a journey's file comes first");
    return Promise.resolve();
  });
});

await test("a code for a made-up number shows, newest first, and any other number is refused", async () => {
  await withInbox(async (db) => {
    const texts = chooseTexts(settings, deliverToInbox(settings, db));
    await texts.sendCode("+13075550142", "111111");
    await texts.sendCode("+12125550199", "222222");
    for (const phone of ["+13075550200", "+13075550099", "+13075551142", "+130755501420"]) {
      await assert.rejects(texts.sendCode(phone, "333333"), /only texts made-up numbers/, phone);
    }
    assert.deepEqual(await words(db), ["222222", "111111"]);
  });
});

await test("a notice shows its words, and follows the same rule about numbers", async () => {
  await withInbox(async (db) => {
    const texts = chooseTexts(settings, deliverToInbox(settings, db));
    await texts.sendNotice("+13075550142", "Something changed.");
    await assert.rejects(texts.sendNotice("+13075550200", "No."), /only texts made-up numbers/);
    assert.deepEqual(await words(db), ["Something changed."]);
  });
});

await test("a message is deleted after an hour, and a new round empties the inbox", async () => {
  await withInbox(async (db) => {
    const texts = chooseTexts(settings, deliverToInbox(settings, db));
    const count = async () => {
      const [row] = await db.$queryRaw<{ count: number }[]>`
        SELECT count(*)::int AS count FROM test_site.messages`;
      return row?.count;
    };
    await texts.sendCode("+13075550142", "111111");
    await db.$executeRaw`UPDATE test_site.messages SET sent_at = now() - interval '59 minutes'`;
    assert.deepEqual(await words(db), ["111111"]);
    await db.$executeRaw`UPDATE test_site.messages SET sent_at = now() - interval '61 minutes'`;
    assert.deepEqual(await words(db), []);
    assert.equal(await count(), 0, "it is gone, not only hidden");

    await texts.sendCode("+13075550142", "222222");
    await startRound(db, "1");
    assert.equal(await count(), 1);
    await startRound(db, "2");
    assert.equal(await count(), 0);
  });
});

await test("5 wrong tries lock one visitor for 15 minutes, and no one else", async () => {
  await withInbox(async (db) => {
    const attempt = (typed: string, address: string | null) =>
      tryPassword(db, { password, typed, address });
    const answers: string[] = [];
    for (let i = 0; i < 5; i++) answers.push(await attempt("wrong", "192.0.2.1"));
    assert.deepEqual(answers, ["wrong", "wrong", "wrong", "wrong", "locked"]);
    assert.equal(await attempt(password, "192.0.2.1"), "locked");
    assert.equal(await attempt(password, "192.0.2.2"), "open");

    await db.$executeRaw`UPDATE test_site.wrong_tries SET last_at = now() - interval '14 minutes'`;
    assert.equal(await attempt(password, "192.0.2.1"), "locked");
    await db.$executeRaw`UPDATE test_site.wrong_tries SET last_at = now() - interval '16 minutes'`;
    assert.equal(await attempt(password, "192.0.2.1"), "open");

    const [saved] = await db.$queryRaw<{ all: string }[]>`
      SELECT coalesce(string_agg(visitor, ' '), '') AS all FROM test_site.wrong_tries`;
    assert.ok(!saved?.all.includes("192.0.2"), "no address is kept");
  });
});

await test("the right password clears the wrong tries", async () => {
  await withInbox(async (db) => {
    for (const typed of ["1", "2", "3", "4", password, "5", "6", "7", "8"]) {
      const answer = await tryPassword(db, { password, typed, address: "192.0.2.1" });
      assert.equal(answer, typed === password ? "open" : "wrong");
    }
  });
});

await test("one block of IPv6 addresses is one visitor, and so is everyone without an address", async () => {
  await withInbox(async (db) => {
    const attempt = (address: string | null) =>
      tryPassword(db, { password, typed: "wrong", address });
    const sameBlock = ["2001:db8:0:1::1", "2001:db8::1:0:0:0:2", "2001:DB8:0:1:9:9:9:9"];
    for (const address of [...sameBlock, "2001:0db8:0:1::4"]) await attempt(address);
    assert.equal(await attempt("2001:db8:0:1::5"), "locked");
    assert.equal(await attempt("2001:db8:0:2::5"), "wrong");

    for (let i = 0; i < 4; i++) await attempt(null);
    assert.equal(await attempt(null), "locked");
  });
});

await test("a pass works for a day, and only with the password that made it", () => {
  const now = new Date("2027-01-04T19:00:00Z");
  const later = (seconds: number) => new Date(now.getTime() + seconds * 1000);
  const pass = makePass(password, now);
  assert.equal(isGoodPass(password, pass, later(passSeconds - 1)), true);
  assert.equal(isGoodPass(password, pass, later(passSeconds)), false);
  assert.equal(isGoodPass("another-password-here", pass, now), false);

  const [ends, signature] = pass.split(".");
  assert.equal(
    isGoodPass(password, `${String(Number(ends) + 1000)}.${String(signature)}`, now),
    false,
  );
  for (const made of [undefined, "", ".", String(ends)]) {
    assert.equal(isGoodPass(password, made, now), false);
  }
});
