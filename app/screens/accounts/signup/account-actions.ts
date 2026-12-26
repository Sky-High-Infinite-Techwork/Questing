// The four server actions sign-up and log-in use. The app passes them in, so screens can be tested
// without a server.
import type { Action, ActionInput, ActionResult } from "@questing/shared/action";
import type {
  logIn,
  requestLogInCode,
  requestSignUpCode,
  signUp,
} from "@questing/shared/actions/accounts";

/** Never rejects. No signal is an answer too. */
type Ask<A extends Action> = (
  input: ActionInput<A>,
) => Promise<ActionResult<A> | { ok: false; code: "no_signal"; message: string }>;

export interface AccountActions {
  requestSignUpCode: Ask<typeof requestSignUpCode>;
  signUp: Ask<typeof signUp>;
  requestLogInCode: Ask<typeof requestLogInCode>;
  logIn: Ask<typeof logIn>;
}
