// Runs a write once for each request id. Every repeat gets the answer the first one got.
import type { Action, ActionResult } from "@questing/shared/action";

import type { Prisma, PrismaClient } from "../../../prisma/generated/client.ts";
import type { SignedInPerson, WriteHandler } from "../handlers.ts";
import {
  findAnswer,
  keyOf,
  runChanges,
  sameRequest,
  saveTogether,
  type WriteRequest,
} from "./request.ts";

export async function runOnce(
  db: PrismaClient,
  request: WriteRequest<WriteHandler<Action>> & { readonly person: SignedInPerson },
): Promise<ActionResult<Action>> {
  const { handler, person, input, requestId, happenedAt, arrivedAt, checkResult } = request;
  const earlier = await findAnswer(db, request);
  if (earlier && earlier !== "unfinished") return earlier;
  const refusal = (await handler.before?.(input, person)) ?? null;

  return saveTogether(db, async (tx) => {
    // While another copy holds this id, this waits until that one is saved or undone.
    const { count } = await tx.actionRequest.createMany({
      data: [{ ...sameRequest(request), happenedAt, createdAt: arrivedAt }],
      skipDuplicates: true,
    });
    if (count === 0) {
      const first = await findAnswer(tx, request);
      if (first && first !== "unfinished") return first;
      throw new Error("A request was deleted while its repeat was waiting");
    }
    const answer = await runChanges(
      tx,
      async () => refusal ?? handler.run(input, person, { tx, requestId, happenedAt, arrivedAt }),
      checkResult,
    );
    await tx.actionRequest.update({
      where: { accountId_requestId: keyOf(request) },
      data: { answer: answer as Prisma.InputJsonObject },
    });
    return answer;
  });
}
