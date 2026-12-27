// What the action route and the jobs route share. A request started by one can be finished by the other.
import { connectDatabase } from "../prisma/client.ts";
import type { RegisteredActions } from "../src/actions/handlers.ts";
import { repeatActions } from "../src/actions/repeat/take-back.ts";
import { fileActions, type FileSetup } from "../src/files/files.ts";
import { flagActions } from "../src/flags/load-flags.ts";
import { readFlags } from "../src/flags/read-flags.ts";
import { standInFiles } from "../src/services/files/stand-in.ts";

// Connects on the first question it is asked, so the build and the tests need no database.
export const db = connectDatabase(process.env.DATABASE_URL ?? "");

/** Pass these to a section's actions, so they refuse a feature that is off. */
const flags = readFlags(process.env.QUESTING_FLAGS);

export const clock = () => new Date();

/** The test site uses stand-ins for outside services. */
export const isTestSite = process.env.QUESTING_SITE === "test";

const publicUrl = process.env.QUESTING_PUBLIC_URL;

export const files: FileSetup = {
  db,
  clock,
  store: isTestSite && publicUrl ? standInFiles({ db, clock, publicUrl }) : undefined,
};

/** Each section adds its registered actions here, like `...accountActions`. */
export const actions: RegisteredActions = {
  ...repeatActions(db),
  ...flagActions(flags),
  // Each section that has files adds its rule for who may open them.
  ...fileActions({ ...files, openRules: [] }),
};
