// The test site's inbox: the codes its stand-in services were asked to send, kept for an hour.
import type { connectDatabase } from "../../prisma/client.ts";
import type { DeliverText } from "../../src/services/sms/texts.ts";
import { inboxPassword, type Settings } from "../../deploy/test/check-site.ts";

export type Database = ReturnType<typeof connectDatabase>;

interface Message {
  readonly id: string;
  readonly sentTo: string;
  readonly words: string;
  readonly sentAt: Date;
}

/** 555-0100 to 555-0199 in any area code. They are kept for made-up people, so no one owns one. */
const madeUpNumber = /^\+1\d{3}55501\d{2}$/;

/**
 * Where a test site's texts go: pass it to `chooseTexts`. There is none without an inbox, or when a
 * journey reads the texts from a file instead.
 */
export function deliverToInbox(settings: Settings, db: Database): DeliverText | undefined {
  if (!inboxPassword(settings) || settings.QUESTING_TEXTS_FILE) return undefined;
  return async (text) => {
    const { phone } = text;
    // Throwing means the text failed, so a real person's number is never kept.
    if (!madeUpNumber.test(phone)) throw new Error("The test site only texts made-up numbers");
    await deleteOld(db);
    const words = "code" in text ? text.code : text.words;
    await db.$executeRaw`INSERT INTO test_site.messages (sent_to, words) VALUES (${phone}, ${words})`;
  };
}

/** The last hour, newest first. */
export async function readInbox(db: Database): Promise<Message[]> {
  await deleteOld(db);
  return db.$queryRaw<Message[]>`
    SELECT id::text, sent_to AS "sentTo", words, sent_at AS "sentAt" FROM test_site.messages
    ORDER BY messages.id DESC`;
}

async function deleteOld(db: Database): Promise<void> {
  await db.$executeRaw`DELETE FROM test_site.messages WHERE sent_at < now() - interval '1 hour'`;
}
