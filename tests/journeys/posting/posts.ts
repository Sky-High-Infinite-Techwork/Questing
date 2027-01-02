// What the posting phone journeys share: a poster who can post, and what the server really holds.
import assert from "node:assert/strict";

import { withDatabase } from "../accounts/people.ts";
import type { PhoneTools } from "../phone-journey.ts";
import { logIn } from "../phone-log-in.ts";
import { people } from "../seed/world.ts";

/** The town hall's block in Afton, inside the service area. */
export const afton = { latitude: 42.725, longitude: -110.932 };

/** Opens the app as Pat, whose ID was checked. The phone is in Afton, so a new place needs no lookup. */
export async function openAsPat(phone: PhoneTools): Promise<void> {
  const { pat } = people;
  await withDatabase(phone.world.databaseUrl, (db) =>
    db.profile.update({ where: { accountId: pat.id }, data: { idVerifiedAt: new Date() } }),
  );
  phone.standAt(afton);
  phone.openApp();
  await logIn(phone, pat);
}

/** Every quest with this title, by anyone. */
export function questsCalled({ world }: PhoneTools, title: string) {
  return withDatabase(world.databaseUrl, (db) => db.quest.findMany({ where: { title } }));
}

export async function assertPostedOnce(
  phone: PhoneTools,
  title: string,
  posterId: string = people.pat.id,
) {
  const found = await questsCalled(phone, title);
  const [quest] = found;
  assert.equal(found.length, 1, `"${title}" should be up once`);
  assert.ok(quest);
  assert.equal(quest.posterId, posterId);
  return quest;
}
