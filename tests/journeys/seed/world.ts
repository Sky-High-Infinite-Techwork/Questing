// The made-up people and jobs every journey and the test site start from.
// A section adds its own rows in tests/journeys/<section>/seed.ts, and this finds them.
import { globSync } from "node:fs";

import type { JobType } from "@questing/shared/job-types";

import type { connectDatabase } from "../../../server/prisma/client.ts";

export type Database = ReturnType<typeof connectDatabase>;

const journeys = new URL("../", import.meta.url);

/** Lee is the third person, who must never see Pat's or Sam's things. */
export const people = {
  pat: person(1, "Pat"),
  sam: person(2, "Sam"),
  lee: person(3, "Lee"),
  admin: person(4, "Alex"),
} as const;

export const quests = {
  paid: "00000000-0000-4000-8000-000000000101",
  help: "00000000-0000-4000-8000-000000000102",
} as const;

/** Adding it all twice changes nothing. A section's seed.ts must keep that true for its own rows. */
export async function seedWorld(db: Database): Promise<void> {
  await seedPeopleAndQuests(db);
  for (const file of globSync("*/seed.ts", { cwd: journeys }).sort()) {
    const section = (await import(new URL(file, journeys).href)) as {
      seed: (db: Database) => Promise<void>;
    };
    await section.seed(db);
  }
}

async function seedPeopleAndQuests(db: Database): Promise<void> {
  const everyone = Object.values(people);
  await db.account.createMany({
    data: everyone.map(({ id }) => ({ id, isAdmin: id === people.admin.id })),
    skipDuplicates: true,
  });
  // Someone who deleted their account on the test site stays deleted.
  const kept = await db.account.findMany({
    where: { id: { in: everyone.map(({ id }) => id) }, deletedAt: null },
    select: { id: true },
  });
  const keptIds = new Set(kept.map(({ id }) => id));
  await db.profile.createMany({
    data: everyone
      .filter(({ id }) => keptIds.has(id))
      .map(({ id, firstName, phone }) => ({
        accountId: id,
        firstName,
        lastName: "Test",
        phone,
        town: "Afton",
        postsQuests: id === people.pat.id,
        findsWork: id === people.sam.id,
      })),
    skipDuplicates: true,
  });
  const common = {
    posterId: people.pat.id,
    jobType: "Yard cleanup" satisfies JobType,
    // Far ahead, so both stay open.
    startsAt: new Date("2035-06-04T15:00:00Z"),
    endsAt: new Date("2035-06-04T17:00:00Z"),
    place: "1 Test Street",
    town: "Afton",
    state: "WY",
    latitude: 42.725,
    longitude: -110.932,
    hiringMode: "apply",
  } as const;
  await db.quest.createMany({
    data: [
      {
        ...common,
        id: quests.paid,
        postKey: quests.paid,
        kind: "paid",
        title: "Mow the lawn",
        payCents: 4000,
        payUnit: "job",
      },
      { ...common, id: quests.help, postKey: quests.help, kind: "help", title: "Help rake leaves" },
    ],
    skipDuplicates: true,
  });
}

/** 555-0100 to 555-0199 are never real phone numbers. */
function person(number: number, firstName: string) {
  return {
    id: `00000000-0000-4000-8000-00000000000${String(number)}`,
    firstName,
    phone: `+1307555010${String(number)}`,
  };
}
