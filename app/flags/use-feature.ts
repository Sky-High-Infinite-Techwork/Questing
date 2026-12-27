// Says if an unfinished feature is switched on, for hiding it while it isn't.
import { isFeatureEnabled } from "@questing/shared/flags/index";
import type { FlagName } from "@questing/shared/flags/names";

import { useRead } from "../data/use-read";

/**
 * Off until our server has said it is on. With no signal, the last answer saved on the phone counts.
 * It only hides or shows, so the server still refuses what is off. Use it in a screen, like useRead.
 */
export function useFeature(name: FlagName): boolean {
  const read = useRead("loadFlags", {});
  return read.status === "ready" && isFeatureEnabled(name, read.data.flags);
}
