// The contract for taking back something that was sent, when no answer came.
import { z } from "zod";

import { defineAction } from "../action.ts";
import { id } from "../fields.ts";

/**
 * Stops a request by the id it was sent with. Once it is "taken_back", a late copy never runs.
 * "still_running" means it can't be told yet, so ask again in a few seconds.
 */
export const takeBack = defineAction({
  input: z.object({ requestId: id }),
  output: z.object({ outcome: z.enum(["taken_back", "already_done", "already_refused"]) }),
  failures: [],
});
