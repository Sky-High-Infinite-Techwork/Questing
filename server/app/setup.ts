// What the action route and the jobs route share. A request started by one can be finished by the other.
import { connectDatabase } from "../prisma/client.ts";
import type { RegisteredActions } from "../src/actions/handlers.ts";
import { repeatActions } from "../src/actions/repeat/take-back.ts";

// Connects on the first question it is asked, so the build and the tests need no database.
export const db = connectDatabase(process.env.DATABASE_URL ?? "");

/** Each section adds its registered actions here, like `...accountActions`. */
export const actions: RegisteredActions = { ...repeatActions(db) };

export const clock = () => new Date();
