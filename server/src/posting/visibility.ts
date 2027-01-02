// Who may see a quest, and who may see its address. The only place these rules live, so a hidden
// quest can't show up on another screen.
import { Prisma, type Quest } from "../../prisma/generated/client.ts";

/** True when either person blocked the other. Both are account ids in SQL. */
export function areBlocked(one: Prisma.Sql, other: Prisma.Sql): Prisma.Sql {
  return Prisma.sql`EXISTS (
    SELECT 1 FROM "BlockedPerson" b
    WHERE (b."blockerId" = ${one} AND b."blockedId" = ${other})
       OR (b."blockerId" = ${other} AND b."blockedId" = ${one}))`;
}

/**
 * True for the quests a person may see, for a query that calls the Quest table "q":
 * `SELECT q."id" FROM "Quest" q WHERE ${maySee(personId, now)}`.
 */
export function maySee(personId: string, now: Date): Prisma.Sql {
  const me = Prisma.sql`${personId}::uuid`;
  const time = Prisma.sql`${now.toISOString()}::timestamptz`;
  const isBlocked = areBlocked(Prisma.sql`q."posterId"`, me);
  const hasOffered = Prisma.sql`EXISTS (
    SELECT 1 FROM "Offer" o
    WHERE o."questId" = q."id" AND o."workerId" = ${me} AND o."status" = 'waiting')`;
  // Gone once the account is deleted or closed. A paused person's posts stay up.
  const posterIsHere = Prisma.sql`EXISTS (
    SELECT 1 FROM "Account" a WHERE a."id" = q."posterId" AND a."deletedAt" IS NULL
      AND NOT EXISTS (
        SELECT 1 FROM "Standing" s
        WHERE s."accountId" = a."id" AND s."closedAt" IS NOT NULL AND s."endedAt" IS NULL))`;
  const isFavorite = Prisma.sql`EXISTS (
    SELECT 1 FROM "Favorite" f WHERE f."accountId" = q."posterId" AND f."personId" = ${me})`;
  const isRegular = Prisma.sql`EXISTS (
    SELECT 1 FROM "Regular" r
    WHERE r."repeatId" = q."repeatId" AND r."workerId" = ${me} AND r."endedAt" IS NULL)`;
  // When one favorite is picked, the others wait for the head start to end like everyone else.
  const isPublicForThem = Prisma.sql`CASE q."audience"
    WHEN 'everyone' THEN true
    WHEN 'favorites_first' THEN
      q."headStartFrom" + q."favoritesHeadStartHours" * interval '1 hour' <= ${time}
      OR q."directedToId" = ${me}
      OR (q."directedToId" IS NULL AND ${isFavorite})
    WHEN 'regulars' THEN ${isRegular}
    ELSE false END`;
  return Prisma.sql`(
    q."posterId" = ${me}
    OR q."hiredWorkerId" = ${me}
    OR (NOT ${isBlocked} AND ${posterIsHere} AND (
      (q."status" IN ('open', 'private') AND ${hasOffered})
      OR (q."status" = 'open' AND q."endsAt" > ${time} AND ${isPublicForThem})
    )))`;
}

/** The address goes to the poster, and to the hired worker until the job is over. */
export function mayKnowAddress(
  personId: string,
  quest: Pick<Quest, "posterId" | "hiredWorkerId" | "status">,
): boolean {
  if (personId === quest.posterId) return true;
  const isOver = quest.status === "done" || quest.status === "canceled";
  return personId === quest.hiredWorkerId && !isOver;
}
