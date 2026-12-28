// Small things a section keeps for one person, such as a form they have not finished.
import type { z } from "zod";

import { type Database, isPhoneFull } from "./database";

const DAY = 24 * 60 * 60 * 1000;

/** "full" means the phone has no space left. Nothing changed unless it says "saved". */
export type KeepResult = "saved" | "full" | "failed";

/** Null when there is none, it is too old, or it no longer fits. */
export async function readKept<Value>(
  store: Pick<Database, "read">,
  name: string,
  schema: z.ZodType<Value>,
): Promise<Value | null> {
  const sql = "SELECT value FROM kept WHERE name = ? AND forget_at > ?";
  const [row] = await store.read(sql, name, Date.now());
  if (typeof row?.value !== "string") return null;
  const value = schema.safeParse(JSON.parse(row.value));
  return value.success ? value.data : null;
}

/** Null forgets it. It never rejects. */
export async function keep(
  store: Pick<Database, "write">,
  name: string,
  value: unknown,
  days: number,
): Promise<KeepResult> {
  try {
    await store.write(({ run }) =>
      value === null
        ? run("DELETE FROM kept WHERE name = ?", name)
        : run(
            "INSERT OR REPLACE INTO kept (name, value, forget_at) VALUES (?, ?, ?)",
            name,
            JSON.stringify(value),
            Date.now() + days * DAY,
          ),
    );
    return "saved";
  } catch (error) {
    return isPhoneFull(error) ? "full" : "failed";
  }
}

/** Reading already skips what is too old, so it is fine if this fails. */
export async function forgetOldKept(store: Pick<Database, "write">): Promise<void> {
  const sql = "DELETE FROM kept WHERE forget_at <= ?";
  await store.write(({ run }) => run(sql, Date.now())).catch(() => null);
}
