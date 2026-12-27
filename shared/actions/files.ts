// The contract for sending a photo or a video to the private store, and for opening one, for any
// section that needs it.
import { z } from "zod";

import { defineAction } from "../action.ts";
import { id, moment } from "../fields.ts";

const megabyte = 1024 * 1024;

/**
 * Only JPEG. The app saves every photo again as one, which drops its hidden details, like where it
 * was taken. It is also the one kind the server can prove is clean before anyone else sees it.
 */
export const photoType = z.enum(["image/jpeg"]);
export const videoType = z.enum(["video/mp4", "video/quicktime"]);

/**
 * A private address in the store. Plain http is only for a store on this same machine, as in the
 * simulated phone run. The app refuses one unless its own server is on this machine too.
 */
const privateUrl = z.union([
  z.url({ protocol: /^https$/ }),
  z.url({ protocol: /^http$/, hostname: /^localhost$/ }),
]);

function sizeUpTo(megabytes: number) {
  return z
    .int()
    .min(1)
    .max(megabytes * megabyte);
}

/**
 * Makes room for one file and gives back where to send it. The file belongs to the person asking.
 * Other actions then name it by its fileId, and refuse one that never arrived.
 *
 * The link can't hold a file to its size, and the type is only what the phone says. So before the
 * server accepts a fileId, it checks that the stored file has the real type and the exact size
 * asked for here, and that no hidden details are left in it. One that fails is deleted, and its fileId gets file_missing from then on.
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
    uploadUrl: privateUrl,
    /**
     * Send exactly these with the file. They hold it to the type it claims and stop a second file.
     * They never include one the phone sets itself, like Content-Length or Host.
     */
    uploadHeaders: z.record(z.string(), z.string()),
    expiresAt: moment,
  }),
  failures: ["provider_unavailable"],
});

/**
 * Gives a private link to one file. Answers from other actions name a file only by its fileId, so a
 * link is never saved with them. Someone who may not open it gets not_found, as if it weren't there.
 */
export const openFile = defineAction({
  input: z.object({ fileId: id }),
  output: z.object({
    contentType: z.union([photoType, videoType]),
    /** Anyone who has this can open the file until it expires, so never save it or show it. */
    openUrl: privateUrl,
    expiresAt: moment,
  }),
  failures: ["provider_unavailable"],
});

/** A second link covers one that expired. A problem that outlasts it won't be fixed by a third. */
const mostLinks = 2;

/**
 * What the app does once it has sent a file, from the store's answer. Null or 0 means no answer
 * came, because React Native reports a lost signal as 0. linksTried counts the links this file has
 * been sent to, this one included.
 *
 * - "arrived": use the fileId.
 * - "send_again": send the same file to the same link, waiting longer each time. Once the link has
 *   expired, the store's answer leads to one of the next two.
 * - "start_over": call startUpload for a new link.
 * - "give_up": stop, keep the file on the phone, and say it didn't send. The person can try again.
 *
 * A 412 counts as arrived. Only this person has the link, so the file already there is theirs, from
 * a try whose answer got lost.
 */
export function afterSending(
  status: number | null,
  linksTried: number,
): "arrived" | "send_again" | "start_over" | "give_up" {
  if (status === null || status === 0) return "send_again";
  if ((status >= 200 && status < 300) || status === 412) return "arrived";
  if ([408, 409, 429].includes(status) || status >= 500) return "send_again";
  return linksTried < mostLinks ? "start_over" : "give_up";
}
