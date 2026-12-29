// The answers saved on this phone, in one person's database, and how long they stay.
import { contracts, type ActionName } from "../actions/contracts";
import type { Store } from "../store/people-store";
import { savedLimits } from "./reads";

type Saved = Pick<Store, "read" | "write">;

const DAY = 24 * 60 * 60 * 1000;
const MEGABYTE = 1024 * 1024;
/** For all answers without their own space. */
const SHARED_MEGABYTES = 50;

/** An answer this phone may save, and the input it was asked with, as `inputText` writes it. */
interface Question {
  readonly name: ActionName;
  readonly input: string;
}

/** The same input always gives the same text, whatever order a screen wrote it in. */
export function inputText(name: ActionName, input: unknown): string {
  const tidied = contracts[name].input.safeParse(input);
  return JSON.stringify(tidied.success ? tidied.data : input);
}

/** Null when there is none, it is too old, or it no longer fits the contract. */
export async function readAnswer(
  store: Saved,
  { name, input }: Question,
): Promise<{ data: unknown; savedAt: Date } | null> {
  const limits = savedLimits.get(name);
  if (!limits) return null;
  const [row] = await store.read(
    "SELECT value, saved_at FROM answers WHERE name = ? AND input = ? AND opened_at > ?",
    name,
    input,
    Date.now() - limits.days * DAY,
  );
  if (typeof row?.value !== "string") return null;
  const data = contracts[name].output.safeParse(JSON.parse(row.value));
  return data.success ? { data: data.data, savedAt: new Date(Number(row.saved_at)) } : null;
}

/** Saves it over the one before, then makes room. False when it isn't saved. It never rejects. */
export async function saveAnswer(
  store: Saved,
  { name, input }: Question,
  { data, savedAt, openedAt }: { data: unknown; savedAt: Date; openedAt: number },
): Promise<boolean> {
  const limits = savedLimits.get(name);
  if (!limits) return false;
  const value = JSON.stringify(data);
  const sharing = [...savedLimits].filter(([, { megabytes }]) => megabytes === undefined);
  const names = limits.megabytes === undefined ? sharing.map(([other]) => other) : [name];
  return worked(
    store.write(async ({ run }) => {
      await run(
        `INSERT INTO answers (name, input, saved_at, opened_at, size, value)
        VALUES (?, ?, ?, ?, length(CAST(? AS BLOB)), ?)
        ON CONFLICT (name, input) DO UPDATE SET saved_at = excluded.saved_at,
          opened_at = max(opened_at, excluded.opened_at), size = excluded.size,
          value = excluded.value`,
        name,
        input,
        savedAt.getTime(),
        openedAt,
        value,
        value,
      );
      // Adds up from the last one opened, and deletes from where they no longer fit.
      await run(
        `DELETE FROM answers WHERE rowid IN (
          SELECT id FROM (
            SELECT rowid AS id, sum(size) OVER (ORDER BY opened_at DESC, rowid DESC) AS total
            FROM answers WHERE name IN (SELECT value FROM json_each(?))
          ) WHERE total > ?
        )`,
        JSON.stringify(names),
        (limits.megabytes ?? SHARED_MEGABYTES) * MEGABYTE,
      );
    }),
  );
}

/** It never rejects. If it fails, the answer may go sooner than it should. */
export async function markOpened(store: Saved, { name, input }: Question): Promise<void> {
  if (!savedLimits.has(name)) return;
  const sql = "UPDATE answers SET opened_at = ? WHERE name = ? AND input = ?";
  await worked(store.write(({ run }) => run(sql, Date.now(), name, input)));
}

/** False when it may still be here. It never rejects. */
export function forgetAnswer(store: Saved, { name, input }: Question): Promise<boolean> {
  const sql = "DELETE FROM answers WHERE name = ? AND input = ?";
  return worked(store.write(({ run }) => run(sql, name, input)));
}

/** The inputs of every saved answer of this read, the last one opened first. */
export async function savedInputs(store: Saved, name: ActionName): Promise<string[]> {
  const sql = "SELECT input FROM answers WHERE name = ? ORDER BY opened_at DESC";
  return (await store.read(sql, name)).map(({ input }) => String(input));
}

/** Also forgets reads that a newer app no longer saves. It never rejects. */
export async function forgetOldAnswers(store: Saved): Promise<void> {
  const listed = JSON.stringify([...savedLimits.keys()]);
  await worked(
    store.write(async ({ run }) => {
      await run("DELETE FROM answers WHERE name NOT IN (SELECT value FROM json_each(?))", listed);
      for (const [name, { days }] of savedLimits) {
        const oldest = Date.now() - days * DAY;
        await run("DELETE FROM answers WHERE name = ? AND opened_at <= ?", name, oldest);
      }
    }),
  );
}

const worked = (saving: Promise<void>): Promise<boolean> =>
  saving.then(
    () => true,
    () => false,
  );
