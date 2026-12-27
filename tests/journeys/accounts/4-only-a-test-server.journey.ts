// A server that isn't the test site never uses the stand-in, even with its file setting left on.
import assert from "node:assert/strict";
import { existsSync } from "node:fs";

import { people } from "../seed/world.ts";
import { serverJourney } from "../server-journey.ts";
import { assertFailed, robin, withDatabase } from "./people.ts";

await serverJourney(
  "a normal server saves and shows no code",
  async ({ send, textsFile, databaseUrl, serverLog }) => {
    const { phone } = people.sam;
    assertFailed(await send("requestSignUpCode", robin), "text_not_sent");
    assertFailed(await send("requestLogInCode", { phone }), "text_not_sent");

    assert.equal(existsSync(textsFile), false);
    assert.equal(await withDatabase(databaseUrl, (db) => db.loginCode.count()), 0);
    assert.doesNotMatch(serverLog(), /(?<!\d)\d{6}(?!\d)/, "no code is printed");
    for (const each of [robin.phone, phone]) assert.ok(!serverLog().includes(each.slice(-10)));
  },
  "live",
);
