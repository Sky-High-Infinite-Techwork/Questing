// Reads the texts the server's stand-in would have sent, so a journey can type the code.
import { existsSync, readFileSync } from "node:fs";

import type { Text } from "../../server/src/services/sms/texts.ts";

/** Every text so far, oldest first. */
export function textsIn(file: string): Text[] {
  if (!existsSync(file)) return [];
  const lines = readFileSync(file, "utf8").trimEnd().split("\n");
  return lines.map((line) => JSON.parse(line) as Text);
}

/** Every code texted so far, to keep them out of what a run shows. */
export function codesIn(file: string): string[] {
  return textsIn(file).map(({ code }) => code);
}

/** The phone is written like +13075550100. */
export function newestCode(file: string, phone: string): string {
  const text = textsIn(file)
    .filter((sent) => sent.phone === phone)
    .at(-1);
  if (!text) throw new Error("That phone was never texted.");
  return text.code;
}
