// Someone adds an email, opens the link, changes it and removes it, on the real server.
import assert from "node:assert/strict";

import { connectDatabase } from "../../../server/prisma/client.ts";
import { closeAccount } from "../../../server/src/accounts/id/close-account.ts";
import { emailsIn, newestLink } from "../emails.ts";
import { serverJourney } from "../server-journey.ts";
import { newestCode } from "../texts.ts";
import { jobsKey } from "../world.ts";
import {
  assertFailed,
  assertNothingLeaked,
  assertWorked,
  robin,
  tokenIn,
  untilWaiting,
} from "./people.ts";

const first = "robin@example.com";
const second = "robin.new@example.com";
const day = 24 * 60 * 60_000;

type Tools = Parameters<Parameters<typeof serverJourney>[1]>[0];

async function signUp({ send, textsFile }: Tools) {
  assertWorked(await send("requestSignUpCode", robin));
  return tokenIn(await send("signUp", { ...robin, code: newestCode(textsFile, robin.phone) }));
}

/** Asks for a link, and gives back what the page sends when the person taps its button. */
async function askForLink({ send, emailsFile }: Tools, token: string, email: string) {
  assertWorked(await send("setEmail", { email }, { token }));
  return newestLink(emailsFile, email);
}

const linkToken = (link: URL) => link.hash.slice(1);

async function runJobs(serverUrl: string) {
  const headers = { authorization: `Bearer ${jobsKey}` };
  const ran = await fetch(`${serverUrl}/jobs/run`, { method: "POST", headers });
  assert.ok(ran.ok, `The jobs answered ${String(ran.status)}`);
}

await serverJourney("an email is confirmed by its link, changed and removed", async (tools) => {
  const { send, serverUrl, emailsFile, serverLog } = tools;
  const token = await signUp(tools);
  const load = async () => {
    const answer = await send("loadMyNumberAndEmail", {}, { token });
    assertWorked(answer);
    return answer.data as { email: string | null; unconfirmedEmail: object | null };
  };
  const link = await askForLink(tools, token, first);

  const page = await fetch(new URL(link.pathname, serverUrl));
  assert.equal(page.status, 200);
  assert.match(await page.text(), /Confirm my email/);
  assert.equal((await load()).email, null, "Opening the page confirms nothing");

  // The page is on the web, so it sends no app version and no sign-in.
  const tap = await fetch(new URL("/actions/confirmEmail", serverUrl), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ linkToken: linkToken(link) }),
  });
  assert.deepEqual(await tap.json(), { ok: true, data: {} });
  assert.deepEqual((await load()).email, first);

  const next = await askForLink(tools, token, second);
  assertWorked(await send("confirmEmail", { linkToken: linkToken(next) }));
  assertFailed(await send("confirmEmail", { linkToken: linkToken(link) }), "link_expired");
  assertWorked(await send("removeEmail", {}, { token }));
  assert.equal((await load()).email, null);

  await runJobs(serverUrl);
  await runJobs(serverUrl);
  const told = emailsIn(emailsFile).filter(({ text }) => !text.includes("#"));
  assert.deepEqual(told.map(({ to }) => to).sort(), [second, first]);

  await assertNothingLeaked(tools, [token, linkToken(link), linkToken(next)]);
  assert.doesNotMatch(serverLog(), /@example\.com/, "The server printed an email address.");
});

await serverJourney("a link works for 24 hours, and three emails go out", async (tools) => {
  const { send, serverUrl, databaseUrl, textsFile, emailsFile } = tools;
  const token = await signUp(tools);
  const db = connectDatabase(databaseUrl);
  /** As if the newest link had been sent this long ago. The server's own clock can't be moved. */
  const age = async (ms: number) => {
    const link = await db.emailLink.findFirstOrThrow({ orderBy: { createdAt: "desc" } });
    assert.equal(link.expiresAt.getTime() - link.createdAt.getTime(), day);
    const back = (time: Date) => new Date(time.getTime() - ms);
    const data = { createdAt: back(link.createdAt), expiresAt: back(link.expiresAt) };
    await db.emailLink.update({ where: { id: link.id }, data });
  };
  try {
    const late = await askForLink(tools, token, first);
    await age(day);
    assertFailed(await send("confirmEmail", { linkToken: linkToken(late) }), "link_expired");
    const inTime = await askForLink(tools, token, first);
    await age(day - 60_000);
    assertWorked(await send("confirmEmail", { linkToken: linkToken(inTime) }));
  } finally {
    await db.$disconnect();
  }

  const phone = "+13075550121";
  assertWorked(await send("requestNumberCode", { phone }, { token }));
  const code = newestCode(textsFile, phone);
  assertWorked(await send("changeNumber", { phone, code }, { token }));
  assertWorked(await send("removeEmail", {}, { token }));
  await runJobs(serverUrl);
  await runJobs(serverUrl);
  const got = emailsIn(emailsFile).map(({ to, subject }) => `${to}: ${subject}`);
  assert.deepEqual(got.sort(), [
    `${first}: Confirm your email for Questing`,
    `${first}: Confirm your email for Questing`,
    `${first}: Your Questing email was changed`,
    `${first}: Your Questing phone number was changed`,
  ]);
});

await serverJourney("an account deleted while its link is opened keeps no email", async (tools) => {
  const { send, databaseUrl } = tools;
  const link = await askForLink(tools, await signUp(tools), first);
  const db = connectDatabase(databaseUrl, 4);
  try {
    const { accountId } = await db.profile.findUniqueOrThrow({ where: { phone: robin.phone } });
    // Stops the delete just before it finishes, so the tap has to wait for it.
    const { deleting, tapping } = await db.$transaction(async (tx) => {
      await tx.$executeRaw`LOCK TABLE "WaitlistEntry" IN SHARE MODE`;
      const deleting = closeAccount(db, accountId, new Date());
      await untilWaiting(db, "relation");
      const tapping = send("confirmEmail", { linkToken: linkToken(link) });
      await untilWaiting(db, "advisory");
      return { deleting, tapping };
    });
    await deleting;
    assertFailed(await tapping, "link_expired");
    assert.equal(await db.emailLink.count(), 0);
  } finally {
    await db.$disconnect();
  }
});
