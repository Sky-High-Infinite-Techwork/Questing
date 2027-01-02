// Two posts nobody was booked for end by themselves: one after 30 days, and one for a day 6 weeks away after
// its time. Pat's phone says which, in larger text too, and "Post it again" puts a new one up for tomorrow.
import assert from "node:assert/strict";

import { withDatabase } from "../accounts/people.ts";
import type { PhoneJourney, PhoneTools } from "../phone-journey.ts";
import { quests } from "../seed/world.ts";
import { jobsKey } from "../world.ts";
import { openAsPat, questsCalled } from "./posts.ts";

/** The two quests every journey starts with. */
const soon = "Mow the lawn";
const farAhead = "Help rake leaves";

export const journey: PhoneJourney = async (phone) => {
  const { pictures, relay, taps, world } = phone;
  await moveTo(phone, quests.paid, 1);
  await moveTo(phone, quests.help, 42);

  await openAsPat(phone);
  await taps("posting/both-up.yaml", { FIRST: soon, SECOND: farAhead });

  await goAhead(phone, 31);
  phone.closeApp();
  phone.openApp();
  await taps("posting/ended.yaml", {
    TITLE: soon,
    LINE: "Expired. Nobody was booked in 30 days.",
    WHY: "It was up for 30 days and nobody was booked",
  });
  await pictures("ended-after-30-days");
  // Its job is still to come, so it stays up after its 30 days.
  assert.equal(await statusOf(phone, farAhead), "open");

  await goAhead(phone, 43);
  phone.closeApp();
  phone.setLargeText(true);
  phone.openApp();
  await taps("posting/ended.yaml", {
    TITLE: farAhead,
    LINE: "Expired. The day passed and nobody was booked.",
    WHY: "The day passed and nobody was booked",
  });
  await pictures("ended-after-its-day-larger-text");

  // The phone's own clock never moved, so its tomorrow is only ahead for the first server.
  relay.passTo(world.serverUrl);
  await taps("posting/post-again.yaml", { TITLE: farAhead });
  await pictures("post-again-larger-text");
  await taps("posting/send.yaml", { BUTTON: "Post help request", THEN: "Your quest is live" });
  await taps("posting/live-now.yaml");

  const both = await questsCalled(phone, farAhead);
  assert.deepEqual(both.map(({ status }) => status).toSorted(), ["canceled", "open"]);
  const again = both.find(({ status }) => status === "open");
  assert.ok(again && again.id !== quests.help);
  const hoursAhead = (again.startsAt.getTime() - Date.now()) / (60 * 60_000);
  assert.ok(hoursAhead > 0 && hoursAhead < 48, `It starts in ${String(hoursAhead)} hours`);
  assert.equal(await statusOf(phone, soon), "canceled");
};

/** Puts a quest's two hours this many days from now. */
function moveTo({ world }: PhoneTools, id: string, days: number) {
  const startsAt = new Date();
  startsAt.setUTCDate(startsAt.getUTCDate() + days);
  startsAt.setUTCHours(17, 0, 0, 0);
  const endsAt = new Date(startsAt.getTime() + 2 * 60 * 60_000);
  return withDatabase(world.databaseUrl, (db) =>
    db.quest.update({ where: { id }, data: { startsAt, endsAt } }),
  );
}

/** That many days go by on the server, and it does the work it does on a timer. */
async function goAhead({ relay, world }: PhoneTools, days: number): Promise<void> {
  const url = await world.serverLater(days);
  const headers = { authorization: `Bearer ${jobsKey}` };
  const answer = await fetch(`${url}/jobs/run`, { method: "POST", headers });
  assert.equal(answer.status, 204);
  relay.passTo(url);
}

async function statusOf(phone: PhoneTools, title: string) {
  const [quest, ...more] = await questsCalled(phone, title);
  assert.ok(quest && more.length === 0, `"${title}" should be there once`);
  return quest.status;
}
