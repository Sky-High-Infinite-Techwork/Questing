// Turns a saved quest back into the shapes the app knows.
import type { PostCard, QuestDetails } from "@questing/shared/actions/posting";

import type { Prisma, Quest } from "../../prisma/generated/client.ts";

const hour = 60 * 60_000;
/** The most regulars an edit can name. */
const mostRegulars = 20;

const person = { select: { id: true, profile: { select: { firstName: true } } } } as const;

/** What a quest needs from its other tables to be shown to its poster. */
export const withDetails = {
  tools: { select: { name: true, source: true } },
  repeat: {
    include: {
      regulars: {
        orderBy: [{ position: "asc" }, { id: "asc" }],
        select: { endedAt: true, worker: person },
      },
    },
  },
  directedTo: person,
  hiredWorker: person,
  offers: { where: { status: "hired" }, select: { workerId: true, amountCents: true } },
  _count: { select: { offers: { where: { status: "waiting" } } } },
} as const satisfies Prisma.QuestInclude;

export type SavedQuest = Prisma.QuestGetPayload<{ include: typeof withDetails }>;
type Person = NonNullable<SavedQuest["directedTo"]>;

/** Deleting an account removes the name, but the job record stays. */
export function firstNameOf(someone: { profile: { firstName: string } | null }): string {
  return someone.profile?.firstName ?? "Someone";
}

/** What everyone who may see the quest gets, the poster included. */
export function toSharedFields(quest: Quest & Pick<SavedQuest, "tools"> & { repeat: Repeat }) {
  return {
    title: quest.title,
    description: quest.description,
    jobType: quest.jobType,
    startsAt: quest.startsAt.toISOString(),
    endsAt: quest.endsAt.toISOString(),
    hiring:
      quest.hiringMode === "apply"
        ? { mode: quest.hiringMode, counterOffersAllowed: quest.counterOffersAllowed }
        : { mode: quest.hiringMode, claimRangeMinutes: quest.claimRangeMinutes },
    repeats: repeatRuleOf(quest),
    proof: { photos: quest.asksPhotos, video: quest.asksVideo, note: quest.asksNote },
    needsCheck: quest.backgroundCheckRequired,
    materials: quest.materials,
    workerMaterialsAllowed: quest.workerMaterialsAllowed,
    tools: sortTools(quest.tools),
    dontShowcase: quest.dontShowcase,
  };
}
type Repeat = Pick<NonNullable<SavedQuest["repeat"]>, "rule" | "endedAt"> | null;

/** The database keeps no order for tools, so they are always read by name. */
export function sortTools(tools: QuestDetails["tools"]): QuestDetails["tools"] {
  return tools.toSorted((a, b) => (a.name < b.name ? -1 : 1));
}

/** The posted pay. Null on a help request. */
export function payOf({ payCents, payUnit }: Quest): PostCard["pay"] {
  return payCents === null || payUnit === null ? null : { cents: payCents, unit: payUnit };
}

export function placeOf(quest: Quest): QuestDetails["place"] {
  const { place: address, town, state, latitude, longitude } = quest;
  return { address, town, state, latitude, longitude };
}

/** The quest in the shape an edit sends. */
export function toDetails(quest: SavedQuest): QuestDetails {
  const fields = {
    ...toSharedFields(quest),
    place: placeOf(quest),
    audience: toAudience(quest),
  };
  const pay = payOf(quest);
  return pay
    ? { ...fields, kind: "paid", payCents: pay.cents, payUnit: pay.unit }
    : { ...fields, kind: "help" };
}

/** The people named in the quest's audience, in order. */
export function pickedPeople(quest: SavedQuest): Person[] {
  if (quest.audience === "favorites_first") return quest.directedTo ? [quest.directedTo] : [];
  if (quest.audience === "everyone") return [];
  const regulars = quest.repeat?.regulars ?? [];
  const current = regulars.filter(({ endedAt }) => endedAt === null);
  // An edit must name at least one regular, so when all have ended it shows who they were.
  return (current.length > 0 ? current : regulars.slice(0, mostRegulars)).map((one) => one.worker);
}

/** One of the poster's quests in their list. */
export function toCard(quest: SavedQuest): PostCard {
  const [firstPicked] = pickedPeople(quest);
  return {
    questId: quest.id,
    kind: quest.kind,
    status: quest.status,
    title: quest.title,
    jobType: quest.jobType,
    pay: payOf(quest),
    startsAt: quest.startsAt.toISOString(),
    endsAt: quest.endsAt.toISOString(),
    town: quest.town,
    hiringMode: quest.hiringMode,
    repeats: repeatRuleOf(quest),
    audience: quest.audience,
    publicAt:
      quest.favoritesHeadStartHours === null
        ? null
        : new Date(
            quest.headStartFrom.getTime() + quest.favoritesHeadStartHours * hour,
          ).toISOString(),
    pickedFirstName: firstPicked ? firstNameOf(firstPicked) : null,
    waitingOffers: quest._count.offers,
    hiredFirstName: quest.hiredWorker ? firstNameOf(quest.hiredWorker) : null,
    hiredPay: hiredPayOf(quest),
    endedBecause: quest.endedBecause,
  };
}

/** What was agreed at the hire. Someone who claimed the job made no offer, so they get the posted pay. */
export function hiredPayOf(quest: SavedQuest): PostCard["hiredPay"] {
  const pay = payOf(quest);
  if (!pay || !quest.hiredWorker) return null;
  const offer = quest.offers.find(({ workerId }) => workerId === quest.hiredWorkerId);
  return { ...pay, cents: offer?.amountCents ?? pay.cents };
}

/** A job that went back to one time keeps its ended rule. A regular job always repeats. */
function repeatRuleOf({ audience, repeat }: Quest & { repeat: Repeat }): QuestDetails["repeats"] {
  if (!repeat || (repeat.endedAt !== null && audience !== "regulars")) return null;
  return repeat.rule;
}

function toAudience(quest: SavedQuest): QuestDetails["audience"] {
  const workerIds = pickedPeople(quest).map(({ id }) => id);
  switch (quest.audience) {
    case "everyone":
      return { kind: "everyone" };
    case "favorites_first":
      return {
        kind: "favorites_first",
        headStartHours: saved(quest.favoritesHeadStartHours),
        workerId: workerIds[0] ?? null,
      };
    case "regulars":
      return { kind: "regulars", workerIds, responseHours: saved(quest.regularResponseHours) };
  }
}

function saved(hours: number | null): number {
  if (hours === null) throw new Error("This audience was saved without its hours");
  return hours;
}
