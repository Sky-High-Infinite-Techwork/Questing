// Takes back a request that ran, one that was refused, one that never came and one still going.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";

import * as settings from "@questing/shared/actions/settings";

import { withTestDatabase } from "../../../../tests/database.ts";
import { registerActions } from "../handlers.ts";
import { sendTap } from "./send-tap.ts";
import { repeatActions } from "./take-back.ts";

const rake = { name: "Rake" };
const listed = { ok: false, code: "already_listed", message: "It is on your list." } as const;
const outcome = (is: string) => ({ ok: true, data: { outcome: is } });

type World = ReturnType<typeof makeWorld>;

function takeBackTest(name: string, run: (world: World) => Promise<void>) {
  return test(name, { timeout: 60_000 }, () =>
    withTestDatabase((fixture) => run(makeWorld(fixture))),
  );
}

function makeWorld({ db, poster, worker }: Parameters<Parameters<typeof withTestDatabase>[0]>[0]) {
  let runs = 0;
  let service: "yes" | "unclear" = "unclear";
  const setup = {
    db,
    clock: () => new Date("2027-01-04T19:00:00Z"),
    findPerson: (token: string) =>
      Promise.resolve({
        accountId: token === "worker" ? worker.id : poster.id,
        sessionId: randomUUID(),
      }),
    actions: {
      ...repeatActions(db),
      ...registerActions(settings, {
        addTool: {
          who: "signed_in",
          kind: "write",
          run: (input) => {
            runs += 1;
            return Promise.resolve(input.name === "Rake" ? { ok: true, data: input } : listed);
          },
        },
        removeTool: {
          who: "signed_in",
          kind: "write_outside",
          call: () => Promise.resolve({ said: service, reference: "hold-1" }),
          save: (input) => Promise.resolve({ ok: true, data: input }),
          undo: () => Promise.resolve("undone"),
        },
      }),
    },
  };
  const at = "2027-01-04T18:30:00Z";
  return {
    db,
    runs: () => runs,
    serviceSays: (next: typeof service) => {
      service = next;
    },
    send: (id: string, input = rake, name = "addTool") =>
      sendTap(setup, { name, input, id, at, as: "poster" }),
    takeBack: (requestId: string, as = "poster") =>
      sendTap(setup, { name: "takeBack", input: { requestId }, id: randomUUID(), at, as }),
  };
}

await takeBackTest("a request that never came is taken back, and never runs", async (world) => {
  const id = randomUUID();
  assert.deepEqual(await world.takeBack(id), outcome("taken_back"));
  assert.deepEqual(await world.takeBack(id.toUpperCase()), outcome("taken_back"));
  for (const name of ["addTool", "removeTool"]) {
    assert.deepEqual(await world.send(id, rake, name), {
      ok: false,
      code: "taken_back",
      message: "You took this back, so it didn't go through.",
    });
  }
  assert.equal(world.runs(), 0);
});

await takeBackTest("a request that already ran keeps its answer", async (world) => {
  const done = randomUUID();
  const refused = randomUUID();
  await world.send(done);
  await world.send(refused, { name: "Hoe" });
  assert.deepEqual(await world.takeBack(done), outcome("already_done"));
  assert.deepEqual(await world.takeBack(refused), outcome("already_refused"));
  assert.deepEqual(await world.send(done), { ok: true, data: rake });
  assert.deepEqual(await world.send(refused, { name: "Hoe" }), listed);
});

await takeBackTest(
  "a request an outside service may have done is never called taken back",
  async (world) => {
    const id = randomUUID();
    assert.equal((await world.send(id, rake, "removeTool")).code, "still_running");
    assert.equal((await world.takeBack(id)).code, "still_running");
    world.serviceSays("yes");
    assert.deepEqual(await world.send(id, rake, "removeTool"), { ok: true, data: rake });
    assert.deepEqual(await world.takeBack(id), outcome("already_done"));
  },
);

await takeBackTest("a request and its take back at once agree on what happened", async (world) => {
  for (let round = 0; round < 5; round += 1) {
    const id = randomUUID();
    const before = world.runs();
    const [sent, taken] = await Promise.all([world.send(id), world.takeBack(id)]);
    assert.deepEqual(taken, outcome(sent.ok ? "already_done" : "taken_back"));
    assert.equal(world.runs() - before, sent.ok ? 1 : 0);
  }
});

await takeBackTest("one person can't take back or learn of another's request", async (world) => {
  const id = randomUUID();
  await world.send(id);
  assert.deepEqual(await world.takeBack(id, "worker"), outcome("taken_back"));
  assert.deepEqual(await world.send(id), { ok: true, data: rake });
  assert.deepEqual(await world.takeBack(id), outcome("already_done"));
});
