// Each person's saved things on this phone: one folder with one encrypted database, for one account.
// Nobody else who signs in here can open it, or tell that it exists.
import { getRandomBytesAsync } from "expo-crypto";
import { Directory, Paths } from "expo-file-system";

import { type Database, OlderAppError, openDatabase } from "./database";
import { createInOrder } from "./in-order";
import { forgetOldKept } from "./kept";
import { DamagedKeysError, type People, type Person, readPeople, writePeople } from "./phone-keys";
import { steps } from "./tables";

const DAY = 24 * 60 * 60 * 1000;
const LONGEST_LOCK = 30 * DAY;
const nobody: Person = { key: null, lockedAt: null, neverSent: 0 };

export interface Store extends Omit<Database, "close"> {
  readonly accountId: string;
  /** Holds the database. Files waiting to send go in here too, so they are deleted with it. */
  readonly folder: Directory;
}

type Opened =
  /** `neverSent` things were deleted while they were away. Tell them, then call `toldThem`. */
  | { ok: true; store: Store; neverSent: number }
  | { ok: false; why: "older app" | "shut"; cause: unknown };

export interface PeopleStore {
  /**
   * Call once when the app starts, before `open`. Deletes what no key opens, keys that open nothing,
   * and what has been locked for 30 days. It never rejects.
   */
  readonly tidy: (signedIn: string | null) => Promise<void>;
  /** Opens this person's things, and locks anyone else's. It never rejects. */
  readonly open: (accountId: string) => Promise<Opened>;
  /** The server ended the sign-in. Nothing can be read until they sign in again. Never rejects. */
  readonly lock: () => Promise<void>;
  /** They signed out, deleted their account, or chose Start fresh. Rejects if their folder is still here. */
  readonly wipe: (accountId: string) => Promise<void>;
  readonly toldThem: (accountId: string) => Promise<void>;
}

/** `countUnsent` says how many things in a database nobody has seen go through. */
export function createPeopleStore(
  countUnsent: (database: Pick<Database, "read">) => Promise<number>,
): PeopleStore {
  const inOrder = createInOrder();
  let current: { accountId: string; database: Database; store: Store } | null = null;

  async function lockCurrent(): Promise<void> {
    if (current === null) return;
    const { accountId, database } = current;
    current = null;
    try {
      const people = await readPeople();
      const person = people[accountId];
      if (person) await writePeople({ ...people, [accountId]: { ...person, lockedAt: now() } });
    } catch {
      // The next start sees they are not signed in, and counts the 30 days from then.
    }
    await database.close().catch(() => null); // Refuses everything from here on either way.
  }

  /** Null when it must stay, because only a newer app can read it. */
  async function unsentIn(folder: Directory, key: string): Promise<number | null> {
    try {
      const database = await openDatabase(folder.uri, key, steps);
      try {
        return await countUnsent(database);
      } finally {
        await database.close();
      }
    } catch (error) {
      // Damaged, so there is nothing left to count.
      return error instanceof OlderAppError ? null : 0;
    }
  }

  async function tidyPerson(folder: Directory, person: Person): Promise<Person> {
    if (person.key === null || !folder.exists) return { ...person, key: null, lockedAt: null };
    if (person.lockedAt === null) return { ...person, lockedAt: now() };
    if (Date.now() - Date.parse(person.lockedAt) < LONGEST_LOCK) return person;
    const unsent = await unsentIn(folder, person.key);
    if (unsent === null) return person;
    return { ...person, key: null, lockedAt: null, neverSent: person.neverSent + unsent };
  }

  async function tidy(signedIn: string | null): Promise<void> {
    const before = await readPeople();
    const after: People = {};
    const useless: Directory[] = [];
    for (const accountId of new Set([...Object.keys(before), ...foldersHere()])) {
      const person = before[accountId] ?? nobody;
      const folder = folderOf(accountId);
      const isTheirs = accountId === signedIn && folder.exists && person.key !== null;
      const next = isTheirs ? person : await tidyPerson(folder, person);
      if (next.key !== null || next.neverSent > 0) after[accountId] = next;
      if (next.key === null) useless.push(folder);
    }
    // First, so the count is safe if the phone stops here. The next start deletes what is left.
    if (JSON.stringify(after) !== JSON.stringify(before)) await writePeople(after);
    useless.forEach(deleteFolder);
  }

  async function open(accountId: string): Promise<Opened> {
    const people = await readPeople();
    const person = people[accountId] ?? nobody;
    const folder = folderOf(accountId);
    let { key } = person;
    if (key === null) {
      deleteFolder(folder); // Nothing can ever open it.
      key = toHex(await getRandomBytesAsync(32));
    }
    if (key !== person.key || person.lockedAt !== null) {
      // Before the database, so there is never one without its key.
      await writePeople({ ...people, [accountId]: { ...person, key, lockedAt: null } });
    }
    const database = await openDatabase(folder.uri, key, steps);
    const { read, write } = database;
    const store: Store = { accountId, folder, read, write };
    void forgetOldKept(store);
    current = { accountId, database, store };
    return { ok: true, store, neverSent: person.neverSent };
  }

  return {
    tidy: (signedIn) => inOrder(() => tidy(signedIn)).catch(() => undefined), // `open` says what is wrong.

    open: (accountId) =>
      inOrder(async () => {
        if (current?.accountId === accountId) {
          return { ok: true, store: current.store, neverSent: 0 };
        }
        await lockCurrent();
        try {
          return await open(accountId);
        } catch (error) {
          const why = error instanceof OlderAppError ? "older app" : "shut";
          return { ok: false, why, cause: error };
        }
      }),

    lock: () => inOrder(lockCurrent),

    wipe: (accountId) =>
      inOrder(async () => {
        if (current?.accountId === accountId) {
          const { database } = current;
          current = null;
          await database.close().catch(() => null);
        }
        // A key that stays opens nothing once the folder is gone, and the next start clears it.
        await forgetPerson(accountId).catch(() => null);
        deleteFolder(folderOf(accountId));
      }),

    toldThem: (accountId) =>
      inOrder(async () => {
        const people = await readPeople();
        const person = people[accountId];
        if (person) await writePeople({ ...people, [accountId]: { ...person, neverSent: 0 } });
      }),
  };
}

async function forgetPerson(accountId: string): Promise<void> {
  let people: People = {};
  try {
    people = await readPeople();
  } catch (error) {
    // Damaged keys open nothing for anyone, so they can go. Keys the phone won't show now must stay.
    if (!(error instanceof DamagedKeysError)) throw error;
  }
  const others = Object.entries(people).filter(([id]) => id !== accountId);
  await writePeople(Object.fromEntries(others));
}

const now = () => new Date().toISOString();

const allFolders = () => new Directory(Paths.document, "people");

function folderOf(accountId: string): Directory {
  // The id becomes part of a path, so it must not be able to point anywhere else.
  if (!/^[\w-]+$/.test(accountId)) throw new Error("That is not an account id.");
  return new Directory(allFolders(), accountId);
}

function foldersHere(): string[] {
  const all = allFolders();
  return all.exists ? all.list().map((entry) => entry.name) : [];
}

function deleteFolder(folder: Directory): void {
  if (folder.exists) folder.delete();
}

function toHex(bytes: Uint8Array): string {
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}
