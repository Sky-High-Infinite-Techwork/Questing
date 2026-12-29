// Robin signs up on the test site itself, set up the way its host does it, with a code read from the
// inbox page. A number that isn't made up gets no code.
import assert from "node:assert/strict";
import { appendFileSync } from "node:fs";

import { assertNothingLeaked, robin, withDatabase } from "../accounts/people.ts";
import type { PhoneJourney } from "../phone-journey.ts";
import { startPostgres } from "../postgres.ts";
import { commitUnderTest } from "../world.ts";
import { assertLacks, assertShows, codeOn, openInbox } from "./inbox-page.ts";
import { deploy, hostSettings, withSite } from "./setup.ts";

/** Just past the numbers kept for made-up people, 555-0100 to 555-0199. */
const notMadeUp = "3075550200";

export const journey: PhoneJourney = async ({ openApp, relay, taps, world }) => {
  const postgres = await startPostgres();
  const settings = hostSettings(postgres.url, { RENDER_GIT_COMMIT: commitUnderTest() });
  try {
    const deployed = deploy(settings);
    assert.ok(deployed.ok, deployed.log);

    await withSite(settings, async (url, siteLog) => {
      try {
        relay.passTo(url);
        openApp();
        await taps("test-site/ask-for-a-code.yaml", {
          FIRST_NAME: robin.firstName,
          LAST_NAME: robin.lastName,
          NOT_MADE_UP: notMadeUp,
          PHONE: robin.phone.slice(-10),
        });

        const inbox = await openInbox(url, settings.TEST_INBOX_PASSWORD ?? "");
        assertShows(inbox, /307-555-0120/);
        // This number isn't made up, so the inbox may not keep it.
        assertLacks(inbox, /307-555-0200/);
        const code = codeOn(inbox);
        // The run hides every code in this file from its public log and proof.
        appendFileSync(world.textsFile, `${JSON.stringify({ phone: robin.phone, code })}\n`);

        await taps("accounts/type-code.yaml", { CODE: code, THEN: "Where do you live\\?" });
        const robins = await withDatabase(postgres.url, (db) =>
          db.profile.findMany({
            where: { phone: robin.phone },
            select: {
              firstName: true,
              account: { select: { sessions: { select: { id: true } } } },
            },
          }),
        );
        assert.equal(robins.length, 1);
        assert.equal(robins[0]?.account.sessions.length, 1, "Robin isn't signed in.");
        await assertNothingLeaked({
          textsFile: world.textsFile,
          databaseUrl: postgres.url,
          serverLog: siteLog,
        });
      } catch (error) {
        // Every six digits, because the step that failed may come before the code was read.
        const said = siteLog().replace(/(?<!\d)\d{6}(?!\d)/g, "[code]");
        console.error(`What the test site printed:\n${said}`);
        throw error;
      }
    });
  } finally {
    postgres.stop();
  }
};
