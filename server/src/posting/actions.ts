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
      kind: "write",
      run: (input, { accountId }, { tx, arrivedAt }) => postQuest(tx, input, accountId, arrivedAt),
    },
    editQuest: {
      who: "signed_in",
      kind: "write",
      run: (input, { accountId }, { tx, arrivedAt }) => editQuest(tx, input, accountId, arrivedAt),
    },
    addExtraWork: {
      who: "signed_in",
      kind: "write",
      run: (input, { accountId }, { tx, arrivedAt }) =>
        addExtraWork(tx, input, accountId, arrivedAt),
    },
    listMyPosts: {
      who: "signed_in",
      kind: "read",
      run: (input, { accountId }) => listMyPosts(db, input, accountId),
    },
    loadMyPost: {
      who: "signed_in",
      kind: "read",
      run: ({ questId }, { accountId }) => loadMyPost(db, questId, accountId),
    },
    loadQuest: {
      who: "signed_in",
      kind: "read",
      run: ({ questId }, { accountId }) => loadQuest(db, questId, accountId, clock()),
    },
  });
}
