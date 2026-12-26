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
    /**
     * Private. Send the file itself here as the body of a PUT, not as a form. Then ask afterSending
     * what to do. Once a whole file has arrived, the store refuses another with a 412.
     */
    uploadUrl: z.url({ protocol: /^https$/ }),
    /** Send exactly these headers with the file. They hold it to its type and stop a second file. */
    uploadHeaders: z.record(z.string(), z.string()),
    expiresAt: moment,
  }),
  failures: ["provider_unavailable"],
});

/**
 * What the app does once it has sent a file, from the store's answer. Null means no answer came.
 * "arrived": use the fileId. "send_again": send the same file to the same link after a short wait.
 * "start_over": the link is no good any more, so call startUpload for a new one.
 *
 * A 412 counts as arrived. Only this person has the link, so the file already there is theirs, from
 * a try whose answer got lost.
 */
export function afterSending(status: number | null): "arrived" | "send_again" | "start_over" {
  if (status === null) return "send_again";
  if ((status >= 200 && status < 300) || status === 412) return "arrived";
  if ([408, 409, 429].includes(status) || status >= 500) return "send_again";
  return "start_over";
}
