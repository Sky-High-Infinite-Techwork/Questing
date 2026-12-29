// Sends one request many times at once, from several servers, on a real database. The in-test
// database has one connection, so only this proves that the copies wait for each other.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

import * as settings from "@questing/shared/actions/settings";

import { connectDatabase } from "../../../server/prisma/client.ts";
import { registerActions } from "../../../server/src/actions/handlers.ts";
import { requestJobs } from "../../../server/src/actions/repeat/request-jobs.ts";
import { sendTap } from "../../../server/src/actions/repeat/send-tap.ts";
import { repeatActions } from "../../../server/src/actions/repeat/take-back.ts";
import { runJobs } from "../../../server/src/jobs/run-jobs.ts";
import { people } from "../seed/world.ts";
import { serverJourney } from "../server-journey.ts";

const rake = { name: "Rake" };
const minute = 60_000;

type AddTool = NonNullable<Parameters<typeof registerActions<typeof settings>>[1]["addTool"]>;

/** Three servers on one database, each with its own connections, and one clock they all go by. */
async function onThreeServers(
  databaseUrl: string,
  addTool: AddTool,
  run: (
    servers: ReturnType<typeof makeServer>[],
    db: ReturnType<typeof connectDatabase>,
    pass: (ms: number) => void,
  ) => Promise<void>,
) {
  let ahead = 0;
  const clock = () => new Date(Date.now() + ahead);
  const databases = [1, 2, 3].map(() => connectDatabase(databaseUrl, 6));
  const [db] = databases;
  assert.ok(db);
  try {
    await run(
      databases.map((each) => makeServer(each, addTool, clock)),
      db,
      (ms) => {
        ahead += ms;
      },
    );
  } finally {
    await Promise.all(databases.map((each) => each.$disconnect()));
  }
}

function makeServer(db: ReturnType<typeof connectDatabase>, addTool: AddTool, clock: () => Date) {
  const actions = { ...repeatActions(db), ...registerActions(settings, { addTool }) };
  const findPerson = () => Promise.resolve({ accountId: people.pat.id, sessionId: randomUUID() });
  const send = (name: string, input: object, id: string) =>
    sendTap(
      { db, actions, clock, findPerson },
      { name, input, id, at: clock().toISOString(), as: "pat" },
    );
  return {
    add: (id: string) => send("addTool", rake, id),
    takeBack: (requestId: string) => send("takeBack", { requestId }, randomUUID()),
    runJobs: () => runJobs({ db, clock, kinds: requestJobs({ db, clock, actions }) }),
  };
}

await serverJourney("a tap taken back while it is sent runs once or never", ({ databaseUrl }) => {
  const runs: string[] = [];
  const addTool: AddTool = {
    who: "signed_in",
    kind: "write",
    run: (input, _person, { requestId }) => {
      runs.push(requestId);
      return Promise.resolve({ ok: true, data: input });
    },
  };
  return onThreeServers(databaseUrl, addTool, async ([one, two, three]) => {
    assert.ok(one && two && three);
    const race = async (round: number) => {
      const id = randomUUID();
      // The odd rounds start with the take back, so both orders happen.
      const early = round % 2 ? three.takeBack(id) : undefined;
      const adding = Promise.all([one.add(id), two.add(id)]);
      const taken = await (early ?? three.takeBack(id));
      await adding;
      const ran = runs.filter((each) => each === id).length;
      assert.deepEqual(taken.data, { outcome: ran === 0 ? "taken_back" : "already_done" });
      assert.ok(ran <= 1, `It ran ${String(ran)} times`);
      assert.equal((await one.add(id)).code, ran === 0 ? "taken_back" : undefined);
    };
    for (let round = 0; round < 40; round += 1) await race(round);
  });
});

await serverJourney("copies and timed jobs together hold money once", ({ databaseUrl }) => {
  const calls: string[] = [];
  let isUp = true;
  const addTool: AddTool = {
    who: "signed_in",
    kind: "write_outside",
    call: async (_input, _person, { key }) => {
      calls.push(key);
      await new Promise((resolve) => setTimeout(resolve, 20));
      return isUp ? { said: "yes", reference: key } : { said: "unclear" };
    },
    save: async (input, { accountId }, _answer, { tx, requestId }) => {
      const saved = { accountId, kind: "test", newestLine: "It saved" };
      // The database lets each event in once, so a second save would fail.
      await tx.notification.create({ data: { ...saved, eventKey: requestId } });
      return { ok: true, data: input };
    },
    undo: () => Promise.resolve("undone"),
  };
  return onThreeServers(databaseUrl, addTool, async (servers, db, pass) => {
    const sendCopies = (id: string) =>
      [...servers, ...servers, ...servers].map(async ({ add }) => {
        const answer = await add(id);
        assert.ok(answer.ok || answer.code === "still_running", JSON.stringify(answer));
      });
    for (let round = 0; round < 10; round += 1) {
      const id = randomUUID();
      calls.length = 0;
      isUp = true;
      await Promise.all(sendCopies(id));
      assert.equal(calls.length, 1, "Only one copy calls the service");

      // Now the reply is lost, and the phone comes back just as every server runs its jobs.
      const lost = randomUUID();
      isUp = false;
      await servers[0]?.add(lost);
      calls.length = 0;
      isUp = true;
      pass(6 * minute);
      await Promise.all([...servers.map((server) => server.runJobs()), ...sendCopies(lost)]);
      assert.deepEqual(calls, [`${people.pat.id}/${lost}`]);
    }
    assert.equal(await db.notification.count({ where: { kind: "test" } }), 20);
    assert.equal(await db.actionRequest.count({ where: { leaseId: { not: null } } }), 0);
  });
});

await serverJourney("a stuck question to the database is stopped", ({ databaseUrl }) => {
  const addTool: AddTool = {
    who: "signed_in",
    kind: "write",
    run: async (input, _person, { tx }) => {
      await tx.$queryRaw`SELECT pg_sleep(30)::text`;
      return { ok: true, data: input };
    },
  };
  return onThreeServers(databaseUrl, addTool, async ([server], db) => {
    const start = Date.now();
    assert.equal((await server?.add(randomUUID()))?.code, "server_error");
    const seconds = (Date.now() - start) / 1000;
    assert.ok(seconds > 7 && seconds < 12, `It took ${String(seconds)} seconds`);
    // The limit is for that one transaction only.
    const [limit] = await db.$queryRaw<{ statement_timeout: string }[]>`SHOW statement_timeout`;
    assert.equal(limit?.statement_timeout, "0");
  });
});
