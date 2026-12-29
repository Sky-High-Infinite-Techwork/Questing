// Reads a post that is still on this phone: what it is, and where it stands on its way out.
import { postQuest, type QuestDetails } from "@questing/shared/actions/posting";

import type { Waiting } from "../../outbox/states";
import { sinceWords, words } from "../../ui/words";
import { aboutUnsentWords, type Standing } from "./post-words";

/** Null when it was made by an older app and can't be read. It still has a name, and can be deleted. */
function questOf({ input }: Waiting): QuestDetails | null {
  const post = postQuest.input.safeParse(input);
  return post.success ? post.data.quest : null;
}

export function describeWaiting(
  waiting: Waiting,
  now: Date,
): { title: string; about: string; jobType?: string } {
  const quest = questOf(waiting);
  if (quest) {
    const { title, jobType } = quest;
    return { title, about: aboutUnsentWords(quest, now), jobType };
  }
  const { name } = waiting.words;
  return { title: name.charAt(0).toUpperCase() + name.slice(1), about: words.savedHere };
}

export const checkingWords = "We’re checking if this went through.";

/** While it is on its way, or no answer came, changing it could post it twice. */
export const isOnItsWay = ({ state }: Waiting): boolean =>
  state.at === "sending" || state.at === "unsure";

export function waitingStanding({ since, state }: Waiting, now: Date): Standing {
  switch (state.at) {
    case "waiting":
      return { words: words.waiting, color: "help" };
    case "held":
      return state.first.isRefused
        ? { words: "Fix the one before this first.", color: "help" }
        : { words: words.waiting, color: "help" };
    case "sending":
      return { words: words.sending, color: "accentText" };
    case "unsure":
      return { words: checkingWords, color: "help" };
    case "failed":
      return { words: words.sendFailed, color: "danger" };
    case "refused":
      return { words: `That didn’t send. ${state.reason}`, color: "danger" };
    case "asking":
      return {
        words: `This has been waiting since ${sinceWords(since, now)}. Still want to send it?`,
        color: "help",
      };
    case "sent":
      return { words: "Posted", color: "accentText" };
  }
}
