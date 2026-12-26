// Checks the rules in the chat contracts.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";

import { sendMessage, setPush } from "./chat.ts";

test("a message needs words and the id the phone made for it", () => {
  const message = { messageId: randomUUID(), chatId: randomUUID(), text: "On my way" };
  assert.equal(sendMessage.input.safeParse(message).success, true);
  assert.equal(sendMessage.input.safeParse({ ...message, text: "  " }).success, false);
  assert.equal(sendMessage.input.safeParse({ ...message, messageId: undefined }).success, false);
});

test("push turns off with no token", () => {
  assert.equal(setPush.input.safeParse({ pushToken: null }).success, true);
  assert.equal(setPush.input.safeParse({ pushToken: "" }).success, false);
});
