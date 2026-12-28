// Reads the setting, then asks for the switches through the one entry point, the way the phone does.
import assert from "node:assert/strict";
import { test } from "node:test";

import { connectDatabase } from "../../prisma/client.ts";
import { answerAction } from "../actions/answer.ts";
import { flagActions } from "./load-flags.ts";
import { readFlags } from "./read-flags.ts";

const rowan = { accountId: "5f0c2f3e-7f0b-4a55-9d55-0f6b0c1d2e3f", sessionId: "made-up" };

async function ask(setting: string | undefined, token: string): Promise<unknown> {
  const request = new Request("https://questing.test/actions/loadFlags", {
    method: "POST",
    body: "{}",
    headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
  });
  const response = await answerAction(request, "loadFlags", {
    actions: flagActions(readFlags(setting)),
    findPerson: (given) => Promise.resolve(given === "rowan-token" ? rowan : null),
    db: connectDatabase(""),
    clock: () => new Date("2027-01-04T19:00:00Z"),
  });
  return response.json();
}

await test("everything is off when the setting is missing or empty", () => {
  for (const setting of [undefined, "", " ", ","]) {
    assert.deepEqual(readFlags(setting), { video: false });
  }
});

await test("a listed name is on, with spaces, commas and repeats forgiven", () => {
  for (const setting of ["video", " video ,", "video,video"]) {
    assert.deepEqual(readFlags(setting), { video: true });
  }
});

await test("an unknown name stops the server, and is never repeated", () => {
  for (const setting of ["vidoe", "Video", "video, made-up", "video tips", "toString"]) {
    assert.throws(
      () => readFlags(setting),
      ({ message }: Error) =>
        message === "QUESTING_FLAGS has a name this server doesn't know. It knows: video.",
      setting,
    );
  }
});

await test("a signed-in phone is told which are on", async () => {
  assert.deepEqual(await ask("video", "rowan-token"), {
    ok: true,
    data: { flags: { video: true } },
  });
  assert.deepEqual(await ask(undefined, "rowan-token"), {
    ok: true,
    data: { flags: { video: false } },
  });
});

await test("no one else is told", async () => {
  assert.equal(((await ask("video", "stolen")) as { code: string }).code, "not_signed_in");
});
