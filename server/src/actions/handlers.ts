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
export type FindPerson = (
  sessionToken: string,
) => Promise<(SignedInPerson & { /** By an admin. */ readonly isClosed?: boolean }) | null>;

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

/** What the service said it did. Anything that isn't a sure yes or no, like a timeout, is "unclear". */
type ServiceAnswer =
  | {
      readonly said: "yes";
      /** What the service calls the thing it made, like a hold's id. */
      readonly reference: string;
    }
  | { readonly said: "no"; readonly reason: string }
  | { readonly said: "unclear" };

/** For the timed job as well as the phone, so there may be no sign-in. */
export type OutsidePerson = Pick<SignedInPerson, "accountId">;

/**
 * Calls an outside service, such as a card hold, and changes our database. The steps can each run
 * again after a crash or a lost reply, so the service must do one thing for each key.
 * When the phone never comes back, the timed job in repeat/request-jobs.ts finishes the request.
 */
export interface WriteOutsideHandler<A extends Action> {
  readonly who: "signed_in";
  readonly kind: "write_outside";
  /** Runs once, before anything is saved or called. It only reads or checks, and may refuse. */
  before?(input: CheckedInput<A>, person: OutsidePerson): Promise<Refusal<A> | null>;
  /** Calls the service. With `askFirst`, find what it did for this key, and call only if nothing. */
  call(
    input: CheckedInput<A>,
    person: OutsidePerson,
    tools: { readonly key: string; readonly askFirst: boolean },
  ): Promise<ServiceAnswer>;
  /**
   * Saves what came of it. It checks again that the change is allowed, because time has passed.
   * A refusal undoes every change made here, unless it comes from refuseAndSave.
   */
  save(
    input: CheckedInput<A>,
    person: OutsidePerson,
    answer: Exclude<ServiceAnswer, { said: "unclear" }>,
    tools: WriteTools,
  ): Promise<ActionResult<A>>;
  /** Undoes a "yes" that save refused, like releasing the hold. Undoing it twice does no harm. */
  undo(reference: string): Promise<"undone" | "unclear">;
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
  | {
      /** For signing out, where an end key can stand in for the sign-in. The handler must check both. */
      readonly who: "signed_in_or_not";
      readonly kind: "safe";
      /** The person is null with no sign-in, or one that has ended. */
      run(input: CheckedInput<A>, person: SignedInPerson | null): Promise<ActionResult<A>>;
    }
  | WriteHandler<A>
  | WriteOutsideHandler<A>;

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
 * `registerActions(contracts, { addTool: { who: "signed_in", kind: "write", run: ... } })`,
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
