// Checks that a silent email service can't hold anything up.
import assert from "node:assert/strict";
import { test } from "node:test";

import { ServiceRefusal } from "../slots.ts";
import { limitTime } from "./time-limit.ts";

const email = { to: "pat@example.com", subject: "Hello", text: "Hello, Pat" };

await test("a service that never answers is given up on, as unclear", async () => {
  const silent = limitTime({ send: () => new Promise(() => undefined) }, 10);
  await assert.rejects(silent.send("a", email), (error) => !(error instanceof ServiceRefusal));
});

await test("an answer in time comes through as it is", async () => {
  const sent: unknown[] = [];
  const quick = limitTime({ send: (...call) => Promise.resolve(void sent.push(call)) });
  await quick.send("a", email);
  assert.deepEqual(sent, [["a", email]]);

  const refusal = new ServiceRefusal("invalid", "no");
  const refusing = limitTime({ send: () => Promise.reject(refusal) });
  await assert.rejects(refusing.send("a", email), refusal);
});
