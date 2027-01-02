// The posting actions, ready for the server's one entry point.
import * as contracts from "@questing/shared/actions/posting";

import type { PrismaClient } from "../../prisma/generated/client.ts";
import { registerActions, type RegisteredActions } from "../actions/handlers.ts";
import type { Flags } from "./checks.ts";
import { editQuest } from "./edit.ts";
import { addExtraWork } from "./extra-work.ts";
import { postQuest, type RefuseWhenPaused } from "./post.ts";
import { listMyPosts, loadMyPost, loadQuest } from "./reads.ts";

interface Setup {
  readonly db: PrismaClient;
  readonly clock: () => Date;
  readonly flags: Flags;
  readonly refuseWhenPaused: RefuseWhenPaused;
}

export function createPostingActions({
  db,
  clock,
  flags,
  refuseWhenPaused,
}: Setup): RegisteredActions {
  return registerActions(contracts, {
    postQuest: {
      who: "signed_in",
      kind: "write",
      run: (input, { accountId }, { tx, arrivedAt }) =>
        postQuest(tx, input, accountId, arrivedAt, { flags, refuseWhenPaused }),
    },
    editQuest: {
      who: "signed_in",
      kind: "write",
      run: (input, { accountId }, { tx, arrivedAt }) =>
        editQuest(tx, input, accountId, arrivedAt, flags),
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
