// Someone changes their phone number, alone and while something else happens to it. The in-test
// database has one connection, so only a real one proves that these wait for each other.
import assert from "node:assert/strict";

import { connectDatabase } from "../../../server/prisma/client.ts";
import { closeAccount } from "../../../server/src/accounts/id/close-account.ts";
import type { Database } from "../seed/world.ts";
import { serverJourney } from "../server-journey.ts";
import { newestCode, textsIn } from "../texts.ts";
import { jobsKey } from "../world.ts";
import {
  assertFailed,
  assertNothingLeaked,
  assertWorked,
  robin,
  tokenIn,
  untilWaiting,
  waitlist,
} from "./people.ts";

const oldPhone = robin.phone;
const phone = "+13075550121";
const wren = { firstName: "Wren", lastName: "Test", phone: "+13075550122" } as const;
const elsewhere = { town: "somewhere else" };

type Tools = Parameters<Parameters<typeof serverJourney>[1]>[0];

async function signUp({ send, textsFile }: Tools, who: typeof robin | typeof wren) {
  assertWorked(await send("requestSignUpCode", who));
  return tokenIn(await send("signUp", { ...who, code: newestCode(textsFile, who.phone) }));
}

/** Asks for a code to the new phone, and gives back the tap that sends it. */
async function readyToChange({ send, textsFile }: Tools, token: string) {
  assertWorked(await send("requestNumberCode", { phone }, { token }));
  const code = newestCode(textsFile, phone);
  return () => send("changeNumber", { phone, code }, { token });
}

await serverJourney("the number changes, and the old one gets a text", async (tools) => {
  const { send, serverUrl, textsFile } = tools;
  const token = await signUp(tools, robin);
  const change = await readyToChange(tools, token);
  assertWorked(await change());
  assertWorked(await change());

  const headers = { authorization: `Bearer ${jobsKey}` };
  const ran = await fetch(`${serverUrl}/jobs/run`, { method: "POST", headers });
  assert.ok(ran.ok, `The jobs answered ${String(ran.status)}`);
  const notices = textsIn(textsFile).filter((text) => "words" in text);
  assert.deepEqual(
    notices.map((notice) => notice.phone),
    [oldPhone],
  );

  assertFailed(await send("requestLogInCode", { phone: oldPhone }), "unknown_number");
  assertWorked(await send("requestLogInCode", { phone }));
  const again = await send("logIn", { phone, code: newestCode(textsFile, phone) });
  await assertNothingLeaked(tools, [token, tokenIn(again)]);
});

await serverJourney("two people who want one number at once: one gets it", async (tools) => {
  const robins = await readyToChange(tools, await signUp(tools, robin));
  const wrens = await readyToChange(tools, await signUp(tools, wren));
  const answers = await Promise.all([robins(), wrens()]);
  const outcomes = answers.map((answer) => (answer.ok ? "it worked" : answer.code));
  assert.deepEqual(outcomes.sort(), ["it worked", "number_taken"]);
});

/** Stops Robin's change just before it saves, starts the other thing, and lets both finish. */
async function whileChanging(
  tools: Tools,
  other: (robin: { db: Database; accountId: string; token: string }) => Promise<unknown>,
) {
  const token = await signUp(tools, robin);
  const change = await readyToChange(tools, token);
  const db = connectDatabase(tools.databaseUrl, 4);
  try {
    const { accountId } = await db.profile.findUniqueOrThrow({ where: { phone: oldPhone } });
    const { changing, waiting } = await db.$transaction(async (tx) => {
      await tx.$executeRaw`LOCK TABLE "WaitlistEntry" IN SHARE MODE`;
      const changing = change();
      await untilWaiting(db, "relation");
      const waiting = other({ db, accountId, token });
      await untilWaiting(db, "advisory");
      return { changing, waiting };
    });
    assertWorked(await changing);
    await waiting;
    return await db.$transaction([
      db.profile.count({ where: { accountId } }),
      db.loginCode.count(),
      db.numberChange.count(),
    ]);
  } finally {
    await db.$disconnect();
  }
}

await serverJourney("joining the waitlist meanwhile saves the new number", async (tools) => {
  await whileChanging(tools, async ({ token }) => {
    assertWorked(await tools.send("joinWaitlist", elsewhere, { token }));
  });
  assert.deepEqual(await waitlist(tools.databaseUrl), [{ phone, ...elsewhere }]);
});

await serverJourney("an account deleted meanwhile leaves nothing of theirs", async (tools) => {
  const left = await whileChanging(tools, ({ db, accountId }) =>
    closeAccount(db, accountId, new Date()),
  );
  // Only the code for the old number's sign up was not theirs to delete: it goes after a day.
  assert.deepEqual(left, [0, 1, 0]);
});
