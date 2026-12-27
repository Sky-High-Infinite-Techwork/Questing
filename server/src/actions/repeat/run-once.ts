// Runs a write once for each request id. Every repeat gets the answer the first one got.
import { createHash } from "node:crypto";

import type { Action, ActionResult, CommonFailure } from "@questing/shared/action";

import type { Prisma, PrismaClient } from "../../../prisma/generated/client.ts";
import type { SignedInPerson, WriteHandler } from "../handlers.ts";

interface WriteRequest {
  readonly name: string;
  readonly handler: WriteHandler<Action>;
  readonly person: SignedInPerson;
  /** The input as it came in. A repeat must match this one, so a newer server can tidy differently. */
  readonly sent: unknown;
  readonly input: unknown;
  readonly requestId: string;
  readonly happenedAt: Date;
  readonly arrivedAt: Date;
  /** Throws when an answer is not in the action's contract. */
  readonly checkResult: (result: unknown) => ActionResult<Action>;
}

/** Trying again later may work, or the action never got its turn. So these are never stored. */
const passing: ReadonlySet<string> = new Set<CommonFailure>([
  "not_signed_in",
  "too_many_tries",
  "server_error",
  "update_needed",
  "still_running",
]);

/** Undoes the whole transaction and still gives the app its answer. */
class NotStored extends Error {
  readonly answer: ActionResult<Action>;
  constructor(answer: ActionResult<Action>) {
    super("This answer is not stored");
    this.answer = answer;
  }
}

/** Both are shorter than the 20 seconds the app waits for an answer. */
const limits = { maxWait: 5_000, timeout: 12_000 };

/** "other_input" means this id was already used for something else. */
export async function runOnce(
  db: PrismaClient,
  request: WriteRequest,
): Promise<ActionResult<Action> | "other_input"> {
  const { name, handler, person, input, requestId, happenedAt, arrivedAt, checkResult } = request;
  const inputHash = hash(request.sent);
  const key = { accountId: person.accountId, requestId };

  async function findAnswer(from: Prisma.TransactionClient) {
    const row = await from.actionRequest.findUnique({ where: { accountId_requestId: key } });
    if (!row) return null;
    if (row.action !== name || row.inputHash !== inputHash) return "other_input";
    return checkResult(row.answer);
  }

  const earlier = await findAnswer(db);
  if (earlier) return earlier;
  const refusal = (await handler.before?.(input, person)) ?? null;

  try {
    return await db.$transaction(
      async (tx) => {
        // While another copy holds this id, this waits until that one is saved or undone.
        const { count } = await tx.actionRequest.createMany({
          data: [{ ...key, action: name, inputHash, happenedAt, createdAt: arrivedAt }],
          skipDuplicates: true,
        });
        if (count === 0) {
          const first = await findAnswer(tx);
          if (first) return first;
          throw new Error("A request was deleted while its repeat was waiting");
        }
        await tx.$executeRaw`SAVEPOINT handler_changes`;
        const result =
          refusal ?? (await handler.run(input, person, { tx, requestId, happenedAt, arrivedAt }));
        const answer = checkResult(result);
        if (!answer.ok) {
          const keepsChanges = "keepChanges" in result && result.keepChanges === true;
          if (passing.has(answer.code)) {
            if (keepsChanges) throw new TypeError(`${answer.code} cannot keep its changes`);
            throw new NotStored(answer);
          }
          if (!keepsChanges) await tx.$executeRaw`ROLLBACK TO SAVEPOINT handler_changes`;
        }
        await tx.actionRequest.update({
          where: { accountId_requestId: key },
          data: { answer: answer as Prisma.InputJsonObject },
        });
        return answer;
      },
      { ...limits, isolationLevel: "ReadCommitted" },
    );
  } catch (error) {
    if (error instanceof NotStored) return error.answer;
    throw error;
  }
}

/** The same for the same input, whatever order its fields came in. */
function hash(sent: unknown): string {
  const text = JSON.stringify(sent, (_name, value: unknown) =>
    typeof value === "object" && value !== null && !Array.isArray(value)
      ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => (a < b ? -1 : 1)))
      : value,
  );
  return createHash("sha256").update(text).digest("hex");
}
