// What the screen after posting says: who sees the quest now, and what happens next.
import type { QuestDetails } from "@questing/shared/actions/posting";

export interface Said {
  title: string;
  line: string;
}

/** `names` are the first names of the people picked for it, in the order they were picked. */
export function liveWords({ audience }: QuestDetails, names: readonly string[]): Said {
  const [first, ...backups] = names;
  switch (audience.kind) {
    case "everyone":
      return {
        title: "Your quest is live",
        line: "Neighbors within 25 miles can see it now. We’ll let you know the moment an offer comes in.",
      };
    case "favorites_first": {
      const start = `a ${headStartWords(audience.headStartHours)} head start`;
      return {
        title: `Sent to ${first ?? "your favorites"} first`,
        line: `${first === undefined ? "Your favorite workers have" : `${first} has`} ${start}. Then neighbors within 25 miles can see it.`,
      };
    }
    case "regulars": {
      const regular = first ?? "Your regular";
      const passes = backups.length > 0 ? ` A pass goes to ${backups.join(", then ")}.` : "";
      return {
        title: `${regular} has been asked`,
        line: `${regular} gets an alert before each visit and says yes or no.${passes} It only goes public if everyone passes.`,
      };
    }
  }
}

export const waitingWords: Said = {
  title: "Waiting to send.",
  line: "No signal. Your quest is saved and will post when you’re back online.",
};

/** "1-hour", "3-day" or "1-week". */
function headStartWords(hours: number): string {
  if (hours % 168 === 0) return `${String(hours / 168)}-week`;
  if (hours % 24 === 0) return `${String(hours / 24)}-day`;
  return `${String(hours)}-hour`;
}
