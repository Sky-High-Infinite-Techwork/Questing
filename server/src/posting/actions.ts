// The posting actions, ready for the server's one entry point.
import * as contracts from "@questing/shared/actions/posting";

import type { PrismaClient } from "../../prisma/generated/client.ts";
import { registerActions, type RegisteredActions } from "../actions/handlers.ts";
import { postQuest } from "./post.ts";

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
  });
}
