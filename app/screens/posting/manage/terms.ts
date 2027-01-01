// The words for what was agreed, once someone is booked.
import type { QuestDetails } from "@questing/shared/actions/posting";

import { dollars, payWords, whenWords } from "../../../ui/job-words";
import { proofWords } from "../form/proof-words";
import type { MyPost } from "./places";

/** What the quest pays: what was agreed, or the posted pay while nobody is booked. */
export function payOf({ quest, hiredPay }: Pick<MyPost, "quest" | "hiredPay">): string {
  const posted = quest.kind === "paid" ? { cents: quest.payCents, unit: quest.payUnit } : null;
  return payWords(hiredPay ?? posted) ?? "Help request";
}

/** "Split the kindling · +$20". A help request adds no pay. */
export const extraWords = ({ description, addedPayCents }: MyPost["extraWork"][number]): string =>
  addedPayCents === 0 ? description : `${description} · +${dollars(addedPayCents)}`;

/** Each line that can't change now. */
export function lockedTerms(post: MyPost, who: string, now: Date): string[] {
  const { quest, extraWork } = post;
  return [
    `When · ${whenWords(quest.startsAt, quest.endsAt, now)}`,
    ...(quest.kind === "paid" ? [`Pay · ${payOf(post)}`] : []),
    ...proofWords(quest.proof),
    ...toolLines(quest, who),
    ...materialLines(quest, who),
    ...extraWork
      .filter(({ status }) => status === "accepted")
      .map((extra) => `Extra work · ${extraWords(extra)}`),
  ];
}

function toolLines({ tools }: QuestDetails, who: string): string[] {
  const from = (source: (typeof tools)[number]["source"]) =>
    tools.filter((tool) => tool.source === source).map(({ name }) => name);
  const theirs = from("worker_brings");
  const yours = from("poster_has");
  return [
    ...(theirs.length > 0 ? [`Tools · ${who} brings ${theirs.join(", ")}`] : []),
    ...(yours.length > 0 ? [`Tools · You provide ${yours.join(", ")}`] : []),
  ];
}

function materialLines({ materials }: QuestDetails, who: string): string[] {
  switch (materials) {
    case "none":
      return [];
    case "poster_supplies":
      return ["Materials · You supply them"];
    case "worker_buys":
      return [`Materials · ${who} buys them, you pay back`];
  }
}
