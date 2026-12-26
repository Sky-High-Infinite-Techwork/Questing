// Sends one action to the server and gives back a typed result. It never throws.
import type { Action, ActionInput, ActionResult, CommonFailure } from "@questing/shared/action";

import { contracts, type ActionName, type ContractOf } from "./contracts";

/** No answer came back. The server may still have done it, so an action must be safe to repeat. */
type NoSignal = { ok: false; code: "no_signal"; message: string };

type SendResult<A extends Action> = ActionResult<A> | NoSignal;

export type Send = <Name extends ActionName>(
  name: Name,
  input: ActionInput<ContractOf<Name>>,
) => Promise<SendResult<ContractOf<Name>>>;

export interface SendSetup {
  /** Like https://api.example.com, with no slash at the end. */
  readonly serverUrl: string;
  /** Null while no one is signed in on this phone. */
  readonly readSessionToken: () => Promise<string | null>;
}

const longestWaitMs = 20_000;

const commonFailures: Record<CommonFailure, true> = {
  not_signed_in: true,
  not_allowed: true,
  not_found: true,
  bad_input: true,
  too_many_tries: true,
  server_error: true,
};

const noSignal: NoSignal = {
  ok: false,
  code: "no_signal",
  message:
    "No answer came back, so this may not have gone through. Check your signal and try again.",
};
/** Nothing left the phone. */
const notSent = {
  ok: false,
  code: "server_error",
  message: "That didn't go through. Try again.",
} as const;
/** A reply came that we cannot trust. The action may still have run. */
const wentWrong = {
  ok: false,
  code: "server_error",
  message: "Something went wrong, so this may not have gone through. Check before you try again.",
} as const;

export function createSend({ serverUrl, readSessionToken }: SendSetup): Send {
  return async (name, input) => {
    const contract: Action = contracts[name];
    let token: string | null;
    try {
      token = await readSessionToken();
    } catch {
      return notSent; // The phone's secure store can fail. That does not mean signed out.
    }
    const reply = await post(`${serverUrl}/actions/${name}`, token, JSON.stringify(input));
    if (!reply) return noSignal;
    // readResult checked the answer against this action's own contract, which types cannot follow.
    return readResult(contract, reply.body) as SendResult<ContractOf<typeof name>>;
  };
}

/** Null when no full answer came back in time. */
async function post(
  url: string,
  token: string | null,
  body: string,
): Promise<{ body: string } | null> {
  const timer = new AbortController();
  const timeout = setTimeout(() => {
    timer.abort();
  }, longestWaitMs);
  try {
    const response = await fetch(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(token === null ? {} : { Authorization: `Bearer ${token}` }),
      },
      body,
      signal: timer.signal,
    });
    return { body: await response.text() };
  } catch {
    return null;
  } finally {
    clearTimeout(timeout);
  }
}

/** Anything that is not an answer from our contract, like a proxy's error page, went wrong. */
function readResult(contract: Action, body: string): ActionResult<Action> {
  let answer: unknown;
  try {
    answer = JSON.parse(body);
  } catch {
    return wentWrong;
  }
  if (typeof answer !== "object" || answer === null || !("ok" in answer)) return wentWrong;
  if (answer.ok === true && "data" in answer) {
    const output = contract.output.safeParse(answer.data);
    return output.success ? { ok: true, data: output.data } : wentWrong;
  }
  if (
    answer.ok === false &&
    "code" in answer &&
    typeof answer.code === "string" &&
    (contract.failures.includes(answer.code) || Object.hasOwn(commonFailures, answer.code)) &&
    "message" in answer &&
    typeof answer.message === "string" &&
    answer.message.trim() !== ""
  ) {
    return { ok: false, code: answer.code, message: answer.message };
  }
  return wentWrong;
}
