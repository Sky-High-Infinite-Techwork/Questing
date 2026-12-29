// Tells the phone which unfinished features to show. The phone only hides them, so an action for a
// feature that is off must refuse it here too, with isFeatureEnabled and the same flags.
import * as contracts from "@questing/shared/actions/flags";

import { registerActions } from "../actions/handlers.ts";
import type { Flags } from "./read-flags.ts";

export function flagActions(flags: Flags) {
  return registerActions(contracts, {
    loadFlags: {
      who: "signed_in",
      kind: "read",
      run: () => Promise.resolve({ ok: true, data: { flags } }),
    },
  });
}
