// The shape every user action shares: what the app sends, what comes back, and how it can fail.
import type { z } from "zod";

/** Failures any action can return, on top of its own. Being offline never reaches the server. */
export type CommonFailure =
  | "not_signed_in"
  | "not_allowed"
  | "not_found"
  | "bad_input"
  | "too_many_tries"
  /** An admin closed this account, and it can only send what shared/standing.ts lists. Nothing ran. */
  | "account_closed"
  | "server_error"
  /** The app is too old. Nothing ran. */
  | "update_needed"
  /** An earlier try with this request id has not finished. Send the same one again. */
  | "still_running"
  /**
   * The check on words and photos can't answer right now, so nothing was sent or saved. Send the same
   * one again. Only this item waits, and it isn't an error.
   */
  | "not_checked_yet"
  /**
   * The person hasn't said yes to the outside check, so nothing was sent or saved. Send the same one
   * again once they have.
   */
  | "check_not_agreed"
  /** The person took this request back, so it never runs. */
  | "taken_back";

/** What the app sends along with every action, next to its input. */
export const actionHeaders = {
  /** A whole number from app-version.ts. */
  appVersion: "x-questing-app-version",
  /** The commit the app was built from. Only for logs and Help. */
  appCommit: "x-questing-app-commit",
  /** A random id made once, when the person taps. Every try of the same tap sends the same one. */
  requestId: "x-questing-request",
  /** When it happened, by the phone's clock. */
  happenedAt: "x-questing-happened-at",
} as const;

/**
 * One action's contract. The server knows who is asking from their session,
 * so an input never says who the sender is.
 */
export interface Action<
  Input extends z.ZodType = z.ZodType,
  Output extends z.ZodType = z.ZodType,
  Failure extends string = string,
> {
  readonly input: Input;
  readonly output: Output;
  readonly failures: readonly Failure[];
}

/** Keeps the exact input, output and failure types of a contract. */
export function defineAction<
  Input extends z.ZodType,
  Output extends z.ZodType,
  const Failure extends string = never,
>(action: Action<Input, Output, Failure>): Action<Input, Output, Failure> {
  return action;
}

/** What the app sends. */
export type ActionInput<A extends Action> = z.input<A["input"]>;

/** What the server works with, after the input is checked and tidied. */
export type CheckedInput<A extends Action> = z.output<A["input"]>;

/** What the server answers. The message is kind, clear and safe to show. */
export type ActionResult<A extends Action> =
  | { ok: true; data: z.output<A["output"]> }
  | { ok: false; code: A["failures"][number] | CommonFailure; message: string };
