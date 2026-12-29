// Texting a code that was made, and what to say when it can't be sent or doesn't work.
import type { PrismaClient } from "../../prisma/generated/client.ts";
import type { Services } from "../services/slots.ts";
import type { NewCode } from "./codes.ts";

export const badCode = {
  wrong: {
    ok: false,
    code: "wrong_code",
    message: "That code isn’t right. Check it and try again.",
  },
  expired: {
    ok: false,
    code: "code_expired",
    message: "That code no longer works. Send a new one.",
  },
} as const;
export const tooManyTries = {
  ok: false,
  code: "too_many_tries",
  message: "Too many tries. Wait a bit and try again.",
} as const;
const textNotSent = {
  ok: false,
  code: "text_not_sent",
  message: "We couldn’t text you. Try again.",
} as const;

/** Texts the code, or answers why not. Null is a code that wasn't made, because there were too many. */
export async function sendCode(
  { db, sms }: { readonly db: PrismaClient; readonly sms: Services["sms"] },
  phone: string,
  made: NewCode | null,
) {
  if (!made) return tooManyTries;
  try {
    await sms.sendCode(phone, made.code);
  } catch {
    // The reason can hold the phone number, so it stays out of the log.
    console.error("A login code could not be texted");
    await db.loginCode.deleteMany({ where: { id: made.id } });
    return textNotSent;
  }
  return { ok: true, data: { expiresAt: made.expiresAt.toISOString() } } as const;
}
