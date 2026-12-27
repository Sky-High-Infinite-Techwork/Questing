// Runs a write that also calls an outside service, such as a card hold. No transaction can hold the
// service, so the request is saved first, and a repeat goes on from wherever the last run stopped.
import { randomUUID } from "node:crypto";

import type { Action, ActionResult } from "@questing/shared/action";

import { type ActionRequest, Prisma, type PrismaClient } from "../../../prisma/generated/client.ts";
import type { WriteOutsideHandler } from "../handlers.ts";
import { refuse } from "../refuse.ts";
import {
  findAnswer,
  isPassing,
  keyOf,
  NotStored,
  runChanges,
  sameRequest,
  saveTogether,
  type WriteRequest,
} from "./request.ts";

interface OutsideRequest extends WriteRequest<WriteOutsideHandler<Action>> {
  readonly clock: () => Date;
}

/** What the row's input column holds until the request is answered. */
interface Unfinished {
  readonly sent: unknown;
  readonly undoing?: Undoing;
}

/** Save refused after the service said yes. From here on, the only way is to undo it. */
interface Undoing {
  readonly refusal: ActionResult<Action>;
  readonly reference: string;
}

/**
 * One run at a time works on a request. If it dies, the next may go on after this long. Two can
 * overlap when a server's clock is this far ahead. That's safe, because the service does one thing
 * for each key.
 */
const leaseMs = 60_000;

/** Stripe forgets a key after 24 hours. Past this, a repeated call could hold the money twice. */
const keyTrustedMs = 23 * 60 * 60 * 1000;

/** A service can keep repeating its own error for a key, so then it is asked what it really did. */
const unclearBeforeAsking = 3;

const stillRunning = refuse("still_running");

export async function runOutside(
  db: PrismaClient,
  request: OutsideRequest,
): Promise<ActionResult<Action>> {
  const { handler, input, sent, requestId, happenedAt, arrivedAt, checkResult, clock } = request;
  const person = { accountId: request.person.accountId };
  const leaseId = randomUUID();
  const mine = { ...keyOf(request), leaseId };

  const earlier = await findAnswer(db, request);
  if (earlier && earlier !== "unfinished") return earlier;
  if (!earlier) {
    const early = await handler.before?.(input, person);
    const refusal = early ? checkResult(early) : null;
    if (refusal && isPassing(refusal)) return refusal;
    // The lease starts out ended. Taking it is one step below, for the first run and for repeats.
    const start = refusal
      ? { answer: refusal as Prisma.InputJsonObject }
      : { input: { sent } as Prisma.InputJsonObject, leaseId, leaseUntil: clock() };
    const { count } = await db.actionRequest.createMany({
      data: [{ ...sameRequest(request), ...start, happenedAt, createdAt: arrivedAt }],
      skipDuplicates: true,
    });
    if (count === 1 && refusal) return refusal;
  }

  // Finds nothing when another run has it, or when it was answered just now. The app asks again.
  const [row] = await db.actionRequest.updateManyAndReturn({
    where: { ...sameRequest(request), leaseUntil: { lte: clock() } },
    data: lease(),
  });
  if (!row) return stillRunning;

  try {
    const answer = await goOn(row);
    if (isPassing(answer)) await letGo();
    return answer;
  } catch (error) {
    await letGo().catch(() => undefined); // The lease ends by itself.
    throw error;
  }

  function lease() {
    return { leaseId, leaseUntil: new Date(clock().getTime() + leaseMs) };
  }

  /** Lets a repeat go on at once. Changes nothing when another run has the lease. */
  async function letGo() {
    await db.actionRequest.updateMany({
      where: mine,
      data: { leaseUntil: clock(), unclearAnswers: { increment: 1 } },
    });
  }

  async function goOn(row: ActionRequest): Promise<ActionResult<Action>> {
    const { undoing } = row.input as unknown as Unfinished;
    const next = undoing ?? (await callAndSave(row));
    if ("ok" in next) return next;
    if ((await handler.undo(next.reference)) === "unclear") return stillRunning;
    const refusal = checkResult(next.refusal);
    const { count } = await db.actionRequest.updateMany({ where: mine, data: finished(refusal) });
    return count === 1 ? refusal : stillRunning;
  }

  async function callAndSave({
    createdAt,
    happenedAt: firstHappenedAt,
    unclearAnswers,
  }: ActionRequest): Promise<ActionResult<Action> | Undoing> {
    const answer = await handler.call(input, person, {
      key: `${person.accountId}/${requestId}`,
      askFirst:
        unclearAnswers >= unclearBeforeAsking ||
        clock().getTime() - createdAt.getTime() > keyTrustedMs,
    });
    if (answer.said === "unclear") return stillRunning;
    return saveTogether(db, async (tx) => {
      // Also locks the row, so no other run can take the lease before this is saved.
      const { count } = await tx.actionRequest.updateMany({ where: mine, data: lease() });
      if (count === 0) throw new NotStored(stillRunning);
      // The first try's times, together. A repeat can come with another time from the phone.
      const tools = {
        tx,
        requestId,
        happenedAt: firstHappenedAt ?? happenedAt,
        arrivedAt: createdAt,
      };
      const result = await runChanges(
        tx,
        () => handler.save(input, person, answer, tools),
        checkResult,
      );
      if (result.ok || answer.said === "no") {
        await tx.actionRequest.updateMany({ where: mine, data: finished(result) });
        return result;
      }
      const undoing: Undoing = { refusal: result, reference: answer.reference };
      const left = { sent, undoing } as unknown as Prisma.InputJsonObject;
      await tx.actionRequest.updateMany({ where: mine, data: { input: left } });
      return undoing;
    });
  }
}

/** An answered row keeps no input and no lease. */
function finished(answer: ActionResult<Action>) {
  return {
    answer: answer as Prisma.InputJsonObject,
    input: Prisma.DbNull,
    leaseId: null,
    leaseUntil: null,
  };
}
