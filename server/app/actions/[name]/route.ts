// The one address the app sends actions to: POST /actions/<name>.
import { answerAction, type ActionSetup } from "../../../src/actions/answer.ts";

const setup: ActionSetup = {
  // Each section adds its registered actions here, like `...accountActions`.
  actions: {},
  // Accounts replaces this with the real session lookup. Until then no one is signed in.
  findPerson: () => Promise.resolve(null),
};

export async function POST(
  request: Request,
  { params }: { params: Promise<{ name: string }> },
): Promise<Response> {
  return answerAction(request, (await params).name, setup);
}
