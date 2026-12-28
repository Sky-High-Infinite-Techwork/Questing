// The inbox's own few connections. It connects on the first question, so a build needs no database.
import { connectDatabase } from "../../prisma/client.ts";

export const db = connectDatabase(process.env.DATABASE_URL ?? "", 2);
