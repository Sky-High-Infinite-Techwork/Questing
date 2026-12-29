// Sends the same tap more than once through the real entry point, on a real database.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test, type TestContext } from "node:test";

import * as settings from "@questing/shared/actions/settings";

import { withTestDatabase } from "../../../../tests/database.ts";
import { refuseAndSave, registerActions, type SignedInPerson } from "../handlers.ts";
import { sendTap } from "./send-tap.ts";

const now = new Date("2027-01-04T19:00:00Z");
const tapped = "2027-01-04T18:30:00.000Z";
const rake = { name: "Rake" };
const listed = {
  ok: false,
  code: "already_listed",
  message: "That tool is already on your list.",
} as const;

type AddTool = Extract<
  NonNullable<Parameters<typeof registerActions<typeof settings>>[1]["addTool"]>,
  { kind: "write" }
>;
type Tools = Parameters<AddTool["run"]>[2];
type Database = Parameters<Parameters<typeof withTestDatabase>[0]>[0]["db"];
interface Sent {
  input?: object;
  id?: string | null;
  at?: string | null;
  as?: "poster" | "worker";
  name?: "addTool" | "removeTool";
}

function repeatTest(name: string, run: (world: World, t: TestContext) => Promise<void>) {
  return test(name, { timeout: 60_000 }, (t) =>
    withTestDatabase(({ db, poster, worker }) => run(makeWorld(db, { poster, worker }), t)),
  );
}

type World = ReturnType<typeof makeWorld>;

/** Each handler run leaves one notification, so the count shows how often its changes were kept. */
function makeWorld(db: Database, people: { poster: { id: string }; worker: { id: string } }) {
  let runs = 0;
  let handler: Pick<AddTool, "before" | "run"> = {
    run: (input) => Promise.resolve({ ok: true, data: input }),
  };
  const mark = (person: SignedInPerson, { tx }: Pick<Tools, "tx">) =>
    tx.notification.create({
      data: {
        accountId: person.accountId,
        eventKey: randomUUID(),
        kind: "test",
        newestLine: "It ran",
      },
    });
  const write: AddTool = {
    who: "signed_in",
    kind: "write",
    before: (input, person) => handler.before?.(input, person) ?? Promise.resolve(null),
    run: async (input, person, tools) => {
      runs += 1;
      await mark(person, tools);
      return handler.run(input, person, tools);
    },
  };
  const actions = registerActions(settings, {
    addTool: write,
    removeTool: {
      who: "signed_in",
      kind: "write",
      run: (input) => Promise.resolve({ ok: true, data: input }),
    },
  });
  const findPerson = (token: string) =>
    Promise.resolve({
      accountId: token === "worker" ? people.worker.id : people.poster.id,
      sessionId: randomUUID(),
    });

  return {
    db,
    runs: () => runs,
    kept: () => db.notification.count(),
    stored: () => db.actionRequest.findMany(),
    handle: (next: typeof handler) => {
      handler = next;
    },
    send: ({ input = rake, id = null, at = tapped, as = "poster", name = "addTool" }: Sent) =>
      sendTap({ actions, findPerson, db, clock: () => now }, { name, input, id, at, as }),
  };
}

await repeatTest("a repeat gets the first answer and changes nothing", async (world) => {
  const id = randomUUID();
  const reached: unknown[] = [];
  world.handle({
    run: (input, _person, { requestId, happenedAt, arrivedAt }) => {
      reached.push({ requestId, happenedAt, arrivedAt });
      return Promise.resolve({ ok: true, data: input });
    },
  });
  const first = await world.send({ id });
  assert.deepEqual(first, { ok: true, data: rake });
  world.handle({ run: () => Promise.reject(new Error("ran again")) });
  assert.deepEqual(await world.send({ id }), first);
  assert.equal(await world.kept(), 1);
  assert.deepEqual(reached, [{ requestId: id, happenedAt: new Date(tapped), arrivedAt: now }]);
});

await repeatTest("twenty copies at once do one thing and get one answer", async (world) => {
  const id = randomUUID();
  const answers = await Promise.all(Array.from({ length: 20 }, () => world.send({ id })));
  for (const answer of answers) assert.deepEqual(answer, { ok: true, data: rake });
  assert.equal(world.runs(), 1);
  assert.equal(await world.kept(), 1);
});

await repeatTest("two taps are two requests", async (world) => {
  await world.send({ id: randomUUID() });
  await world.send({ id: randomUUID() });
  assert.equal(await world.kept(), 2);
});

await repeatTest("a refusal undoes the changes, and a repeat gets it again", async (world) => {
  const id = randomUUID();
  world.handle({ run: () => Promise.resolve(listed) });
  assert.deepEqual(await world.send({ id }), listed);
  assert.equal(await world.kept(), 0);
  world.handle({ run: (input) => Promise.resolve({ ok: true, data: input }) });
  assert.deepEqual(await world.send({ id }), listed);
  assert.equal(world.runs(), 1);
  assert.deepEqual(await world.send({ id: randomUUID() }), { ok: true, data: rake });
});

await repeatTest("a refusal that saves its changes keeps them once", async (world) => {
  const id = randomUUID();
  world.handle({ run: () => Promise.resolve(refuseAndSave(listed)) });
  assert.deepEqual(await world.send({ id }), listed);
  assert.deepEqual(await world.send({ id }), listed);
  assert.equal(await world.kept(), 1);
  assert.deepEqual((await world.stored())[0]?.answer, listed);
});

await repeatTest("a handler can refuse after the database refused its change", async (world) => {
  const id = randomUUID();
  world.handle({
    run: async (_input, { accountId }, { tx }) => {
      const phone = "+13075550102"; // The fixture's other person has it.
      try {
        await tx.profile.update({ where: { accountId }, data: { phone } });
      } catch {
        return listed;
      }
      return assert.fail("The number was free");
    },
  });
  assert.deepEqual(await world.send({ id }), listed);
  assert.deepEqual(await world.send({ id }), listed);
  assert.equal(world.runs(), 1);
  assert.equal(await world.kept(), 0);
});

await repeatTest(
  "a crash or a passing failure stores nothing, so a repeat runs",
  async (world, t) => {
    t.mock.method(console, "error", () => undefined);
    const id = randomUUID();
    const strange = { ok: true, data: { name: 7 } } as unknown as Awaited<
      ReturnType<AddTool["run"]>
    >;
    const busy = { ok: false, code: "too_many_tries", message: "Wait a bit." } as const;
    const down = { ok: false, code: "server_error", message: "Try again." } as const;
    const failures: [AddTool["run"], string][] = [
      [() => Promise.reject(new Error("crashed")), "server_error"],
      [() => Promise.resolve(strange), "server_error"],
      [() => Promise.resolve(busy), "too_many_tries"],
      [() => Promise.resolve(down), "server_error"],
      [() => Promise.resolve(refuseAndSave(busy)), "server_error"],
    ];
    for (const [run, code] of failures) {
      world.handle({ run });
      assert.equal((await world.send({ id })).code, code);
      assert.equal(await world.kept(), 0);
      assert.deepEqual(await world.stored(), []);
    }
    world.handle({ run: (input) => Promise.resolve({ ok: true, data: input }) });
    assert.deepEqual(await world.send({ id }), { ok: true, data: rake });
    assert.equal(await world.kept(), 1);
  },
);

await repeatTest(
  "the step before can refuse, and is skipped once there is an answer",
  async (world) => {
    const refused = randomUUID();
    let checks = 0;
    const run: AddTool["run"] = (input) => Promise.resolve({ ok: true, data: input });
    const refuseIt = () => {
      checks += 1;
      return Promise.resolve(listed);
    };
    world.handle({ run, before: refuseIt });
    assert.deepEqual(await world.send({ id: refused }), listed);
    assert.equal(world.runs(), 0);
    world.handle({ run });
    assert.deepEqual(await world.send({ id: refused }), listed);

    const done = randomUUID();
    await world.send({ id: done });
    world.handle({ run, before: refuseIt });
    assert.deepEqual(await world.send({ id: done }), { ok: true, data: rake });
    assert.equal(checks, 1);
  },
);

await repeatTest(
  "a step before that refuses too late gives the answer already saved",
  async (world) => {
    const id = randomUUID();
    const run: AddTool["run"] = (input) => Promise.resolve({ ok: true, data: input });
    world.handle({
      run,
      before: async () => {
        world.handle({ run });
        await world.send({ id }); // Another copy finishes while this one is still checking.
        return listed;
      },
    });
    assert.deepEqual(await world.send({ id }), { ok: true, data: rake });
    assert.equal(await world.kept(), 1);
  },
);

await repeatTest("a passing failure from the step before is not stored", async (world) => {
  const id = randomUUID();
  const run: AddTool["run"] = (input) => Promise.resolve({ ok: true, data: input });
  const busy = { ok: false, code: "too_many_tries", message: "Wait a bit." } as const;
  world.handle({ run, before: () => Promise.resolve(busy) });
  assert.deepEqual(await world.send({ id }), busy);
  world.handle({ run });
  assert.deepEqual(await world.send({ id }), { ok: true, data: rake });
});

await repeatTest("an id used for something else is refused", async (world) => {
  const id = randomUUID();
  await world.send({ id });
  assert.equal((await world.send({ id, input: { name: "Hoe" } })).code, "bad_input");
  assert.equal((await world.send({ id, name: "removeTool" })).code, "bad_input");
  assert.equal(await world.kept(), 1);
});

await repeatTest("fields in another order are still the same input", async (world) => {
  const id = randomUUID();
  await world.send({ id, input: { name: "Rake", more: { a: 1, b: [2, 3] } } });
  const again = await world.send({ id, input: { more: { b: [2, 3], a: 1 }, name: "Rake" } });
  assert.deepEqual(again, { ok: true, data: rake });
  const other = await world.send({ id, input: { name: "Rake", more: { a: 1, b: [3, 2] } } });
  assert.equal(other.code, "bad_input");
});

await repeatTest(
  "an id in capitals is the same id, and handlers get it in small ones",
  async (world) => {
    const id = randomUUID();
    const reached: string[] = [];
    world.handle({
      run: (input, _person, { requestId }) => {
        reached.push(requestId);
        return Promise.resolve({ ok: true, data: input });
      },
    });
    await world.send({ id: id.toUpperCase() });
    await world.send({ id });
    assert.deepEqual(reached, [id]);
  },
);

await repeatTest("one person's id tells another person nothing", async (world) => {
  const id = randomUUID();
  await world.send({ id });
  const hoe = { name: "Hoe" };
  assert.deepEqual(await world.send({ id, input: hoe, as: "worker" }), { ok: true, data: hoe });
  assert.equal(await world.kept(), 2);
});

await repeatTest("a write without a proper id or time is refused before it runs", async (world) => {
  const id = randomUUID();
  const yearZero = "0000-01-04T19:00:00Z";
  for (const sent of [
    {},
    { id: "7" },
    { id, at: null },
    { id, at: "yesterday" },
    { id, at: yearZero },
  ]) {
    assert.equal((await world.send(sent)).code, "bad_input", JSON.stringify(sent));
  }
  assert.equal(world.runs(), 0);
  assert.deepEqual(await world.stored(), []);
});
