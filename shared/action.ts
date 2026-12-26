// The shape every user action shares: what the app sends, what comes back, and how it can fail.
import type { z } from "zod";

/** Failures any action can return, on top of its own. Being offline never reaches the server. */
export type CommonFailure =
  "not_signed_in" | "not_allowed" | "not_found" | "bad_input" | "too_many_tries" | "server_error";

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
