// Signed-in phones: starting a session, and finding whose session a request carries.
import { createHash, randomBytes } from "node:crypto";

import type { Prisma, PrismaClient } from "../../prisma/generated/client.ts";
import type { FindPerson } from "../actions/handlers.ts";

const day = 24 * 60 * 60_000;
const longestUnused = 90 * day;

/** The token goes to the phone once. Only its hash is stored, so the database cannot sign anyone in. */
export async function startSession(
  tx: Prisma.TransactionClient,
  accountId: string,
  now: Date,
): Promise<{ accountId: string; sessionToken: string }> {
  const sessionToken = randomBytes(32).toString("base64url");
  await tx.session.create({
    data: { accountId, tokenHash: hash(sessionToken), createdAt: now, lastUsedAt: now },
  });
  return { accountId, sessionToken };
}

/** A session ends when it is signed out, goes unused for 90 days, or its account is deleted. */
export function createFindPerson(db: PrismaClient, clock: () => Date): FindPerson {
  return async (sessionToken) => {
    const now = clock();
    const session = await db.session.findFirst({
      where: {
        tokenHash: hash(sessionToken),
        lastUsedAt: { gt: new Date(now.getTime() - longestUnused) },
        account: { deletedAt: null },
      },
    });
    if (!session) return null;
    // Once a day is close enough, and saves a write on every request.
    if (now.getTime() - session.lastUsedAt.getTime() >= day) {
      // The phone may sign out at this same moment, so the row can be gone.
      await db.session.updateMany({ where: { id: session.id }, data: { lastUsedAt: now } });
    }
    return { accountId: session.accountId, sessionId: session.id };
  };
}

/** The token is long and random, so a fast hash is safe here. */
function hash(sessionToken: string): string {
  return createHash("sha256").update(sessionToken).digest("base64");
}
