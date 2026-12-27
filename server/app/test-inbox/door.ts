// Who may open the test site's inbox: the password, the lock after wrong tries, and the pass that
// keeps a browser in for a day.
import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { isIPv6 } from "node:net";

import type { Database } from "./inbox.ts";

/** "__Host-" makes browsers take it only over HTTPS, and only from this exact site. */
export const passCookie = "__Host-test-inbox";
export const passSeconds = 24 * 60 * 60;

const triesBeforeLock = 5;

/**
 * Checks one try. After 5 wrong ones in a row, that visitor is locked out for 15 minutes, even with the
 * right password. Others are not. Tries count together while each comes within 15 minutes of the last.
 */
export async function tryPassword(
  db: Database,
  { password, typed, address }: { password: string; typed: string; address: string | null },
): Promise<"open" | "wrong" | "locked"> {
  const visitor = sign(password, `visitor ${wholeAddress(address)}`);
  return db.$transaction(async (tx) => {
    // One try at a time for each visitor, so many at once can't slip past the count.
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${visitor}, 0))`;
    await tx.$executeRaw`DELETE FROM test_site.wrong_tries WHERE last_at < now() - interval '15 minutes'`;
    const [wrong] = await tx.$queryRaw<{ tries: number }[]>`
      SELECT tries FROM test_site.wrong_tries WHERE visitor = ${visitor}`;
    if (wrong && wrong.tries >= triesBeforeLock) return "locked";

    if (isSame(typed, password)) {
      await tx.$executeRaw`DELETE FROM test_site.wrong_tries WHERE visitor = ${visitor}`;
      return "open";
    }
    await tx.$executeRaw`
      INSERT INTO test_site.wrong_tries (visitor, tries) VALUES (${visitor}, 1)
      ON CONFLICT (visitor) DO UPDATE SET tries = wrong_tries.tries + 1, last_at = now()`;
    return (wrong?.tries ?? 0) + 1 >= triesBeforeLock ? "locked" : "wrong";
  });
}

/** A new password ends every pass, because the password signs them. */
export function makePass(password: string, now: Date): string {
  const ends = String(now.getTime() + passSeconds * 1000);
  return `${ends}.${sign(password, `pass ${ends}`)}`;
}

export function isGoodPass(password: string, pass: string | undefined, now: Date): boolean {
  const [ends = "", signature = ""] = pass?.split(".") ?? [];
  return isSame(signature, sign(password, `pass ${ends}`)) && Number(ends) > now.getTime();
}

/** One home or phone often has a whole block of IPv6 addresses, so the block counts as one visitor. */
function wholeAddress(address: string | null): string {
  if (!address) return "unknown";
  if (!isIPv6(address)) return address;
  const [start = "", end = ""] = address.toLowerCase().split("::");
  const [first, last] = [start, end].map((part) => (part ? part.split(":") : []));
  const zeros = Array<string>(8 - (first?.length ?? 0) - (last?.length ?? 0)).fill("0");
  return [...(first ?? []), ...zeros, ...(last ?? [])]
    .slice(0, 4)
    .map((group) => parseInt(group, 16).toString(16))
    .join(":");
}

function sign(password: string, words: string): string {
  return createHmac("sha256", password).update(words).digest("base64url");
}

/** Takes as long for a wrong guess as for the right one, so the time gives nothing away. */
function isSame(a: string, b: string): boolean {
  const hash = (text: string) => createHash("sha256").update(text).digest();
  return timingSafeEqual(hash(a), hash(b));
}
