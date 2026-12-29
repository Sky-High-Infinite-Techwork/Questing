// Whether the signed-in person's account may be used as usual, by the last answer the phone has.
import type { ActionResult } from "@questing/shared/action";
import type { loadMyAccount } from "@questing/shared/actions/accounts";
import { useCallback } from "react";

import { useRead } from "../../../data/use-read";

type Account = Extract<ActionResult<typeof loadMyAccount>, { ok: true }>["data"];

/** Fine until the phone was told otherwise. With no signal, the last answer saved on it counts. */
export function useStanding(): NonNullable<Account["standing"]> {
  const account = useRead("loadMyAccount", {});
  return (account.status === "ready" && account.data.standing) || "fine";
}

/**
 * Goes around the first tap of a post, an offer, a claim or a booking, before any form:
 * `onPress={() => unlessPaused(openForm)}`. A paused or closed person sees why instead. The server
 * checks again, because the phone may not know yet.
 */
export function useUnlessPaused(onSeeWhy: () => void): (start: () => void) => void {
  const standing = useStanding();
  return useCallback(
    (start) => {
      if (standing === "fine") start();
      else onSeeWhy();
    },
    [standing, onSeeWhy],
  );
}
