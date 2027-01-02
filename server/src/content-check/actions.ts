// Lets the app check a photo as soon as it has arrived, before the person sends anything.
import * as contracts from "@questing/shared/actions/content-check";

import { registerActions } from "../actions/handlers.ts";
import { checkArrived, fileMissing } from "../files/files.ts";
import { checkContent } from "./check.ts";
import type { ContentCheckSetup } from "./service.ts";

export function contentCheckActions(setup: ContentCheckSetup) {
  return registerActions(contracts, {
    checkPhoto: {
      who: "signed_in",
      kind: "safe",
      run: async ({ fileId, place, words }, { accountId }) => {
        if (!(await checkArrived(setup, { fileId, ownerId: accountId }))) return fileMissing;
        const draft = { accountId, place, words, fileIds: [fileId], isDraft: true } as const;
        const checked = await checkContent(setup, draft);
        return checked.answer === "fine" ? { ok: true, data: { fileId } } : checked.failure;
      },
    },
  });
}
