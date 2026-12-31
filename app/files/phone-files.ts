// The photos in one person's folder: the ones they made, until the server has accepted what they
// belong to, and copies of ones they opened, so those show with no signal. Each has a row and a file.
// The file is written before its row and deleted after it, except one the server said no to: its file
// goes first, so it can't show again even if the row stays. A row with no file counts as no photo, and
// `tidyFiles` clears what a failure or a dead battery left behind.
//
// The rows are encrypted. The photos are not, because an image on a screen needs a plain file. The
// phone keeps other apps out of this folder, and deleting is the only control we add: the whole
// folder goes with the person's saved things, and one copy goes when the server says no.
import { randomUUID } from "expo-crypto";
import { Directory, File, Paths } from "expo-file-system";
import { z } from "zod";

import type { Database } from "../store/database";
import type { Store } from "../store/people-store";

const DAY = 24 * 60 * 60 * 1000;
const MEGABYTE = 1024 * 1024;
/** For the copies that can be loaded again. Photos that wait to be sent are never counted or deleted. */
const COPIES_MEGABYTES = 300;

export type FileStore = Pick<Store, "folder" | "read" | "write">;

export interface PhoneFile {
  /** Its name on this phone. What waits in the outbox uses this until the file was sent. */
  readonly id: string;
  /** The server's name for it. Null until it was sent. */
  readonly fileId: string | null;
  /** Its owner made it here, and as far as this phone knows, nothing that uses it was accepted yet. */
  readonly isWaiting: boolean;
  readonly size: number;
}

const rowSchema = z
  .object({
    id: z.string(),
    file_id: z.string().nullable(),
    is_waiting: z.number(),
    size: z.number(),
  })
  .transform((row): PhoneFile => ({
    id: row.id,
    fileId: row.file_id,
    isWaiting: row.is_waiting === 1,
    size: row.size,
  }));

type AddResult = { ok: true; id: string } | { ok: false; why: "full" | "failed" };

const folderOf = ({ folder }: Pick<Store, "folder">) => new Directory(folder, "files");

/** The name ends in .jpg because the iPhone shows a picture only when it can tell its kind. */
export function onDisk(store: Pick<Store, "folder">, id: string): File {
  // The id becomes part of a path, so it must not be able to point anywhere else.
  if (!/^[\w-]+$/.test(id)) throw new Error("That is not a file id.");
  return new File(folderOf(store), `${id}.jpg`);
}

/** Keeps a clean photo until it is sent. Never rejects. */
export async function addPhoto(store: FileStore, content: Uint8Array): Promise<AddResult> {
  const id = randomUUID();
  try {
    makeFolder(store);
    await onDisk(store, id).write(content);
    await addRow(store, { id, fileId: null, isWaiting: true, size: content.length });
    return { ok: true, id };
  } catch {
    deleteFromDisk(store, [id]);
    return { ok: false, why: isNearlyFull() ? "full" : "failed" };
  }
}

/** Less room than the largest photo needs. */
export const isNearlyFull = () => Paths.availableDiskSpace < 25 * MEGABYTE;

/** For a copy that `onDisk(store, fileId)` holds already. Older copies go when it doesn't fit. */
export async function addCopy(store: FileStore, fileId: string): Promise<void> {
  const { size } = onDisk(store, fileId);
  await addRow(store, { id: fileId, fileId, isWaiting: false, size });
  await makeRoom(store);
}

export function makeFolder(store: Pick<Store, "folder">): void {
  folderOf(store).create({ idempotent: true, intermediates: true });
}

function addRow(store: FileStore, { id, fileId, isWaiting, size }: PhoneFile): Promise<void> {
  return store.write(({ run }) =>
    run(
      `INSERT OR REPLACE INTO files (id, file_id, is_waiting, size, opened_at)
      VALUES (?, ?, ?, ?, ?)`,
      id,
      fileId,
      Number(isWaiting),
      size,
      Date.now(),
    ),
  );
}

/** By its name here or on the server. */
export async function findFile(store: FileStore, id: string): Promise<PhoneFile | null> {
  const files = await select(store, "id = ? OR file_id = ?", id, id);
  return files.find((file) => onDisk(store, file.id).exists) ?? null;
}

/** The ones that this input uses and that still go by their name on this phone. */
export function filesToSend(store: FileStore, input: unknown): Promise<PhoneFile[]> {
  return select(store, "instr(?, id) > 0 AND id IS NOT file_id", JSON.stringify(input));
}

export async function markSent(store: FileStore, id: string, fileId: string): Promise<void> {
  await store.write(({ run }) => run("UPDATE files SET file_id = ? WHERE id = ?", fileId, id));
}

export async function markOpened(store: FileStore, id: string): Promise<void> {
  await store.write(({ run }) =>
    run("UPDATE files SET opened_at = ? WHERE id = ?", Date.now(), id),
  );
}

/** The text in the ? uses the file, by either of its names. */
const isIn = "(instr(?, id) > 0 OR (file_id IS NOT NULL AND instr(?, file_id) > 0))";
const namedIn = (column: string) =>
  `(instr(${column}, files.id) > 0 OR (file_id IS NOT NULL AND instr(${column}, file_id) > 0))`;
/** Something that waits to be sent, or a form that isn't finished, still needs it. */
const isNeeded = `(EXISTS (SELECT 1 FROM outbox WHERE stage != 'done' AND ${namedIn("input")})
  OR EXISTS (SELECT 1 FROM kept WHERE ${namedIn("value")}))`;

/**
 * The server hasn't accepted anything that uses it. A thing in the outbox is "done" before its photos
 * are marked as copies, and that second save can fail, so both are asked. Always use this, never the
 * column alone.
 */
const isWaiting = `(is_waiting = 1
  AND NOT EXISTS (SELECT 1 FROM outbox WHERE stage = 'done' AND ${namedIn("input")}))`;

/**
 * The server accepted this input, so its photos are now copies like any other. One that a form or
 * another thing still uses is too. It only stays when room runs out.
 */
export async function keepAsCopies(store: FileStore, input: unknown): Promise<void> {
  const text = JSON.stringify(input);
  await store.write(({ run }) => run(`UPDATE files SET is_waiting = 0 WHERE ${isIn}`, text, text));
  await makeRoom(store);
}

/** The person removed or changed what used them, and they were never accepted. */
export function deleteUnneeded(store: FileStore, input: unknown): Promise<void> {
  const text = JSON.stringify(input);
  return deleteWhere(store, `${isWaiting} AND ${isIn} AND NOT ${isNeeded}`, text, text);
}

/** The server said this person may not see it. Without its file it is gone, even if its row stays. */
export function deleteDenied(store: FileStore, id: string): Promise<void> {
  deleteFromDisk(store, [id]);
  return deleteWhere(store, "id = ?", id);
}

/** Adds up from the last one opened, and deletes from where they no longer fit. */
function makeRoom(store: FileStore): Promise<void> {
  const copies = `NOT ${isWaiting} AND NOT ${isNeeded}`;
  return deleteWhere(
    store,
    `id IN (SELECT id FROM (
      SELECT id, sum(size) OVER (ORDER BY opened_at DESC, id) AS total FROM files WHERE ${copies}
    ) WHERE total > ?)`,
    COPIES_MEGABYTES * MEGABYTE,
  );
}

/** Call it when the store opens, before anything adds a photo. */
export async function tidyFiles(store: FileStore): Promise<void> {
  // A day, so nothing that a screen is still working with can go.
  const forgotten = `${isWaiting} AND opened_at < ? AND NOT ${isNeeded}`;
  await deleteWhere(store, forgotten, Date.now() - DAY);
  // Their files are gone, so they would only take up room that other copies could use.
  for (const { id } of await select(store, `NOT ${isWaiting}`)) {
    if (!onDisk(store, id).exists) await deleteWhere(store, "id = ?", id);
  }
  const known = new Set((await select(store, "true")).map(({ id }) => `${id}.jpg`));
  const folder = folderOf(store);
  if (!folder.exists) return;
  for (const entry of folder.list()) if (!known.has(entry.name)) entry.delete();
}

async function deleteWhere(
  store: FileStore,
  where: string,
  ...values: (string | number)[]
): Promise<void> {
  const ids = await store.write(async ({ read, run }) => {
    const files = await select({ read }, where, ...values);
    for (const { id } of files) await run("DELETE FROM files WHERE id = ?", id);
    return files.map(({ id }) => id);
  });
  deleteFromDisk(store, ids);
}

/** What can't be deleted now goes at the next start. */
function deleteFromDisk(store: Pick<Store, "folder">, ids: readonly string[]): void {
  for (const id of ids) {
    const file = onDisk(store, id);
    try {
      if (file.exists) file.delete();
    } catch {
      // Once its row is gone, tidyFiles finds it.
    }
  }
}

async function select(
  { read }: Pick<Database, "read">,
  where: string,
  ...values: (string | number)[]
): Promise<PhoneFile[]> {
  const rows = await read(
    `SELECT id, file_id, size, ${isWaiting} AS is_waiting FROM files WHERE ${where}`,
    ...values,
  );
  return rows.map((row) => rowSchema.parse(row));
}
