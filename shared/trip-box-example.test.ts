// Opens the locked example the way its comment says, and checks that nothing else opens it.
import assert from "node:assert/strict";
import { test } from "node:test";

import { sendTripPlace, startTripShare } from "./actions/safety.ts";
import { tripBoxExample } from "./trip-box-example.ts";

const { link, boxNumber, box, place } = tripBoxExample;
const [viewCode = "", key = ""] = link.replace("/trip/", "").split("#");

function bytes(written: string) {
  return Uint8Array.from(Buffer.from(written, "base64url"));
}

async function open(extra: string) {
  const unlocking = await crypto.subtle.importKey("raw", bytes(key), "AES-GCM", false, ["decrypt"]);
  const sent = bytes(box);
  const opened = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv: sent.slice(0, 12), additionalData: new TextEncoder().encode(extra) },
    unlocking,
    sent.slice(12),
  );
  return JSON.parse(new TextDecoder().decode(opened)) as unknown;
}

test("the example opens with its link and its number", async () => {
  assert.deepEqual(await open(`questing-trip-v1:${viewCode}:${String(boxNumber)}`), place);
});

test("the example does not open as another number or for another link", async () => {
  await assert.rejects(open(`questing-trip-v1:${viewCode}:${String(boxNumber + 1)}`));
  await assert.rejects(open(`questing-trip-v1:${key}:${String(boxNumber)}`));
});

test("the contracts take the example's code and box", () => {
  assert.equal(startTripShare.input.shape.viewCode.parse(viewCode), viewCode);
  assert.equal(sendTripPlace.input.shape.box.parse(box), box);
});
