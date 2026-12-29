// Pauses, closes and opens accounts on a real database.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

import { withTestDatabase } from "../../../../tests/database.ts";
import { createStandingChanges } from "./change-standing.ts";
import { readStanding, refuseWhenPaused } from "./refuse-when-paused.ts";

const start = "2027-01-04T19:00:00.000Z";
const numberKey = "a made-up key";
const phone = "+13075550101";
const why = "Two people told us the same thing.";

type Fixture = Parameters<Parameters<typeof withTestDatabase>[0]>[0];
type World = Awaited<ReturnType<typeof makeWorld>>;

/** Pat is the poster from the fixture. There are two admins. */
function standingTest(name: string, run: (world: World) => Promise<void>) {
  return test(name, () => withTestDatabase(async (fixture) => run(await makeWorld(fixture))));
}

async function makeWorld({ db, poster, worker, port }: Fixture) {
  const clock = () => new Date(start);
  const ended: string[] = [];
  const changes = createStandingChanges({
    db,
    clock,
    numberKey,
    endOpenPosts: (_tx, posterId, because) => {
      ended.push(`${posterId} ${because}`);
      return Promise.resolve();
    },
  });
  const admin = async () =>
    (await db.account.create({ data: { isAdmin: true }, select: { id: true } })).id;
  const adminId = await admin();
  const who = { accountId: poster.id, adminId };
  const reasons = { reason: "scamming", why } as const;
  return {
    db,
    port,
    ended,
    changes,
    who,
    otherAdmin: { ...who, adminId: await admin() },
    samId: worker.id,
    pause: (by = who) => changes.pause({ ...by, ...reasons }),
    close: (by = who) => changes.close({ ...by, ...reasons }),
    refusal: (accountId = poster.id) => db.$transaction((tx) => refuseWhenPaused(tx, accountId)),
    standing: () => readStanding(db, poster.id),
  };
}

await standingTest("a paused or closed person is refused until it is lifted", async (w) => {
  await w.db.waitlistEntry.create({ data: { phone, town: "Denver" } });
  assert.equal(await w.refusal(), null);
  assert.equal(await w.pause(), "done");
  assert.equal((await w.refusal())?.code, "account_paused");
  assert.equal(await w.refusal(w.samId), null);
  assert.deepEqual(w.ended, [], "A paused person's posts stay up");
  assert.equal(await w.db.waitlistEntry.count(), 1, "A pause keeps their place");

  assert.equal(await w.close(), "done");
  assert.equal((await w.refusal())?.code, "account_closed");
  assert.deepEqual(w.ended, [`${w.who.accountId} account_closed`]);
  assert.equal(await w.db.waitlistEntry.count(), 0);
  const { numberMark } = await w.db.standing.findFirstOrThrow();
  assert.ok(numberMark && !numberMark.includes(phone.slice(-7)), "The number itself is not kept");

  assert.equal(await w.changes.open(w.who), "done");
  assert.equal(await w.refusal(), null);
  assert.equal((await w.db.standing.findFirstOrThrow()).numberMark, null);
  assert.equal(await w.changes.open(w.who), "already");
});

await standingTest("only an admin changes a standing, and never their own", async (w) => {
  const { accountId, adminId } = w.who;
  assert.equal(await w.pause({ accountId, adminId: w.samId }), "not_allowed");
  assert.equal(await w.close({ accountId: adminId, adminId }), "not_allowed");
  assert.equal(await w.pause({ accountId: randomUUID(), adminId }), "no_account");
  assert.equal(await w.pause({ accountId: w.otherAdmin.adminId, adminId }), "no_account");
  assert.equal(await w.db.standing.count(), 0);

  await w.close();
  assert.equal(await w.close(), "already");
  assert.equal(await w.pause(), "already");
  assert.equal(await w.changes.open({ accountId, adminId: w.samId }), "not_allowed");
  assert.equal(w.ended.length, 1);
});

await standingTest("the reason has words, and not too many", async (w) => {
  for (const bad of ["  ", "a".repeat(1001)]) {
    const change = { ...w.who, reason: "scamming", why: bad } as const;
    await assert.rejects(w.changes.pause(change));
    await assert.rejects(w.changes.close(change));
  }
  assert.equal(await w.standing(), "fine");
  assert.deepEqual(w.ended, []);
});

await standingTest("the server command pauses, closes and opens an account", async (w) => {
  const { accountId, adminId } = w.who;
  const command = fileURLToPath(new URL("./command.ts", import.meta.url));
  const run = async (...words: string[]) => {
    const env = {
      ...process.env,
      DATABASE_URL: `postgresql://postgres@127.0.0.1:${String(w.port)}/postgres`,
      QUESTING_NUMBER_KEY: numberKey,
    };
    const args = [command, ...words, "--account", accountId, "--admin", adminId];
    const { stdout } = await promisify(execFile)(process.execPath, args, { env });
    return stdout.trim();
  };
  const because = ["--reason", "scamming", "--why", why];
  assert.equal(await run("pause", ...because), "Done.");
  assert.equal(await w.standing(), "paused");
  assert.equal(await run("close", ...because), "Done.");
  assert.equal(await w.standing(), "closed");
  await assert.rejects(run("close", ...because), /already/);
  assert.equal(await run("open"), "Done.");
  await assert.rejects(run("pause", "--reason", "scamming"));
  await assert.rejects(run("delete"), /Say pause, close or open/);
  assert.equal(await w.standing(), "fine");
});
