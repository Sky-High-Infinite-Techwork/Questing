// What a card on the Posted side says: the line under its title, and where the post stands.
import type { PostCard, QuestDetails } from "@questing/shared/actions/posting";

import { dayWords, payWords } from "../../ui/job-words";

const repeatWords = {
  weekly: "every week",
  every_two_weeks: "every 2 weeks",
  monthly: "every month",
} as const;

type Shown = Pick<PostCard, "startsAt" | "pay" | "hiringMode" | "repeats">;

/** "Sat · your place · $120 · every week · first come". */
export function aboutWords({ startsAt, pay, hiringMode, repeats }: Shown, now: Date): string {
  const words = [dayWords(startsAt, now), "your place", payWords(pay) ?? "help request"];
  if (repeats) words.push(repeatWords[repeats]);
  if (hiringMode === "first_come") words.push("first come");
  return words.join(" · ");
}

/** The same line for a post that is still on this phone. */
export function aboutUnsentWords(quest: QuestDetails, now: Date): string {
  const pay = quest.kind === "paid" ? { cents: quest.payCents, unit: quest.payUnit } : null;
  return aboutWords({ ...quest, pay, hiringMode: quest.hiring.mode }, now);
}

export interface Standing {
  words: string;
  color: "accentText" | "muted" | "help" | "danger";
  /** The day has to change before anyone can do it. */
  isPast?: boolean;
}

/** Later sections add the lines for the statuses they own. Until then those say who is booked. */
export function standingOf(post: PostCard, now: Date): Standing {
  switch (post.status) {
    case "open":
      return openStanding(post, now);
    case "private":
      return { words: "Private until a card works", color: "help" };
    case "canceled":
      return { words: "Canceled", color: "muted" };
    case "done":
      return { words: "Done", color: "muted" };
    default:
      return { words: bookedWords(post), color: "accentText" };
  }
}

/** Null when it didn't run out of time. A post that came down with an account says "Canceled". */
export function expiredWords({ endedBecause }: PostCard): string | null {
  // SIGN-OFF S6: "booked" took the place of "hired" in both.
  if (endedBecause === "expired") return "Expired. Nobody was booked in 30 days.";
  if (endedBecause === "job_passed") return "Expired. The day passed and nobody was booked.";
  return null;
}

function openStanding(post: PostCard, now: Date): Standing {
  if (Date.parse(post.endsAt) <= now.getTime()) {
    return { words: "The time passed", color: "help", isPast: true };
  }
  return { words: openWords(post, now), color: "accentText" };
}

function openWords({ audience, publicAt, pickedFirstName, waitingOffers }: PostCard, now: Date) {
  if (waitingOffers > 0) {
    return waitingOffers === 1 ? "1 offer" : `${String(waitingOffers)} offers`;
  }
  if (audience === "favorites_first" && publicAt !== null) {
    const wait = Date.parse(publicAt) - now.getTime();
    if (wait > 0) return `${pickedFirstName ?? "Favorites"} first · public in ${waitWords(wait)}`;
  }
  if (audience === "regulars") {
    return pickedFirstName === null ? "Regulars first" : `Regulars · waiting on ${pickedFirstName}`;
  }
  return "Live · no offers yet";
}

function bookedWords({ hiredFirstName, hiredPay }: PostCard): string {
  const booked = hiredFirstName === null ? "Booked" : `${hiredFirstName} is booked`;
  return [booked, payWords(hiredPay)].filter((words) => words !== null).join(" · ");
}

/** Rounded up, so a post that just went out for a day says "1 day". */
function waitWords(milliseconds: number): string {
  const minutes = Math.ceil(milliseconds / 60_000);
  if (minutes < 60) return `${String(minutes)} min`;
  const hours = Math.ceil(minutes / 60);
  if (hours < 24) return hours === 1 ? "1 hour" : `${String(hours)} hours`;
  const days = Math.ceil(hours / 24);
  if (days === 7) return "1 week";
  return days === 1 ? "1 day" : `${String(days)} days`;
}
