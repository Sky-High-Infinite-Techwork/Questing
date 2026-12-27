// The tables in each person's database, oldest step first. Phones remember how many steps they have
// done, so only ever add to the end.
export const steps: readonly string[] = [
  "CREATE TABLE kept (name TEXT PRIMARY KEY, value TEXT NOT NULL, forget_at INTEGER NOT NULL)",
];
