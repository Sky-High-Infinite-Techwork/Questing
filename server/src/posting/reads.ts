// Loading quests: the poster's own list, one of their posts, and a quest someone else may see.
import type { ActionResult, CheckedInput } from "@questing/shared/action";
import type * as contracts from "@questing/shared/actions/posting";
import { roughly } from "@questing/shared/fields";

import { Prisma, type PrismaClient } from "../../prisma/generated/client.ts";
import { refusals } from "./refusals.ts";
import {
  firstNameOf,
  hiredPayOf,
  payOf,
  pickedPeople,
  placeOf,
  toCard,
  toDetails,
  toSharedFields,
  withDetails,
} from "./rows.ts";
import { mayKnowAddress, maySee } from "./visibility.ts";

const pageLength = 20;
const finished = ["done", "canceled"] as const;

type ListInput = CheckedInput<typeof contracts.listMyPosts>;

export async function listMyPosts(
  db: PrismaClient,
  { show, cursor }: ListInput,
  posterId: string,
): Promise<ActionResult<typeof contracts.listMyPosts>> {
  const last = cursor === null ? null : await findLast(db, show, cursor, posterId);
  if (last === undefined) return refusals.oldPage;
  const quests = await db.quest.findMany({
    where: {
      posterId,
      status: show === "finished" ? { in: [...finished] } : { notIn: [...finished] },
      ...(last && {
        OR: [
          { createdAt: { lt: last.createdAt } },
          { createdAt: last.createdAt, id: { lt: last.id } },
        ],
      }),
    },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    // One more than a page shows if there is a next one.
    take: pageLength + 1,
    include: withDetails,
  });
  const page = quests.slice(0, pageLength);
  const lastShown = page.at(-1);
  const hasMore = quests.length > pageLength && lastShown !== undefined;
  return {
    ok: true,
    data: {
      posts: page.map(toCard),
      nextCursor: hasMore ? `${show}:${lastShown.id}` : null,
    },
  };
}

/**
 * The quest the page before ended with. Undefined when the cursor is not one we gave this person for
 * this list. Its status is not checked, because the job may have finished since.
 */
async function findLast(
  db: PrismaClient,
  show: ListInput["show"],
  cursor: string,
  posterId: string,
) {
  const [list, id = ""] = cursor.split(":");
  if (list !== show || !/^[\da-f]{8}(-[\da-f]{4}){3}-[\da-f]{12}$/.test(id)) return undefined;
  return (await db.quest.findUnique({ where: { id, posterId } })) ?? undefined;
}

export async function loadMyPost(
  db: PrismaClient,
  questId: string,
  posterId: string,
): Promise<ActionResult<typeof contracts.loadMyPost>> {
  const quest = await db.quest.findUnique({
    where: { id: questId, posterId },
    include: {
      ...withDetails,
      extraWork: { orderBy: [{ createdAt: "desc" }, { id: "desc" }] },
    },
  });
  if (!quest) return refusals.questGone;
  const named = (person: Parameters<typeof firstNameOf>[0] & { id: string }) => ({
    workerId: person.id,
    firstName: firstNameOf(person),
  });
  return {
    ok: true,
    data: {
      questId: quest.id,
      status: quest.status,
      quest: toDetails(quest),
      picked: pickedPeople(quest).map(named),
      waitingOffers: quest._count.offers,
      hired: quest.hiredWorker && named(quest.hiredWorker),
      hiredPay: hiredPayOf(quest),
      extraWork: quest.extraWork.map(({ id, description, addedPayCents, status }) => ({
        extraWorkId: id,
        description,
        addedPayCents,
        status,
      })),
      endedBecause: quest.endedBecause,
      // With nobody booked there is no hold yet. Hiring's released claims add the "on_its_way" half.
      cardBack:
        quest.kind === "paid" && quest.status === "canceled" && quest.hiredWorkerId === null
          ? "done"
          : null,
    },
  };
}

export async function loadQuest(
  db: PrismaClient,
  questId: string,
  personId: string,
  now: Date,
): Promise<ActionResult<typeof contracts.loadQuest>> {
  const [seen] = await db.$queryRaw<{ id: string }[]>(
    Prisma.sql`SELECT q."id" FROM "Quest" q WHERE q."id" = ${questId}::uuid AND ${maySee(personId, now)}`,
  );
  if (!seen) return refusals.questGone;
  const quest = await db.quest.findUniqueOrThrow({
    where: { id: seen.id },
    include: {
      tools: { select: { name: true, source: true } },
      repeat: true,
      poster: { select: { profile: true } },
    },
  });
  return {
    ok: true,
    data: {
      ...toSharedFields(quest),
      questId: quest.id,
      status: quest.status,
      kind: quest.kind,
      pay: payOf(quest),
      town: quest.town,
      roughSpot: roughly(quest),
      exactPlace: mayKnowAddress(personId, quest) ? placeOf(quest) : null,
      posterId: quest.posterId,
      posterFirstName: firstNameOf(quest.poster),
      posterIdVerified: quest.poster.profile?.idVerifiedAt != null,
    },
  };
}
