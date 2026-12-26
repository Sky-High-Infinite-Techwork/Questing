// The contract for sending a photo or a video to the private store, for any section that needs one.
import { z } from "zod";

import { defineAction } from "../action.ts";
import { id, moment } from "../fields.ts";

const megabyte = 1024 * 1024;

export const photoType = z.enum(["image/jpeg", "image/png", "image/heic", "image/webp"]);
export const videoType = z.enum(["video/mp4", "video/quicktime"]);

function sizeUpTo(megabytes: number) {
  return z
    .int()
    .min(1)
    .max(megabytes * megabyte);
}

/**
 * Makes room for one file and gives back where to send it. The file belongs to the person asking.
 * Other actions then name it by its fileId, and refuse one that never arrived.
 */
export const startUpload = defineAction({
  input: z.object({
    /** The job it belongs to. Null for a file about no job, like a photo with a report on a person. */
    questId: id.nullable(),
    file: z.union([
      z.object({ contentType: photoType, sizeBytes: sizeUpTo(25) }),
      z.object({ contentType: videoType, sizeBytes: sizeUpTo(500) }),
    ]),
  }),
  output: z.object({
    fileId: id,
    /** Private. It works once, for this file type and size only, until it expires. */
    uploadUrl: z.url({ protocol: /^https$/ }),
    expiresAt: moment,
  }),
  failures: ["provider_unavailable"],
});
