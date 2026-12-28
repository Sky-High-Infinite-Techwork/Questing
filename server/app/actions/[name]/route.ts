// The one address the app sends actions to: POST /actions/<name>.
import { connectDatabase } from "../../../prisma/client.ts";
import { answerAction, type ActionSetup } from "../../../src/actions/answer.ts";
import { repeatActions } from "../../../src/actions/repeat/take-back.ts";
import { createPostingActions } from "../../../src/posting/actions.ts";

const clock = () => new Date();
// Connects on the first question it is asked, so the build and the tests need no database.
const db = connectDatabase(process.env.DATABASE_URL ?? "");

const setup: ActionSetup = {
  // Each section adds its registered actions here.
  actions: { ...repeatActions(db), ...createPostingActions({ db, clock }) },
  // Accounts replaces this with the real session lookup. Until then no one is signed in.
  findPerson: () => Promise.resolve(null),
  db,
  clock,
};

export async function POST(
  request: Request,
  { params }: { params: Promise<{ name: string }> },
): Promise<Response> {
  return answerAction(request, (await params).name, setup);
}
