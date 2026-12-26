// The posting actions, ready for the server's one entry point.
import * as contracts from "@questing/shared/actions/posting";

import type { PrismaClient } from "../../prisma/generated/client.ts";
import { registerActions, type RegisteredActions } from "../actions/handlers.ts";
import { editQuest } from "./edit.ts";
import { addExtraWork } from "./extra-work.ts";
import { postQuest } from "./post.ts";
import { listMyPosts, loadMyPost, loadQuest } from "./reads.ts";

interface Setup {
  readonly db: PrismaClient;
  readonly clock: () => Date;
}

export function createPostingActions({ db, clock }: Setup): RegisteredActions {
  return registerActions(contracts, {
    postQuest: {
      who: "signed_in",
      run: (input, { accountId }) => postQuest(db, input, accountId, clock()),
    },
    editQuest: {
      who: "signed_in",
      run: (input, { accountId }) => editQuest(db, input, accountId, clock()),
    },
    addExtraWork: {
      who: "signed_in",
      run: (input, { accountId }) => addExtraWork(db, input, accountId, clock()),
    },
    listMyPosts: {
      who: "signed_in",
      run: (input, { accountId }) => listMyPosts(db, input, accountId),
    },
    loadMyPost: {
      who: "signed_in",
      run: ({ questId }, { accountId }) => loadMyPost(db, questId, accountId),
    },
    loadQuest: {
      who: "signed_in",
      run: ({ questId }, { accountId }) => loadQuest(db, questId, accountId, clock()),
    },
  });
}
