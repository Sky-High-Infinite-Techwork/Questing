// Sends one photo from this phone to the private store, and gives back the server's name for it.
import type { ActionResult } from "@questing/shared/action";
import { afterSending, photoType, type startUpload } from "@questing/shared/actions/files";

import type { Send, SendResult } from "../actions/send";
import { type FileStore, onDisk, type PhoneFile } from "./phone-files";
import { checkedLink, transfer } from "./private-link";

type NotStarted = Exclude<SendResult<typeof startUpload>, { ok: true }>;

type FileSent =
  | { ok: true; fileId: string }
  /** The server made no room for it, and says why. */
  | { ok: false; why: "answer"; answer: NotStarted }
  /** It stopped on the way. Send it again later. */
  | { ok: false; why: "stopped" }
  /** Sending it again won't help. */
  | { ok: false; why: "refused"; message: string };

const gone = "This photo isn’t on this phone any more. Remove this and add it again.";
const didNotSend = "That photo didn’t send. Try again.";

type Link = Extract<ActionResult<typeof startUpload>, { ok: true }>["data"];

interface SenderSetup {
  readonly store: FileStore;
  readonly send: Send;
  readonly serverUrl: string;
}

export type SendFile = (
  file: PhoneFile,
  questId: string | null,
  stop: AbortSignal,
) => Promise<FileSent>;

export function createSendFile({ store, send, serverUrl }: SenderSetup): SendFile {
  /** One that stopped goes to the same link again, so the store never holds it twice. */
  const links = new Map<string, Link>();

  return async ({ id, size }, questId, stop) => {
    const onPhone = onDisk(store, id);
    if (!onPhone.exists) return { ok: false, why: "refused", message: gone };
    for (let linksTried = 1; ; linksTried += 1) {
      let link = links.get(id);
      if (!link) {
        const file = { contentType: photoType.enum["image/jpeg"], sizeBytes: size };
        const answer = await send("startUpload", { questId, file });
        if (!answer.ok) return { ok: false, why: "answer", answer };
        const uploadUrl = checkedLink(answer.data.uploadUrl, serverUrl);
        if (uploadUrl === null) return { ok: false, why: "refused", message: didNotSend };
        link = { ...answer.data, uploadUrl };
        links.set(id, link);
      }
      const { uploadUrl, uploadHeaders } = link;
      const answer = await transfer(
        // In the foreground, because the iPhone would otherwise hold on to it for days with no signal.
        (options) =>
          onPhone.upload(uploadUrl, {
            ...options,
            httpMethod: "PUT",
            headers: uploadHeaders,
            sessionType: "foreground",
          }),
        stop,
      );
      const next = afterSending(answer?.status ?? null, linksTried);
      if (next === "send_again") return { ok: false, why: "stopped" };
      links.delete(id);
      if (next === "arrived") return { ok: true, fileId: link.fileId };
      if (next === "give_up") return { ok: false, why: "refused", message: didNotSend };
    }
  };
}
