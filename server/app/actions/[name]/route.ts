// The one address the app sends actions to: POST /actions/<name>.
import { createFindPerson } from "../../../src/accounts/sessions.ts";
import { answerAction, type ActionSetup } from "../../../src/actions/answer.ts";
import { actions, clock, db } from "../../setup.ts";

const setup: ActionSetup = {
  actions,
  findPerson: createFindPerson(db, clock),
  db,
  clock,
};

export async function POST(
  request: Request,
  { params }: { params: Promise<{ name: string }> },
): Promise<Response> {
  return answerAction(request, (await params).name, setup);
}
