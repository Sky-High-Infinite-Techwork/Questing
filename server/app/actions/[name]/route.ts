// The one address the app sends actions to: POST /actions/<name>.
import { answerAction, type ActionSetup } from "../../../src/actions/answer.ts";
import { actions, clock, db } from "../../setup.ts";

const setup: ActionSetup = {
  actions,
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
