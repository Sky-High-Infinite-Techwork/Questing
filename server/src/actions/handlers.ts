// How a section hands its actions to the server, tied to their contracts by name.
import type { Action, ActionResult, CheckedInput } from "@questing/shared/action";

import type { Prisma } from "../../prisma/generated/client.ts";

/** Who is asking, proven by their session. Never taken from what they sent. */
export interface SignedInPerson {
  readonly accountId: string;
  /** This device's sign-in, for actions like signing out. */
  readonly sessionId: string;
}

/** Finds who a session token belongs to. Null when it is unknown or has ended. */
export type FindPerson = (sessionToken: string) => Promise<SignedInPerson | null>;

/** What a write works with. */
interface WriteTools {
  /** Every change goes through this, so the changes and the answer are saved together or not at all. */
  readonly tx: Prisma.TransactionClient;
  readonly requestId: string;
  /** By the phone's clock, which can be wrong. */
  readonly happenedAt: Date;
  /** By ours. */
  readonly arrivedAt: Date;
}

type Refusal<A extends Action> = Extract<ActionResult<A>, { ok: false }>;

/** Changes our database and nothing else. However often the phone sends one tap, it runs once. */
export interface WriteHandler<A extends Action> {
  readonly who: "signed_in";
  readonly kind: "write";
  /** Runs before the transaction. It only reads or checks, and may refuse. */
  before?(input: CheckedInput<A>, person: SignedInPerson): Promise<Refusal<A> | null>;
  /** A refusal undoes every change made here, unless it comes from refuseAndSave. */
  run(input: CheckedInput<A>, person: SignedInPerson, tools: WriteTools): Promise<ActionResult<A>>;
}

/**
 * Every action must say who may use it, so none is left open by accident. It also says what a
 * repeat does: "read" loads something, "safe" is harmless to run again by its own design, and
 * neither has its answer stored. So an answer with a sign-in token or a private link is never "write".
 */
type Handler<A extends Action> =
  | {
      readonly who: "signed_in";
      readonly kind: "read" | "safe";
      run(input: CheckedInput<A>, person: SignedInPerson): Promise<ActionResult<A>>;
    }
  | {
      readonly who: "anyone";
      readonly kind: "read" | "safe";
      run(input: CheckedInput<A>): Promise<ActionResult<A>>;
    }
  | WriteHandler<A>;

/** For a write that refuses and still changes something by design. Its changes are kept. */
export function refuseAndSave<Refused extends { readonly ok: false }>(refusal: Refused) {
  return { ...refusal, keepChanges: true };
}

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
 * `registerActions(contracts, { signOut: { who: "signed_in", kind: "safe", run: ... } })`,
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
