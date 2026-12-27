// Which unfinished features are switched on. A flag only hides or shows things on the phone.
// The server still refuses whatever is off.
import { z } from "zod";

import { defineAction } from "../action.ts";

/**
 * A missing name is off. Names are any text, so an older app still accepts an answer with a flag
 * it doesn't know.
 */
export const loadFlags = defineAction({
  input: z.object({}),
  output: z.object({ flags: z.record(z.string(), z.boolean()) }),
  failures: [],
});
