// Exercise migrations, seeds and isolation through the same client as the server.
import assert from "node:assert/strict";
import { createServer } from "node:net";
import { once } from "node:events";
import { test } from "node:test";

import { withTestDatabase } from "./database.ts";

await test("two simultaneous fixtures keep their own quests, profiles and ports", async () => {
  await withTestDatabase(async ({ db, poster, worker, paid, help, port }) => {
    assert.notEqual(poster.id, worker.id);
    assert.equal(paid.posterId, poster.id);
    assert.equal(paid.kind, "paid");
    assert.equal(paid.payCents, 4000);
    assert.equal(help.kind, "help");
    assert.equal(help.payCents, null);
    assert.equal(help.payUnit, null);
    assert.equal(await db.profile.count(), 2);

    await withTestDatabase(async (other) => {
      assert.notEqual(port, other.port);
      assert.equal(await other.db.quest.count(), 2);
      assert.equal(await other.db.quest.findUnique({ where: { id: paid.id } }), null);
      await other.db.quest.deleteMany();
      assert.equal(await other.db.quest.count(), 0);
    });
    assert.equal(await db.quest.count(), 2);
  });
});

await test("an assertion failure reaches the caller after the database closes", async () => {
  const failure = new Error("fixture callback failed");
  let releasedPort = 0;
  await assert.rejects(
    withTestDatabase(async ({ db, port }) => {
      releasedPort = port;
      await db.account.count();
      throw failure;
    }),
    (error) => error === failure,
  );
  assert.ok(releasedPort > 0);
  const probe = createServer();
  try {
    probe.listen(releasedPort, "127.0.0.1");
    await once(probe, "listening");
  } finally {
    probe.close();
  }
});
