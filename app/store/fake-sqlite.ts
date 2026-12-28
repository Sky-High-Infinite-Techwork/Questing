// Stands in for expo-sqlite in tests: a real database file, through Node. Node's has no encryption,
// so this only remembers which key a file was made with, and refuses any other. The simulated phone
// run proves the real encryption.
interface NodeDatabase {
  readonly exec: (sql: string) => void;
  readonly prepare: (sql: string) => { all: (...values: unknown[]) => object[] };
  readonly close: () => void;
}

// The app's types leave Node out, because a phone has none of it. So the few pieces used are named here.
const { DatabaseSync } = jest.requireActual<{ DatabaseSync: new (path: string) => NodeDatabase }>(
  "node:sqlite",
);
const files = jest.requireActual<{
  existsSync: (path: string) => boolean;
  mkdirSync: (path: string, options: { recursive: true }) => void;
  mkdtempSync: (start: string) => string;
}>("node:fs");
const { tmpdir } = jest.requireActual<{ tmpdir: () => string }>("node:os");

/** An empty folder on this computer, in its folder for things that don't last. */
export const newFolder = () => files.mkdtempSync(`${tmpdir()}/questing-store-`);

const keys = new Map<string, string>();

/** What a test can change about the phone. */
export const fakeSqlite = { hasEncryption: true };

export function openDatabaseAsync(name: string, _options: object, folder: string) {
  const inside = folder.replace("file://", "");
  files.mkdirSync(inside, { recursive: true });
  const path = `${inside}/${name}`;
  if (!files.existsSync(path)) keys.delete(path);
  const file = new DatabaseSync(path);
  let key = "";

  /** Like the real one, a wrong key only shows when the file is first read. */
  function check(sql: string) {
    if (sql.startsWith("PRAGMA cipher_version")) return;
    const known = keys.get(path) ?? key;
    if (known !== key) throw new Error("Error code 26: file is not a database");
    keys.set(path, known);
  }

  function rows(sql: string, values: unknown[] = []) {
    check(sql);
    if (sql === "PRAGMA cipher_version") {
      return fakeSqlite.hasEncryption ? [{ cipher_version: "4.17.0 community" }] : [];
    }
    return file.prepare(sql).all(...values);
  }

  // Promise.resolve().then makes every failure a rejection, like the real one.
  const later = <Result>(task: () => Result) => Promise.resolve().then(task);
  return Promise.resolve({
    execAsync: (sql: string) =>
      later(() => {
        const given = /^PRAGMA key = "x'(.*)'"$/.exec(sql)?.[1];
        if (given !== undefined) {
          key = given;
          return;
        }
        check(sql);
        file.exec(sql);
      }),
    getFirstAsync: (sql: string) => later(() => rows(sql)[0] ?? null),
    getAllAsync: (sql: string, values: unknown[]) => later(() => rows(sql, values)),
    runAsync: (sql: string, values: unknown[]) => later(() => rows(sql, values)),
    closeAsync: () =>
      later(() => {
        file.close();
      }),
  });
}
