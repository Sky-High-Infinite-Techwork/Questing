import type { CommonFailure } from "@questing/shared/action";
import { id } from "@questing/shared/fields";

/** Both initial and incoming links use the same trusted origin, supplied by the app. */
export function questLink(link: string, origin: string) {
  const bad = { at: "bad-link" } as const;
  const prefix = `${origin}/q/`;
  if (!origin.startsWith("https://") || !link.startsWith(prefix)) return bad;

  // Apps like Facebook add tracking after the address, and some add a slash. Neither breaks the link.
  // Only a quest ID can cross into navigation. Visibility is decided by loadQuest.
  const [path = ""] = link.slice(prefix.length).split(/[?#]/);
  const parsed = id.safeParse(path.replace(/\/$/, ""));
  return parsed.success ? ({ at: "quest", questId: parsed.data } as const) : bad;
}

/** Resolve the checked loadQuest response without forwarding the quest record or error text. */
export function loadedQuest(
  result:
    { ok: true; data: { questId: string } } | { ok: false; code: CommonFailure | "no_signal" },
) {
  if (!result.ok) {
    if (result.code === "not_allowed" || result.code === "not_found") {
      return { at: "bad-link" } as const;
    }
    return { at: "failure", code: result.code } as const;
  }
  // The poster and the booked worker still see a finished quest. The server hides it from everyone else.
  return { at: "quest", questId: result.data.questId } as const;
}
