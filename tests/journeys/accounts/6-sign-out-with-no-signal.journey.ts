// Someone signs out with no signal, and another person signs in on the same phone before it is back.
import assert from "node:assert/strict";

import { createRelay } from "../relay.ts";
import { createSend, serverJourney } from "../server-journey.ts";
import { newestCode } from "../texts.ts";
import { freePort } from "../wait.ts";
import { assertFailed, assertNothingLeaked, assertWorked, robin, tokenIn } from "./people.ts";

const wren = { firstName: "Wren", lastName: "Test", phone: "+13075550121" } as const;

await serverJourney("Robin signs out with no signal, and Wren stays signed in", async (world) => {
  const { serverUrl, textsFile } = world;
  const port = await freePort();
  const relay = createRelay(serverUrl, port);
  const send = createSend(`http://127.0.0.1:${String(port)}`);

  async function signUp(person: typeof robin | typeof wren) {
    assertWorked(await send("requestSignUpCode", person));
    const answer = await send("signUp", { ...person, code: newestCode(textsFile, person.phone) });
    const token = tokenIn(answer);
    const { endKey } = (answer as { data: { endKey: string } }).data;
    assert.ok(endKey.length > 20);
    return { token, endKey };
  }
  const load = (token: string) => send("loadMyAccount", {}, { token });

  try {
    await relay.open();
    const first = await signUp(robin);
    const { endKey } = first;

    await relay.close();
    await assert.rejects(send("signOut", {}, { token: first.token }));

    // The signal is back, and Wren signs in before the phone sends Robin's key.
    await relay.open();
    const second = await signUp(wren);
    assertWorked(await load(first.token));

    // The key works, but its answer is lost, so the phone sends it again.
    relay.loseNextReply();
    await assert.rejects(send("signOut", { endKey }));
    assertFailed(await load(first.token), "not_signed_in");
    const again = await send("signOut", { endKey });
    assertWorked(again);
    assert.deepEqual(again.data, {}, "the answer says nothing about the key");
    assertWorked(await load(second.token));

    assertFailed(await load(second.endKey), "not_signed_in");
    assertWorked(await send("signOut", {}, { token: second.token }));
    assertFailed(await load(second.token), "not_signed_in");
    await assertNothingLeaked(world, [first.token, endKey, second.token, second.endKey]);
  } finally {
    await relay.close();
  }
});
