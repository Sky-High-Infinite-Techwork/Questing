// What a write and a write that calls an outside service share: one saved row for each request id.
import { createHash } from "node:crypto";

import type { Action, ActionResult, CommonFailure } from "@questing/shared/action";

import type { ActionRequest, Prisma, PrismaClient } from "../../../prisma/generated/client.ts";
import type { OutsidePerson } from "../handlers.ts";
import { refuse } from "../refuse.ts";

export interface WriteRequest<Handler> {
  readonly name: string;
  readonly handler: Handler;
  readonly person: OutsidePerson;
  /** The input as it came in. A repeat must match this one, so a newer server can tidy differently. */
  readonly sent: unknown;
  readonly input: unknown;
  readonly requestId: string;
  readonly happenedAt: Date;
  readonly arrivedAt: Date;
  /** Throws when an answer is not in the action's contract. */
  readonly checkResult: (result: unknown) => ActionResult<Action>;
}

type Answer = ActionResult<Action>;

/** Trying again later may work, or the action never got its turn. So these are never stored. */
const passing: ReadonlySet<string> = new Set<CommonFailure>([
  "not_signed_in",
  "too_many_tries",
  "account_closed",
  "server_error",
  "update_needed",
  "still_running",
  "not_checked_yet",
  "check_not_agreed",
]);

export function isPassing(answer: Answer): boolean {
  return !answer.ok && passing.has(answer.code);
}

/** Undoes the whole transaction and still gives the app its answer. */
export class NotStored extends Error {
  readonly answer: Answer;
  constructor(answer: Answer) {
    super("This answer is not stored");
    this.answer = answer;
  }
}

/** The app waits 20 seconds for an answer. */
const limits = { maxWait: 5_000, timeout: 12_000 };

/**
 * The timeout above can't stop a question the database is stuck on, so the database stops it.
 * The last one can start at 12 seconds, and 8 more is all the app waits for. A database that went
 * silent can't stop anything, so connectDatabase closes that connection.
 */
const longestQuestion = "8s";

/**
 * When we close a silent connection, the database may not hear of it and would keep the locks. This is
 * how long it waits for our next question before it lets go. By then the timeout above has passed.
 */
export const longestPause = "12s";

/** One transaction with a time limit. */
export function inTransaction<Result>(
  db: PrismaClient,
  work: (tx: Prisma.TransactionClient) => Promise<Result>,
): Promise<Result> {
  return db.$transaction(
    async (tx) => {
      await tx.$queryRaw`
        SELECT set_config('statement_timeout', ${longestQuestion}, true),
          set_config('idle_in_transaction_session_timeout', ${longestPause}, true)`;
      return work(tx);
    },
    { ...limits, isolationLevel: "ReadCommitted" },
  );
}

/** Saves changes and their answer together. Throw NotStored to undo them all and still answer. */
export async function saveTogether<Result>(
  db: PrismaClient,
  work: (tx: Prisma.TransactionClient) => Promise<Result>,
): Promise<Result | Answer> {
  try {
    return await inTransaction(db, work);
  } catch (error) {
    if (error instanceof NotStored) return error.answer;
    throw error;
  }
}

/** A refusal undoes the handler's changes, unless it came from refuseAndSave. */
export async function runChanges(
  tx: Prisma.TransactionClient,
  run: () => Promise<Answer>,
  checkResult: (result: unknown) => Answer,
): Promise<Answer> {
  await tx.$executeRaw`SAVEPOINT handler_changes`;
  const result = await run();
  const answer = checkResult(result);
  if (!answer.ok) {
    const keepsChanges = "keepChanges" in result && result.keepChanges === true;
    if (isPassing(answer)) {
      if (keepsChanges) throw new TypeError(`${answer.code} cannot keep its changes`);
      throw new NotStored(answer);
    }
    if (!keepsChanges) await tx.$executeRaw`ROLLBACK TO SAVEPOINT handler_changes`;
  }
  return answer;
}

type Asked = Pick<WriteRequest<unknown>, "name" | "person" | "requestId" | "sent">;

export function keyOf({ person, requestId }: Pick<Asked, "person" | "requestId">) {
  return { accountId: person.accountId, requestId };
}

/** What the row must hold for a repeat to be the same request. */
export function sameRequest(request: Asked) {
  return { ...keyOf(request), action: request.name, inputHash: hash(request.sent) };
}

/** The answer this request already has. "unfinished" while an outside service may still be at it. */
export async function findAnswer(
  from: Prisma.TransactionClient,
  request: Asked & Pick<WriteRequest<unknown>, "checkResult">,
): Promise<Answer | "unfinished" | null> {
  const row: ActionRequest | null = await from.actionRequest.findUnique({
    where: { accountId_requestId: keyOf(request) },
  });
  if (!row) return null;
  if (row.action === null) return refuse("taken_back");
  const { action, inputHash } = sameRequest(request);
  if (row.action !== action || row.inputHash !== inputHash) return refuse("bad_input");
  return row.answer === null ? "unfinished" : request.checkResult(row.answer);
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
