// The 6-digit codes texted to a phone: making them, limiting them and checking them.
import { randomInt, randomUUID, scrypt, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";

import type { Prisma, PrismaClient } from "../../prisma/generated/client.ts";
import { inTransaction } from "../actions/repeat/request.ts";

const minute = 60_000;
const hour = 60 * minute;
const day = 24 * hour;

const lifetime = 10 * minute;
/** A code still works this long after its first use, in case the answer never reached the phone. */
const repeatTime = 2 * minute;
const triesPerCode = 5;
const codesPerHour = 5;
const codesPerDay = 10;

type Transaction = Prisma.TransactionClient;

export interface NewCode {
  readonly id: string;
  readonly code: string;
  readonly expiresAt: Date;
}

/**
 * Runs work about one phone number, one at a time. Requests that arrive together can then not slip
 * past a limit or make two accounts. A result is saved. A thrown error undoes everything.
 */
export function takeTurn<T>(
  db: PrismaClient,
  phone: string,
  work: (tx: Transaction) => Promise<T>,
): Promise<T> {
  return takeTurns(db, [phone], work);
}

/** Always in the same order, so two people who swap numbers can't wait for each other forever. */
function takeTurns<T>(
  db: PrismaClient,
  phones: string[],
  work: (tx: Transaction) => Promise<T>,
): Promise<T> {
  return inTransaction(db, async (tx) => {
    for (const phone of [...new Set(phones)].sort()) {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${phone}, 0))`;
    }
    return work(tx);
  });
}

/**
 * Takes the turn of the number this account has now, and of another number if one is given. The
 * account's number can't change during the work. Null when the account has been deleted.
 */
export async function takeAccountTurn<T>(
  db: PrismaClient,
  accountId: string,
  work: (tx: Transaction, phone: string) => Promise<T>,
  otherPhone?: string,
): Promise<T | null> {
  const findPhone = async (from: Transaction) =>
    (await from.profile.findUnique({ where: { accountId }, select: { phone: true } }))?.phone;
  for (;;) {
    const phone = await findPhone(db);
    if (phone === undefined) return null;
    const phones = otherPhone === undefined ? [phone] : [phone, otherPhone];
    const turn = await takeTurns(db, phones, async (tx) =>
      (await findPhone(tx)) === phone ? { result: await work(tx, phone) } : null,
    );
    if (turn) return turn.result;
    // The number changed while this waited, so it waits for the new one.
  }
}

/** Deletes codes that no longer count toward a limit, so no number is kept longer than needed. */
export async function deleteOldCodes(db: PrismaClient, now: Date): Promise<void> {
  await db.loginCode.deleteMany({ where: { createdAt: { lte: before(now, day) } } });
}

/**
 * Null when this phone has had too many codes of any kind. Call it in the phone's turn. With an
 * account, the code only moves that account to this phone. One account then can't get more codes
 * than one phone can, however many numbers it tries, so call it in the account's turn too.
 */
export async function makeCode(
  tx: Transaction,
  phone: string,
  now: Date,
  accountId: string | null = null,
): Promise<NewCode | null> {
  const isOverLimit = async (whose: { phone: string } | { accountId: string }) => {
    const recent = await tx.loginCode.findMany({
      where: { ...whose, createdAt: { gt: before(now, day) } },
      select: { createdAt: true },
    });
    const inLastHour = recent.filter(({ createdAt }) => createdAt > before(now, hour));
    return recent.length >= codesPerDay || inLastHour.length >= codesPerHour;
  };
  if (await isOverLimit({ phone })) return null;
  if (accountId !== null && (await isOverLimit({ accountId }))) return null;

  const id = randomUUID();
  const code = String(randomInt(1_000_000)).padStart(6, "0");
  const expiresAt = new Date(now.getTime() + lifetime);
  const codeHash = (await hash(code, id)).toString("base64");
  await tx.loginCode.create({
    data: { id, phone, accountId, codeHash, expiresAt, createdAt: now },
  });
  return { id, code, expiresAt };
}

/**
 * Checks a code against the newest one for this phone, and counts a wrong try. Call it in
 * the phone's turn, and do not throw on a wrong code, or the try is not counted. A code for signing
 * in never changes a number, and a code for moving an account to this phone does nothing else.
 */
export async function checkCode(
  tx: Transaction,
  phone: string,
  code: string,
  now: Date,
  accountId: string | null = null,
): Promise<"right" | "wrong" | "expired"> {
  const newest = await tx.loginCode.findFirst({
    where: { phone, accountId },
    orderBy: { createdAt: "desc" },
  });
  if (!newest || newest.expiresAt <= now || newest.attempts >= triesPerCode) return "expired";

  const { id, codeHash } = newest;
  if (!timingSafeEqual(await hash(code, id), Buffer.from(codeHash, "base64"))) {
    await tx.loginCode.update({ where: { id }, data: { attempts: { increment: 1 } } });
    return "wrong";
  }
  const lastRepeat = new Date(now.getTime() + repeatTime);
  // Only ever sooner, so repeating a code cannot keep it alive.
  if (lastRepeat < newest.expiresAt) {
    await tx.loginCode.update({ where: { id }, data: { expiresAt: lastRepeat } });
  }
  return "right";
}

function before(now: Date, milliseconds: number): Date {
  return new Date(now.getTime() - milliseconds);
}

const slowHash = promisify<string, string, number, Buffer>(scrypt);

/** Slow on purpose: there are only a million codes, so a fast hash could be undone by trying them all. */
function hash(code: string, salt: string): Promise<Buffer> {
  return slowHash(code, salt, 32);
}
