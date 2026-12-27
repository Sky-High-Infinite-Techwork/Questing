// Only for the simulated phone run. It saves with the real encrypted database, reads the raw files,
// and tells the run what it found through the address it asks for. The server has no such address.
import Constants from "expo-constants";
import { Directory, File, Paths } from "expo-file-system";

import { type Database, openDatabase } from "../store/database";

const { commit, serverUrl } = Constants.expoConfig?.extra as { commit: string; serverUrl: string };

const key = "ab".repeat(32);
const wrongKey = "cd".repeat(32);
const steps = ["CREATE TABLE notes (words TEXT NOT NULL)"];
/** Easy to find in a file that is not encrypted. */
const words = "Mend the north fence before snow";
const folder = new Directory(Paths.document, "store-check");

/** Every file the database keeps, the one for unfinished saves too. */
async function checkNothingIsReadable(): Promise<void> {
  const files = folder.list().filter((entry) => entry instanceof File);
  if (files.length === 0) throw new Error("no file");
  for (const file of files) {
    const text = String.fromCharCode(...(await file.bytes()).slice(0, 60_000));
    if (text.includes("SQLite format") || text.includes("north fence")) {
      throw new Error(`${file.name} is readable`);
    }
  }
}

async function check(): Promise<"new" | "kept"> {
  const isNew = !folder.exists;
  const database: Database = await openDatabase(folder.uri, key, steps);
  if (isNew) await database.write(({ run }) => run("INSERT INTO notes VALUES (?)", words));
  await checkNothingIsReadable();
  const rows = await database.read("SELECT words FROM notes");
  await database.close();
  if (rows.length !== 1 || rows[0]?.words !== words) throw new Error("not what was saved");
  await checkNothingIsReadable();

  const opened = await openDatabase(folder.uri, wrongKey, steps).catch(() => null);
  if (opened !== null) throw new Error("the wrong key opened it");
  return isNew ? "new" : "kept";
}

void check()
  .catch((error: unknown) => `failed: ${String(error)}`)
  .then((found) =>
    fetch(`${serverUrl}/journey/store/${encodeURIComponent(found)}`, {
      headers: { "x-questing-app-commit": commit },
    }),
  )
  .catch(() => null); // No signal, so the run hears nothing this time.
