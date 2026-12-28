// One encrypted database file. It is never opened without encryption, and never by an app that is
// older than what is saved in it.
import { openDatabaseAsync, type SQLiteBindValue, type SQLiteDatabase } from "expo-sqlite";

import { createInOrder } from "./in-order";

const FILE = "saved.db";

type Values = readonly SQLiteBindValue[];
/** Check each row before use. An older app may have written it. */
type Rows = Record<string, unknown>[];

interface Reader {
  readonly read: (sql: string, ...values: Values) => Promise<Rows>;
}

interface Writer extends Reader {
  readonly run: (sql: string, ...values: Values) => Promise<void>;
}

export interface Database extends Reader {
  /**
   * Saves everything the task does, or none of it. It is saved once this resolves, and not before.
   * Inside the task use only what it is given. Anything else waits for the task to end.
   */
  readonly write: <Result>(task: (inside: Writer) => Promise<Result>) => Promise<Result>;
  /** Waits for what was already asked. After this, every read and write is refused. */
  readonly close: () => Promise<void>;
}

/** What is saved was made by a newer app. Nothing was changed. */
export class OlderAppError extends Error {}

/** True when a save failed because the phone has no space left. */
export function isPhoneFull(error: unknown): boolean {
  return error instanceof Error && error.message.includes("database or disk is full");
}

/**
 * Opens the database in this folder, and makes both if they are missing. The key is 64 hex letters.
 * `steps` build the tables, oldest first. Only ever add to the end, because phones remember how many
 * they have done.
 */
export async function openDatabase(
  folder: string,
  key: string,
  steps: readonly string[],
): Promise<Database> {
  if (!/^[0-9a-f]{64}$/.test(key)) throw new Error("A database key must be 64 hex letters.");
  // Its own connection, so one that was given the wrong key is never handed out again.
  const file = await openDatabaseAsync(FILE, { useNewConnection: true }, folder);
  try {
    await unlock(file, key);
    await bringUpToDate(file, steps);
  } catch (error) {
    await file.closeAsync();
    throw error;
  }
  return oneAtATime(file);
}

async function unlock(file: SQLiteDatabase, key: string): Promise<void> {
  await file.execAsync(`PRAGMA key = "x'${key}'"`);
  // A build without encryption ignores the line above and would save everything in the open.
  const cipher = await file.getFirstAsync("PRAGMA cipher_version");
  if (cipher === null) throw new Error("This build can't encrypt what it saves.");
  // The first real read. It fails when the key is wrong.
  await file.getFirstAsync("SELECT count(*) FROM sqlite_master");
  // Saved means saved, even if the battery dies the next moment.
  await file.execAsync(
    "PRAGMA journal_mode = WAL; PRAGMA synchronous = FULL; PRAGMA fullfsync = ON;",
  );
}

async function bringUpToDate(file: SQLiteDatabase, steps: readonly string[]): Promise<void> {
  const row = await file.getFirstAsync<{ user_version: number }>("PRAGMA user_version");
  const done = row?.user_version ?? 0;
  if (done > steps.length) throw new OlderAppError("A newer app saved this.");
  if (done === steps.length) return;
  await wholeOrNothing(file, async () => {
    for (const step of steps.slice(done)) await file.execAsync(step);
    await file.execAsync(`PRAGMA user_version = ${String(steps.length)}`);
  });
}

async function wholeOrNothing<Result>(
  file: SQLiteDatabase,
  task: () => Promise<Result>,
): Promise<Result> {
  await file.execAsync("BEGIN");
  try {
    const result = await task();
    await file.execAsync("COMMIT");
    return result;
  } catch (error) {
    // A full phone already undid it, and then there is nothing left to roll back.
    await file.execAsync("ROLLBACK").catch(() => null);
    throw error;
  }
}

/** One thing at a time, so a read never sees a save that is only half done. */
function oneAtATime(file: SQLiteDatabase): Database {
  const inOrder = createInOrder();
  let isClosed = false;

  const next: typeof inOrder = (task) =>
    isClosed ? Promise.reject(new Error("What was saved here is closed.")) : inOrder(task);

  const read: Reader["read"] = (sql, ...values) => file.getAllAsync(sql, [...values]);
  const run: Writer["run"] = async (sql, ...values) => {
    await file.runAsync(sql, [...values]);
  };

  return {
    read: (sql, ...values) => next(() => read(sql, ...values)),
    write: (task) => next(() => wholeOrNothing(file, () => task({ read, run }))),
    close: () => {
      const closing = next(() => file.closeAsync());
      isClosed = true;
      return closing;
    },
  };
}
