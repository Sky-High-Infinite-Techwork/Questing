// The signal drops, or an answer is lost on its way back, while a person signs up and logs in.
import assert from "node:assert/strict";

import { createRelay } from "../relay.ts";
import { createSend, serverJourney } from "../server-journey.ts";
import { newestCode, textsIn } from "../texts.ts";
import { freePort } from "../wait.ts";
import { assertNothingLeaked, assertWorked, robin, tokenIn, withDatabase } from "./people.ts";

await serverJourney("Robin gets in with a bad signal, and has one account", async (world) => {
  const { serverUrl, databaseUrl, textsFile } = world;
  const port = await freePort();
  const relay = createRelay(serverUrl, port);
  const send = createSend(`http://127.0.0.1:${String(port)}`);
  const robins = () =>
    withDatabase(databaseUrl, (db) => db.profile.count({ where: { phone: robin.phone } }));

  try {
    // With no signal nothing happens, so nothing is half done.
    await assert.rejects(send("requestSignUpCode", robin));
    assert.deepEqual(textsIn(textsFile), []);

    await relay.open();
    relay.loseNextReply();
    await assert.rejects(send("requestSignUpCode", robin));
    assert.equal(textsIn(textsFile).length, 1, "the text went out, only the answer was lost");
    const signUp = { ...robin, code: newestCode(textsFile, robin.phone) };

    await relay.close();
    await assert.rejects(send("signUp", signUp));
    assert.equal(await robins(), 0);

    await relay.open();
    relay.loseNextReply();
    await assert.rejects(send("signUp", signUp));
    assert.equal(await robins(), 1, "the account was made, only the answer was lost");
    const token = tokenIn(await send("signUp", signUp));
    assert.equal(await robins(), 1, "trying again makes no second account");
    assertWorked(await send("loadMyAccount", {}, { token }));

    const { phone } = robin;
    assertWorked(await send("requestLogInCode", { phone }));
    const logIn = { phone, code: newestCode(textsFile, phone) };
    relay.loseNextReply();
    await assert.rejects(send("logIn", logIn));
    const newToken = tokenIn(await send("logIn", logIn));
    await assertNothingLeaked(world, [token, newToken]);
  } finally {
    await relay.close();
  }
});
