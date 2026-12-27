// Opens the database. The only place that makes a Prisma client.
import { PrismaPg } from "@prisma/adapter-pg";

import { PrismaClient } from "./generated/client.ts";

/** `max` is how many connections it may open at once. */
export function connectDatabase(url: string, max?: number): PrismaClient {
  return new PrismaClient({
    adapter: new PrismaPg({ connectionString: url, ...(max !== undefined && { max }) }),
  });
}
