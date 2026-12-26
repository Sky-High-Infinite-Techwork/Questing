// How a section hands its actions to the server, tied to their contracts by name.
import type { Action, ActionResult, CheckedInput } from "@questing/shared/action";

/** Who is asking, proven by their session. Never taken from what they sent. */
export interface SignedInPerson {
  readonly accountId: string;
  /** This device's sign-in, for actions like signing out. */
  readonly sessionId: string;
}

/** Finds who a session token belongs to. Null when it is unknown or has ended. */
export type FindPerson = (sessionToken: string) => Promise<SignedInPerson | null>;

/** Every action must say who may use it, so none is left open by accident. */
type Handler<A extends Action> =
  | {
      readonly who: "signed_in";
      run(input: CheckedInput<A>, person: SignedInPerson): Promise<ActionResult<A>>;
    }
  | { readonly who: "anyone"; run(input: CheckedInput<A>): Promise<ActionResult<A>> };

export interface RegisteredAction {
  readonly contract: Action;
  readonly handler: Handler<Action>;
}

export type RegisteredActions = Readonly<Record<string, RegisteredAction>>;

/** The handlers for some of a contract file's actions. Its other exports are not actions. */
type HandlersOf<Contracts> = {
  readonly [
    Name in keyof Contracts as Contracts[Name] extends Action ? Name : never
  ]?: Contracts[Name] extends Action ? Handler<Contracts[Name]> : never;
};

/**
 * Pairs handlers with the contracts of the same name:
 * `registerActions(contracts, { signOut: { who: "signed_in", run: ... } })`,
 * where `contracts` is `import * as contracts from "@questing/shared/actions/settings"`.
 */
export function registerActions<Contracts extends object>(
  contracts: Contracts,
  handlers: HandlersOf<Contracts>,
): RegisteredActions {
  const contractOf = contracts as Readonly<Record<string, Action>>;
  const registered: Record<string, RegisteredAction> = {};
  for (const [name, handler] of Object.entries<Handler<Action> | undefined>(handlers)) {
    const contract = contractOf[name];
    if (contract && handler) registered[name] = { contract, handler };
  }
  return registered;
}
