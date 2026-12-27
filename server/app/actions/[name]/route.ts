// The one address the app sends actions to: POST /actions/<name>.
import { connectDatabase } from "../../../prisma/client.ts";
import { answerAction, type ActionSetup } from "../../../src/actions/answer.ts";
import { repeatActions } from "../../../src/actions/repeat/take-back.ts";

// Connects on the first question it is asked, so the build and the tests need no database.
const db = connectDatabase(process.env.DATABASE_URL ?? "");

const setup: ActionSetup = {
  // Each section adds its registered actions here, like `...accountActions`.
  actions: { ...repeatActions(db) },
  // Accounts replaces this with the real session lookup. Until then no one is signed in.
  findPerson: () => Promise.resolve(null),
  db,
  clock: () => new Date(),
};

export async function POST(
  request: Request,
  { params }: { params: Promise<{ name: string }> },
): Promise<Response> {
  return answerAction(request, (await params).name, setup);
}
