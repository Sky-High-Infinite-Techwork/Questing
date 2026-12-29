// Signed-in phones: starting a session, and finding whose session a request carries.
import { createHash, randomBytes } from "node:crypto";

import type { Prisma, PrismaClient } from "../../prisma/generated/client.ts";
import type { FindPerson } from "../actions/handlers.ts";

const day = 24 * 60 * 60_000;
const longestUnused = 90 * day;

/**
 * The token and the end key go to the phone once. Only their hashes are stored, so the database
 * cannot sign anyone in or out. The end key can end this session and do nothing else.
 */
export async function startSession(
  tx: Prisma.TransactionClient,
  accountId: string,
  now: Date,
): Promise<{ accountId: string; sessionToken: string; endKey: string }> {
  const sessionToken = makeSecret();
  const endKey = makeSecret();
  await tx.session.create({
    data: {
      accountId,
      tokenHash: hashSecret(sessionToken),
      endKeyHash: hashSecret(endKey),
      createdAt: now,
      lastUsedAt: now,
    },
  });
  return { accountId, sessionToken, endKey };
}

/** A session ends when it is signed out, goes unused for 90 days, or its account is deleted. */
export function createFindPerson(db: PrismaClient, clock: () => Date): FindPerson {
  return async (sessionToken) => {
    const now = clock();
    const session = await db.session.findFirst({
      where: {
        tokenHash: hashSecret(sessionToken),
        lastUsedAt: { gt: new Date(now.getTime() - longestUnused) },
        account: { deletedAt: null },
      },
      include: {
        account: {
          select: { standings: { where: { endedAt: null, closedAt: { not: null } }, take: 1 } },
        },
      },
    });
    if (!session) return null;
    // Once a day is close enough, and saves a write on every request.
    if (now.getTime() - session.lastUsedAt.getTime() >= day) {
      // The phone may sign out at this same moment, so the row can be gone.
      await db.session.updateMany({ where: { id: session.id }, data: { lastUsedAt: now } });
    }
    return {
      accountId: session.accountId,
      sessionId: session.id,
      ...(session.account.standings.length > 0 && { isClosed: true }),
    };
  };
}

/** Too long to guess. Only its hash is ever stored. */
export function makeSecret(): string {
  return randomBytes(32).toString("base64url");
}

/** For what makeSecret makes, and nothing a person picks. Those are long and random, so a fast hash is safe here. */
export function hashSecret(secret: string): string {
  return createHash("sha256").update(secret).digest("base64");
}
