// Which ledger the pretend payments service's own tests run on, and a test site's database for it.
import { connectDatabase } from "../server/prisma/client.ts";
import { startRound } from "../server/deploy/test/test-data.ts";
import { createDatabaseLedger } from "../server/src/services/payments/database-ledger.ts";
import { createMemoryLedger, type Ledger } from "../server/src/services/payments/ledger.ts";
import { startPostgres } from "./journeys/postgres.ts";

// The pretend payments refuse to start anywhere else.
process.env.QUESTING_SITE = "test";

type Database = ReturnType<typeof connectDatabase>;

let database: Database | undefined;
let ledgers = 0;

/** From now on, every new ledger in this test file is kept in this database. */
export function keepLedgersIn(db: Database): void {
  database = db;
}

/** An empty ledger: in memory, unless the test file chose a database. */
export function newLedger(): Ledger {
  if (!database) return createMemoryLedger();
  const shared = createDatabaseLedger(database);
  ledgers += 1;
  // Its own names in the one table, so no test sees the holds of another.
  const own = `ledger ${String(ledgers)}: `;
  return { ...shared, change: (id, change) => shared.change(own + id, change) };
}

/** A real Postgres, because the small test database can't run two calls at the same moment. */
export async function withTestSite(
  run: (db: Database, connectAgain: (url?: string) => Database, url: string) => Promise<void>,
): Promise<void> {
  const postgres = await startPostgres();
  const connections: Database[] = [];
  const connect = (url = postgres.url) => {
    const db = connectDatabase(url);
    connections.push(db);
    return db;
  };
  try {
    const db = connect();
    await startRound(db, "1");
    await run(db, connect, postgres.url);
  } finally {
    await Promise.all(connections.map((db) => db.$disconnect()));
    postgres.stop();
  }
}
