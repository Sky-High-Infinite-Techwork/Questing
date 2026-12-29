// Pauses, closes or opens an account from the command line, until admins have their own screen:
// npm run standing --workspace server -- pause --account <id> --admin <id> --reason scamming --why "..."
import { parseArgs } from "node:util";

import { standingReason } from "@questing/shared/choices";
import { id } from "@questing/shared/fields";

import { clock, db, endOpenPosts, numberKey } from "../../../app/setup.ts";
import { createStandingChanges } from "./change-standing.ts";

const answers = {
  done: "Done.",
  already: "Nothing changed. It was already like that.",
  no_account: "Nothing changed. There is no such account.",
  not_allowed:
    "Nothing changed. It takes an admin, about someone else, and a different admin for an appeal.",
};

const changes = createStandingChanges({ db, clock, numberKey, endOpenPosts });

function run() {
  const text = { type: "string" } as const;
  const { positionals, values } = parseArgs({
    allowPositionals: true,
    options: { account: text, admin: text, reason: text, why: text },
  });
  const [change] = positionals;
  if (change !== "pause" && change !== "close" && change !== "open") {
    throw new Error("Say pause, close or open.");
  }
  const who = { accountId: id.parse(values.account), adminId: id.parse(values.admin) };
  if (change === "open") return changes.open(who);
  const reason = standingReason.parse(values.reason);
  return changes[change]({ ...who, reason, why: values.why ?? "" });
}

try {
  const changed = await run();
  if (changed !== "done") throw new Error(answers[changed]);
  console.info(answers.done);
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
} finally {
  await db.$disconnect();
}
