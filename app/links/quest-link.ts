import type { CommonFailure } from "@questing/shared/action";
import type { QuestStatus } from "@questing/shared/choices";
import { id } from "@questing/shared/fields";

/** Both initial and incoming links use the same trusted origin, supplied by the app. */
export function questLink(link: string, origin: string) {
  const bad = { at: "bad-link" } as const;
  const prefix = `${origin}/q/`;
  if (!origin.startsWith("https://") || !link.startsWith(prefix)) return bad;

  // Only a quest ID can cross into navigation. Visibility is decided by loadQuest.
  const parsed = id.safeParse(link.slice(prefix.length));
  return parsed.success ? ({ at: "quest", questId: parsed.data } as const) : bad;
}

/** Resolve the checked loadQuest response without forwarding the quest record or error text. */
export function loadedQuest(
  result:
    | { ok: true; data: { questId: string; status: QuestStatus } }
    | { ok: false; code: CommonFailure | "no_signal" },
) {
  const bad = { at: "bad-link" } as const;
  if (!result.ok) {
    if (result.code === "not_allowed" || result.code === "not_found") return bad;
    return { at: "failure", code: result.code } as const;
  }
  const { questId, status } = result.data;
  if (status === "done" || status === "canceled") return bad;
  return { at: "quest", questId } as const;
}
