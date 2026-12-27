// `npm run seed --workspace tests` adds the made-up people and jobs to the database in DATABASE_URL.
import { connectDatabase } from "../../../server/prisma/client.ts";
import { seedWorld } from "./world.ts";

const url = process.env.DATABASE_URL;
if (!url) throw new Error("Set DATABASE_URL to the database to fill.");
// One of the made-up people is an admin, so they must never land in the real database.
if (process.env.QUESTING_SITE !== "test")
  throw new Error("Set QUESTING_SITE=test. This is only for a test site.");

const db = connectDatabase(url);
try {
  await seedWorld(db);
  console.info("The made-up people and jobs are in.");
} finally {
  await db.$disconnect();
}
