import type { QuestStatus } from "@questing/shared/choices";
import { isServiceTown } from "@questing/shared/service-area";

/** Use only the server's public lookup. Missing and hidden quests both arrive as null. */
export function publicPreview(quest: { status: QuestStatus; town: string } | null) {
  if (quest?.status !== "open" || !isServiceTown(quest.town)) return null;

  // SIGN-OFF pending: the web fallback for visitors without the app.
  return { town: quest.town, label: "Waiting for sign-off" };
}
