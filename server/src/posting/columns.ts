// How a quest's details are written to the Quest table.
import type { QuestDetails } from "@questing/shared/actions/posting";

import type { Prisma } from "../../prisma/generated/client.ts";
import { needsBackgroundCheck, pickedIds } from "./checks.ts";

/** Everything the poster decides that lives on the quest's own row. Tools and repeats have their own. */
export function toColumns(quest: QuestDetails) {
  const { place, hiring, audience, proof } = quest;
  const claimRangeMinutes = hiring.mode === "first_come" ? hiring.claimRangeMinutes : null;
  return {
    kind: quest.kind,
    title: quest.title,
    description: quest.description,
    jobType: quest.jobType,
    payCents: quest.kind === "paid" ? quest.payCents : null,
    payUnit: quest.kind === "paid" ? quest.payUnit : null,
    startsAt: new Date(quest.startsAt),
    endsAt: new Date(quest.endsAt),
    place: place.address,
    town: place.town,
    state: place.state,
    latitude: place.latitude,
    longitude: place.longitude,
    hiringMode: hiring.mode,
    claimingAllowed: claimRangeMinutes !== null,
    claimRangeMinutes,
    counterOffersAllowed: hiring.mode === "apply" && hiring.counterOffersAllowed,
    audience: audience.kind,
    favoritesHeadStartHours: audience.kind === "favorites_first" ? audience.headStartHours : null,
    regularResponseHours: audience.kind === "regulars" ? audience.responseHours : null,
    directedToId: audience.kind === "favorites_first" ? (pickedIds(audience)[0] ?? null) : null,
    asksPhotos: proof.photos,
    asksVideo: proof.video,
    asksNote: proof.note,
    idVerifiedOnly: quest.idVerifiedOnly,
    backgroundCheckRequired: needsBackgroundCheck(quest),
    materials: quest.materials,
    workerMaterialsAllowed: quest.workerMaterialsAllowed,
    dontShowcase: quest.dontShowcase,
  } satisfies Partial<Prisma.QuestUncheckedCreateInput>;
}
