// The places Home keeps for other sections, around its next step, from top to bottom. What fills them
// is in shell/home-places.tsx, since one section's screens don't know another's.
import type { ComponentType } from "react";

import type { ActionName } from "../../actions/contracts";

interface Place {
  /** Shows its own loading, empty and no-signal states. Nothing at all is fine too. */
  readonly Show: ComponentType;
  /** What it loads, so pulling Home down loads it again. */
  readonly reads?: readonly ActionName[];
}
/** An empty place shows nothing. */
type Filled<Name extends string> = Readonly<Record<Name, Place | null>>;

export interface Places {
  readonly above: Filled<"accountStopped">;
  readonly below: Filled<"currentJob" | "regular" | "yourPosts" | "nearYou">;
}
