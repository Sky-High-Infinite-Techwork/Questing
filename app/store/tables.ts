// The tables in each person's database, oldest step first. Phones remember how many steps they have
// done, so only ever add to the end.
export const steps: readonly string[] = [
  "CREATE TABLE kept (name TEXT PRIMARY KEY, value TEXT NOT NULL, forget_at INTEGER NOT NULL)",
  // Things waiting to send, for app/outbox/. The id is their order, and it is never used twice.
  `CREATE TABLE outbox (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    request_id TEXT NOT NULL,
    action TEXT NOT NULL,
    input TEXT NOT NULL,
    happened_at TEXT NOT NULL,
    quest_id TEXT,
    words TEXT NOT NULL,
    refreshes TEXT NOT NULL,
    limit_ms INTEGER NOT NULL,
    ask_at INTEGER NOT NULL,
    stage TEXT NOT NULL,
    reason TEXT NOT NULL,
    errors INTEGER NOT NULL
  )`,
  // The last answer of each read, for app/data/. The size comes first, so adding them up is quick.
  `CREATE TABLE answers (
    name TEXT NOT NULL,
    input TEXT NOT NULL,
    saved_at INTEGER NOT NULL,
    opened_at INTEGER NOT NULL,
    size INTEGER NOT NULL,
    value TEXT NOT NULL,
    PRIMARY KEY (name, input)
  )`,
  // The photos on this phone, for app/files/. Each one is a file in the person's folder.
  `CREATE TABLE files (
    id TEXT PRIMARY KEY,
    file_id TEXT,
    is_waiting INTEGER NOT NULL,
    size INTEGER NOT NULL,
    opened_at INTEGER NOT NULL,
    checked_at INTEGER NOT NULL
  )`,
  "ALTER TABLE outbox ADD COLUMN sent_files_again INTEGER NOT NULL DEFAULT 0",
  // Why the check on words and photos stopped it. Null when it didn't.
  "ALTER TABLE outbox ADD COLUMN stopped TEXT",
  // 1 when an earlier try got no answer, so it may have gone through whatever the last answer said.
  "ALTER TABLE outbox ADD COLUMN may_have_run INTEGER NOT NULL DEFAULT 0",
];
