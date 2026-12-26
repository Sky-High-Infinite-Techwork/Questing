// The contracts for map areas kept on the phone.
import { z } from "zod";

import { defineAction } from "../action.ts";
import { id, isUpright, mapBox, words } from "../fields.ts";

export const downloadArea = defineAction({
  input: mapBox.extend({ name: words(80) }).refine(isUpright.check, isUpright.problem),
  output: z.object({
    areaId: id,
    sizeBytes: z.int().min(0),
    downloadUrl: z.url({ protocol: /^https$/ }),
  }),
  failures: ["area_too_big"],
});

/** Forgets the area here. The phone deletes its own copy. */
export const deleteArea = defineAction({
  input: z.object({ areaId: id }),
  output: z.object({ areaId: id }),
  failures: [],
});
