// The contracts for finding quests on the map and in the list, and saving them for later.
import { z } from "zod";

import { defineAction } from "../action.ts";
import { hiringMode, payUnit, questKind, questStatus } from "../choices.ts";
import { cents, id, moment, position, words } from "../fields.ts";

const miles = z.number().positive().max(500);
const hours = z.number().min(0);
/** Null leaves a filter off. */
const anyFilters = z.object({
  jobTypes: z.array(words(60)).max(50).nullable(),
  withinMiles: miles.nullable(),
  hiringMode: hiringMode.nullable(),
});

export const mapFilters = anyFilters.extend({
  pay: z.enum([...payUnit.options, "help"]).nullable(),
});

export const listSort = z.enum([
  "recommended",
  "closest",
  "best_paying",
  "best_per_hour",
  "soonest",
  "newest",
]);

export const listFilters = anyFilters.extend({
  matchesMySkills: z.boolean(),
  matchesMyTools: z.boolean(),
  startsFrom: moment.nullable(),
  startsBefore: moment.nullable(),
  minimumPayCents: cents.nullable(),
  minimumHours: hours.nullable(),
  maximumHours: hours.nullable(),
  verifiedPostersOnly: z.boolean(),
  topRatedOnly: z.boolean(),
  favoritesOnly: z.boolean(),
});

const query = z.string().trim().max(100);
const cursor = z.string().min(1).max(200);

/** What a pin or a list tile shows. The street address stays out until the quest is opened. */
export const questCard = position.extend({
  questId: id,
  kind: questKind,
  status: questStatus,
  title: z.string(),
  jobType: z.string(),
  /** Null on a help request. */
  pay: z.object({ cents, unit: payUnit }).nullable(),
  startsAt: moment,
  endsAt: moment,
  town: z.string(),
  distanceMiles: z.number().min(0),
  hiringMode,
  posterId: id,
  posterFirstName: z.string(),
  saved: z.boolean(),
});
export type QuestCard = z.output<typeof questCard>;

export const searchQuests = defineAction({
  input: z.discriminatedUnion("mode", [
    z
      .object({
        mode: z.literal("map"),
        query,
        filters: mapFilters,
        /** The edges of the map on screen. */
        southWest: position,
        northEast: position,
      })
      .refine(
        ({ southWest, northEast }) =>
          southWest.latitude < northEast.latitude && southWest.longitude < northEast.longitude,
        { path: ["northEast"], error: "This corner must be north and east of the other." },
      ),
    z.object({
      mode: z.literal("list"),
      query,
      filters: listFilters,
      sort: listSort,
      near: position,
      /** From the page before. Null for the first page. */
      cursor: cursor.nullable(),
    }),
  ]),
  /** The map gets one answer. The list gets a page at a time, until nextCursor is null. */
  output: z.object({ quests: z.array(questCard), nextCursor: cursor.nullable() }),
  failures: [],
});

const oneQuest = z.object({ questId: id });

/** Saving a saved quest changes nothing, so a double tap is safe. */
export const saveQuest = defineAction({ input: oneQuest, output: oneQuest, failures: [] });

export const unsaveQuest = defineAction({ input: oneQuest, output: oneQuest, failures: [] });
