// A second server whose clock is days ahead, for what only time going by can show.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

import { paidJob } from "../../posting.ts";
import { assertFailed, assertWorked, tokenIn, withDatabase } from "../accounts/people.ts";
import { people } from "../seed/world.ts";
import { createSend, serverJourney } from "../server-journey.ts";
import { newestCode } from "../texts.ts";

const hour = 60 * 60_000;

await serverJourney(
  "a job for tomorrow is too late on a server three days ahead",
  async (tools) => {
    const { databaseUrl, send, serverLater, textsFile } = tools;
    const { id, phone } = people.pat;
    await withDatabase(databaseUrl, (db) =>
      db.profile.update({ where: { accountId: id }, data: { idVerifiedAt: new Date() } }),
    );
    assertWorked(await send("requestLogInCode", { phone }));
    const token = tokenIn(await send("logIn", { phone, code: newestCode(textsFile, phone) }));

    // The middle of tomorrow in Wyoming. This time tomorrow is refused when the test runs at night, because
    // a job can only be between 5 AM and 11 PM.
    const startsAt = new Date();
    startsAt.setUTCDate(startsAt.getUTCDate() + 1);
    startsAt.setUTCHours(18, 0, 0, 0);
    const quest = {
      ...paidJob,
      startsAt: startsAt.toISOString(),
      endsAt: new Date(startsAt.getTime() + hour).toISOString(),
    };
    const post = (to: typeof send) =>
      to(
        "postQuest",
        { postKey: randomUUID(), quest },
        { token, tap: { requestId: randomUUID(), happenedAt: new Date().toISOString() } },
      );
    const count = () =>
      withDatabase(databaseUrl, (db) => db.quest.count({ where: { title: quest.title } }));

    // Pat is still signed in there, because it is the same database.
    assertFailed(await post(createSend(await serverLater(3))), "starts_in_past");
    assert.equal(await count(), 0);
    assertWorked(await post(send));
    assert.equal(await count(), 1);
  },
);
