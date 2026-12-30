// Opens the database. The only place that makes a Prisma client.
import { Socket } from "node:net";

import { PrismaPg } from "@prisma/adapter-pg";

import { PrismaClient } from "./generated/client.ts";

/** How long a new connection, or a free place among the open ones, is waited for. */
const longestConnect = 10_000;

/**
 * How long an open connection may say nothing before it is closed. A database that went silent never
 * answers, so without this the question and everything behind it wait forever. It is longer than
 * inTransaction lets one question run, and than an unused connection is kept.
 *
 * That only holds for work inside inTransaction. Outside it nothing ends a slow question sooner, so a
 * healthy database can still save a write that this reported as failed.
 */
const longestSilence = 11_000;

/** `max` is how many connections it may open at once. */
export function connectDatabase(url: string, max?: number): PrismaClient {
  return new PrismaClient({
    adapter: new PrismaPg({
      connectionString: url,
      connectionTimeoutMillis: longestConnect,
      // Closing the connection is what makes this safe. One that only stopped waiting could go back
      // into use with a transaction still open on it.
      onConnect: (client) => {
        // The types leave out that the client has its connection. For TLS, this is the TLS socket.
        const { stream } = (client as typeof client & { connection: { stream: unknown } })
          .connection;
        if (!(stream instanceof Socket)) throw new TypeError("the database has no socket to watch");
        stream.setTimeout(longestSilence, () => {
          stream.destroy(new Error("the database stopped answering"));
        });
      },
      ...(max !== undefined && { max }),
    }),
  });
}
