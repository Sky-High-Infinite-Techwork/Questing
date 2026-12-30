// A server with no texts service refuses, and keeps no code. The live site can't even start without
// one: test-site/1-deploys-safely proves that, and texts.test.ts that it never gets the stand-in.
import assert from "node:assert/strict";
import { existsSync } from "node:fs";

import { people } from "../seed/world.ts";
import { serverJourney } from "../server-journey.ts";
import { assertFailed, robin, withDatabase } from "./people.ts";

await serverJourney(
  "a server that can't text saves and shows no code",
  async ({ send, textsFile, databaseUrl, serverLog }) => {
    const { phone } = people.sam;
    assertFailed(await send("requestSignUpCode", robin), "text_not_sent");
    assertFailed(await send("requestLogInCode", { phone }), "text_not_sent");

    assert.equal(existsSync(textsFile), false);
    assert.equal(await withDatabase(databaseUrl, (db) => db.loginCode.count()), 0);
    // A run's log is public, so a failure here may not carry the server's log.
    assert.ok(!/(?<!\d)\d{6}(?!\d)/.test(serverLog()), "The server printed a code.");
    for (const each of [robin.phone, phone]) assert.ok(!serverLog().includes(each.slice(-10)));
  },
  { QUESTING_TEXTS_FILE: "" },
);
