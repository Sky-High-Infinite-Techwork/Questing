// Tells the Prisma commands where the schema is, and which database to change.
import { defineConfig } from "prisma/config";

const url = process.env.DATABASE_URL;

export default defineConfig({
  schema: "prisma/schema.prisma",
  migrations: { path: "prisma/migrations" },
  // Generating the client needs no database, so a missing address is fine until a migration runs.
  ...(url ? { datasource: { url } } : {}),
});
