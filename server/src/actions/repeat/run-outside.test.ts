// Stops a write that holds money at every step, and checks that it ends with one hold or none.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test, type TestContext } from "node:test";

import * as settings from "@questing/shared/actions/settings";

import { withTestDatabase } from "../../../../tests/database.ts";
import { refuseAndSave, registerActions } from "../handlers.ts";
import { sendTap } from "./send-tap.ts";

const rake = { name: "Rake" };
const added = { ok: true, data: rake };
const listed = { ok: false, code: "already_listed", message: "It is on your list." } as const;
const minute = 60_000;
const hour = 60 * minute;

type AddTool = Extract<
  NonNullable<Parameters<typeof registerActions<typeof settings>>[1]["addTool"]>,
  { kind: "write_outside" }
>;
type World = ReturnType<typeof makeWorld>;

function outsideTest(name: string, run: (world: World) => Promise<void>) {
  // A broken lease check makes a test wait forever, so the limit makes it fail by name.
  return test(name, { timeout: 60_000 }, (t) =>
    withTestDatabase((fixture) => run(makeWorld(fixture, t))),
  );
}

/** A card service that does one thing for each key, and forgets a key after a day, like Stripe. */
function makeCards(clock: () => Date) {
  const holds = new Map<string, { key: string; at: number; released: boolean }>();
  const calls: { key: string; askFirst: boolean }[] = [];
  const find = (key: string, since: number) =>
    [...holds].find(([, hold]) => hold.key === key && hold.at > since)?.[0];
  return {
    calls,
    live: () => [...holds.values()].filter(({ released }) => !released).length,
    made: () => holds.size,
    hold: (tools: { key: string; askFirst: boolean }) => {
      calls.push(tools);
      const now = clock().getTime();
      const known = find(tools.key, tools.askFirst ? -Infinity : now - 24 * hour);
      const reference = known ?? `hold-${String(holds.size + 1)}`;
      if (!known) holds.set(reference, { key: tools.key, at: now, released: false });
      return { said: "yes", reference } as const;
    },
    release: (reference: string) => {
      const hold = holds.get(reference);
      assert.ok(hold, reference);
      hold.released = true;
    },
  };
}

function makeWorld(
  { db, poster }: Parameters<Parameters<typeof withTestDatabase>[0]>[0],
  t: TestContext,
) {
  t.mock.method(console, "error", () => undefined);
  let now = new Date("2027-01-04T19:00:00Z").getTime();
  const clock = () => new Date(now);
  const cards = makeCards(clock);
  const usual = {
    before: () => Promise.resolve(null),
    call: (_input, _person, tools) => Promise.resolve(cards.hold(tools)),
    save: (input) => Promise.resolve({ ok: true, data: input }),
    undo: (reference) => {
      cards.release(reference);
      return Promise.resolve("undone");
    },
  } satisfies Partial<AddTool>;
  let steps: Required<Pick<AddTool, "before" | "call" | "save" | "undo">> = usual;
  const actions = registerActions(settings, {
    addTool: {
      who: "signed_in",
      kind: "write_outside",
      before: (input, person) => steps.before(input, person),
      call: (input, person, tools) => steps.call(input, person, tools),
      save: async (input, person, answer, tools) => {
        await tools.tx.notification.create({
          data: {
            accountId: person.accountId,
            eventKey: randomUUID(),
            kind: "test",
            newestLine: "It saved",
          },
        });
        return steps.save(input, person, answer, tools);
      },
      undo: (reference) => steps.undo(reference),
    },
  });
  const findPerson = () => Promise.resolve({ accountId: poster.id, sessionId: randomUUID() });
  return {
    cards,
    poster,
    /** Changes some steps. The others go back to working as usual. */
    handle: (next: Partial<typeof steps>) => {
      steps = { ...usual, ...next };
    },
    pass: (ms: number) => {
      now += ms;
    },
    /** How often the handler's own changes were kept. */
    kept: () => db.notification.count(),
    row: () => db.actionRequest.findFirstOrThrow(),
    rows: () => db.actionRequest.count(),
    send: (id: string, input: object = rake, at = "2027-01-04T18:30:00Z") =>
      sendTap({ actions, findPerson, db, clock }, { name: "addTool", input, id, at, as: "poster" }),
  };
}

const crash = () => Promise.reject(new Error("stopped here"));
const never = () => assert.fail("This step should not run");

await outsideTest("it holds once, saves once and answers every repeat the same", async (world) => {
  const id = randomUUID();
  assert.deepEqual(await world.send(id.toUpperCase()), added);
  assert.deepEqual(await world.send(id), added);
  // The service keeps this key, so its shape must never change.
  assert.deepEqual(world.cards.calls, [{ key: `${world.poster.id}/${id}`, askFirst: false }]);
  assert.equal(await world.kept(), 1);
  const { input, leaseId, leaseUntil } = await world.row();
  assert.deepEqual([input, leaseId, leaseUntil], [null, null, null]);
});

await outsideTest("twenty copies at once hold once", async (world) => {
  const id = randomUUID();
  const answers = await Promise.all(Array.from({ length: 20 }, () => world.send(id)));
  for (const answer of answers)
    assert.ok(answer.ok || answer.code === "still_running", JSON.stringify(answer));
  assert.deepEqual(await world.send(id), added);
  assert.equal(world.cards.calls.length, 1);
  assert.equal(await world.kept(), 1);
});

await outsideTest("a stop after the hold is finished by a repeat, with one hold", async (world) => {
  const id = randomUUID();
  world.handle({ save: crash });
  assert.equal((await world.send(id)).code, "server_error");
  assert.equal(await world.kept(), 0);
  assert.deepEqual((await world.row()).input, { sent: rake });
  world.handle({ before: never });
  assert.deepEqual(await world.send(id), added);
  assert.equal(world.cards.made(), 1);
  assert.equal(await world.kept(), 1);
});

await outsideTest(
  "a lost reply is never stored, and a repeat finds the same hold",
  async (world) => {
    const id = randomUUID();
    world.handle({
      call: (_input, _person, tools) => {
        world.cards.hold(tools);
        return Promise.resolve({ said: "unclear" });
      },
    });
    assert.equal((await world.send(id)).code, "still_running");
    assert.equal((await world.row()).answer, null);
    world.handle({});
    assert.deepEqual(await world.send(id), added);
    assert.equal(world.cards.made(), 1);
  },
);

await outsideTest("a repeat after 25 hours asks first, so it doesn't hold twice", async (world) => {
  const id = randomUUID();
  world.handle({ save: crash });
  await world.send(id);
  world.handle({});
  world.pass(25 * hour);
  assert.deepEqual(await world.send(id), added);
  assert.equal(world.cards.calls.at(-1)?.askFirst, true);
  assert.equal(world.cards.made(), 1);
});

await outsideTest("after three unclear answers it asks first", async (world) => {
  const id = randomUUID();
  world.handle({
    call: (_input, _person, tools) => {
      world.cards.hold(tools);
      return Promise.resolve({ said: "unclear" });
    },
  });
  for (let tries = 0; tries < 4; tries += 1) await world.send(id);
  const asked = world.cards.calls.map(({ askFirst }) => askFirst);
  assert.deepEqual(asked, [false, false, false, true]);
});

await outsideTest("a clear no is saved and stored, with nothing to undo", async (world) => {
  const id = randomUUID();
  world.handle({
    call: () => Promise.resolve({ said: "no", reason: "card_declined" }),
    save: (_input, _person, answer) => {
      assert.deepEqual(answer, { said: "no", reason: "card_declined" });
      return Promise.resolve(refuseAndSave(listed));
    },
    undo: never,
  });
  assert.deepEqual(await world.send(id), listed);
  world.handle({ call: never });
  assert.deepEqual(await world.send(id), listed);
  assert.equal(await world.kept(), 1);
});

await outsideTest("a change that is no longer allowed releases its hold", async (world) => {
  const id = randomUUID();
  world.handle({ save: () => Promise.resolve(listed) });
  assert.deepEqual(await world.send(id), listed);
  assert.equal(world.cards.live(), 0);
  assert.equal(await world.kept(), 0);
  assert.deepEqual((await world.row()).answer, listed);
});

await outsideTest(
  "once a hold is being released, a repeat only releases it, even if the job opened again",
  async (world) => {
    const id = randomUUID();
    const save = () => Promise.resolve(listed);
    world.handle({ save, undo: () => Promise.resolve("unclear") });
    assert.equal((await world.send(id)).code, "still_running");
    world.handle({ save, undo: crash });
    assert.equal((await world.send(id)).code, "server_error");
    assert.equal(world.cards.live(), 1);
    world.handle({ call: never, save: never });
    assert.deepEqual(await world.send(id), listed);
    assert.equal(world.cards.live(), 0);
    assert.equal(await world.kept(), 0);
  },
);

await outsideTest(
  "a repeat waits while a run is going, and takes over a dead one",
  async (world) => {
    const id = randomUUID();
    world.handle({
      call: async (_input, _person, tools) => {
        const answer = world.cards.hold(tools);
        world.pass(minute - 1);
        assert.equal((await world.send(id)).code, "still_running");
        world.handle({});
        world.pass(1);
        assert.deepEqual(await world.send(id), added); // The first run looks dead, so this one finishes.
        return answer;
      },
    });
    assert.equal((await world.send(id)).code, "still_running"); // It lost its turn, so it saves nothing.
    assert.deepEqual(await world.send(id), added);
    assert.equal(world.cards.made(), 1);
    assert.equal(await world.kept(), 1);
  },
);

await outsideTest("a passing failure while saving stores nothing", async (world) => {
  const id = randomUUID();
  const busy = { ok: false, code: "too_many_tries", message: "Wait a bit." } as const;
  world.handle({ save: () => Promise.resolve(busy), undo: never });
  assert.deepEqual(await world.send(id), busy);
  assert.equal(await world.kept(), 0);
  world.handle({});
  assert.deepEqual(await world.send(id), added);
  assert.equal(world.cards.made(), 1);
});

await outsideTest("the step before can refuse, and then no service is called", async (world) => {
  const id = randomUUID();
  const busy = { ok: false, code: "too_many_tries", message: "Wait a bit." } as const;
  world.handle({ before: () => Promise.resolve(busy), call: never });
  assert.deepEqual(await world.send(id), busy);
  assert.equal(await world.rows(), 0);
  world.handle({ before: () => Promise.resolve(listed), call: never });
  assert.deepEqual(await world.send(id), listed);
  world.handle({ call: never });
  assert.deepEqual(await world.send(id), listed);
});

await outsideTest("an unfinished request can't be finished with another input", async (world) => {
  const id = randomUUID();
  world.handle({ save: crash });
  await world.send(id);
  world.handle({ call: never });
  assert.equal((await world.send(id, { name: "Hoe" })).code, "bad_input");
});

await outsideTest("a repeat saves with the times of the first try", async (world) => {
  const id = randomUUID();
  world.handle({ save: crash });
  await world.send(id);
  const { happenedAt, createdAt } = await world.row();
  world.pass(hour);
  world.handle({
    save: (input, _person, _answer, tools) => {
      assert.deepEqual([tools.happenedAt, tools.arrivedAt], [happenedAt, createdAt]);
      return Promise.resolve({ ok: true, data: input });
    },
  });
  assert.deepEqual(await world.send(id, rake, "2027-01-04T19:45:00Z"), added);
});
