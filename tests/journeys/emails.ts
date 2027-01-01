// Reads the emails the server's stand-in would have sent, so a journey can open the link.
import { existsSync, readFileSync } from "node:fs";

import type { Email } from "../../server/src/services/slots.ts";

/** Every email so far, oldest first. */
export function emailsIn(file: string): Email[] {
  if (!existsSync(file)) return [];
  const lines = readFileSync(file, "utf8").trimEnd().split("\n");
  return lines.map((line) => JSON.parse(line) as Email);
}

/** The newest link sent to this address. What comes after its # proves that they opened it. */
export function newestLink(file: string, address: string): URL {
  const [link] = emailsIn(file)
    .filter(({ to }) => to === address)
    .map(({ text }) => /https?:\S+#\S+/.exec(text)?.[0])
    .filter((found) => found !== undefined)
    .slice(-1);
  // Never shows the emails here: a run's log is public.
  if (link === undefined) throw new Error("That address was never sent a link.");
  return new URL(link);
}
