// Takes back something the person sent, when the phone can't tell whether it went through.
import type { Action, ActionResult } from "@questing/shared/action";
import * as contracts from "@questing/shared/actions/repeat";

import type { PrismaClient } from "../../../prisma/generated/client.ts";
import { registerActions } from "../handlers.ts";
import { refuse } from "../refuse.ts";
import { inTransaction } from "./request.ts";

export function repeatActions(db: PrismaClient) {
  return registerActions(contracts, {
    takeBack: {
      who: "signed_in",
      kind: "safe",
      run: ({ requestId }, { accountId }) => takeBack(db, { accountId, requestId }),
    },
  });
}

async function takeBack(
  db: PrismaClient,
  key: { accountId: string; requestId: string },
): Promise<ActionResult<typeof contracts.takeBack>> {
  const row = await inTransaction(db, async (tx) => {
    // While the request itself is running, this waits until it is saved or undone.
    await tx.actionRequest.createMany({
      data: [{ ...key, answer: refuse("taken_back") }],
      skipDuplicates: true,
    });
    return tx.actionRequest.findUniqueOrThrow({ where: { accountId_requestId: key } });
  });
  if (row.action === null) return { ok: true, data: { outcome: "taken_back" } };
  // An outside service may have done it already, so this must not say that it was stopped.
  if (row.answer === null) return refuse("still_running");
  const { ok } = row.answer as unknown as ActionResult<Action>;
  return { ok: true, data: { outcome: ok ? "already_done" : "already_refused" } };
}
