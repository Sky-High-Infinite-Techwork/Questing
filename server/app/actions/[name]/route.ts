// The one address the app sends actions to: POST /actions/<name>.
import { connectDatabase } from "../../../prisma/client.ts";
import { createAccountActions } from "../../../src/accounts/actions.ts";
import { createSignOutActions } from "../../../src/accounts/end-key/sign-out.ts";
import { createIdActions } from "../../../src/accounts/id/actions.ts";
import { createOnboardingActions } from "../../../src/accounts/onboarding.ts";
import { createFindPerson } from "../../../src/accounts/sessions.ts";
import { answerAction, type ActionSetup } from "../../../src/actions/answer.ts";
import { repeatActions } from "../../../src/actions/repeat/take-back.ts";
import { chooseTexts } from "../../../src/services/sms/texts.ts";
import { deliverToInbox } from "../../test-inbox/inbox.ts";

const clock = () => new Date();
// Connects on the first question it is asked, so the build and the tests need no database.
const db = connectDatabase(process.env.DATABASE_URL ?? "");
// Only a test server gets the stand-in. Any other refuses every code with "We couldn't text you".
const sms = chooseTexts(process.env, deliverToInbox(process.env, db));
// The real ID provider replaces this. Until then every check gets "We couldn't reach the ID check".
const noIdProvider = () => Promise.reject(new Error("There is no ID provider yet"));
const identity = { openPage: noIdProvider, newestCheck: noIdProvider, forget: noIdProvider };

const setup: ActionSetup = {
  // Each section adds its registered actions here.
  actions: {
    ...repeatActions(db),
    ...createAccountActions({ db, sms, clock }),
    ...createSignOutActions(db),
    ...createOnboardingActions(db),
    ...createIdActions({ db, identity, clock }),
  },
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
