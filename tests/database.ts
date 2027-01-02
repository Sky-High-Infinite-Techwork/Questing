// Give each test its own migrated Postgres and fixtures, independent of DATABASE_URL.
import { randomUUID } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { basename, dirname } from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { PGLiteSocketServer } from "@electric-sql/pglite-socket";
import type { JobType } from "@questing/shared/job-types";
import { connectDatabase } from "../server/prisma/client.ts";

const migrations = new URL("../server/prisma/migrations/", import.meta.url);
const worktree = basename(dirname(import.meta.dirname))
  .replace(/[^a-zA-Z0-9_]/g, "_")
  .slice(0, 40);

/** Every migration's SQL file, in the order they run. */
export function migrationFiles(): URL[] {
  return readdirSync(migrations, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .sort((a, b) => a.name.localeCompare(b.name))
    .map(({ name }) => new URL(`${name}/migration.sql`, migrations));
}

export async function seed(db: ReturnType<typeof connectDatabase>) {
  function person(firstName: string, phone: string) {
    return db.account.create({
      data: { profile: { create: { firstName, lastName: "Test", phone } } },
    });
  }

  const poster = await person("Pat", "+13075550101");
  const worker = await person("Sam", "+13075550102");
  const common = {
    posterId: poster.id,
    jobType: "Yard cleanup" satisfies JobType,
    startsAt: new Date("2027-01-04T19:00:00Z"),
    endsAt: new Date("2027-01-04T21:00:00Z"),
    place: "1 Test Street",
    town: "Afton",
    state: "WY",
    latitude: 42.7,
    longitude: -110.9,
    hiringMode: "apply",
  } as const;
  const paid = await db.quest.create({
    data: {
      ...common,
      postKey: randomUUID(),
      kind: "paid",
      title: "Mow the lawn",
      payCents: 4000,
      payUnit: "job",
    },
  });
  const help = await db.quest.create({
    data: { ...common, postKey: randomUUID(), kind: "help", title: "Help rake leaves" },
  });
  return { db, poster, worker, paid, help };
}

type Fixture = Awaited<ReturnType<typeof seed>> & { port: number };

export async function withTestDatabase(run: (fixture: Fixture) => Promise<void>): Promise<void> {
  const database = "test_" + worktree;
  const postgres = await PGlite.create(`memory://${database}`);
  try {
    for (const file of migrationFiles()) await postgres.exec(readFileSync(file, "utf8"));
    const server = new PGLiteSocketServer({
      db: postgres,
      host: "127.0.0.1",
      port: 0,
      maxConnections: 10,
    });
    await server.start();
    try {
      const url = new URL(`postgresql://postgres@${server.getServerConn()}/postgres`);
      const port = Number(url.port);
      console.info(`Test database ${database} on ${url.host}`);
      // The test database is one session, and mixes up questions from two connections at once.
      const db = connectDatabase(url.href, 1);
      try {
        await run({ ...(await seed(db)), port });
      } finally {
        await db.$disconnect();
      }
    } finally {
      await server.stop();
    }
  } finally {
    await postgres.close();
  }
}
