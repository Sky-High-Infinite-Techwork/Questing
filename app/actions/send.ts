// Sends one action to the server and gives back a typed result. It never throws.
import {
  type Action,
  actionHeaders,
  type ActionInput,
  type ActionResult,
  type CommonFailure,
} from "@questing/shared/action";
import { appVersion } from "@questing/shared/app-version";
import Constants from "expo-constants";

import { contracts, type ActionName, type ContractOf } from "./contracts";

/** No answer came back. The server may still have done it, so an action must be safe to repeat. */
type NoSignal = { ok: false; code: "no_signal"; message: string };

export type SendResult<A extends Action> = ActionResult<A> | NoSignal;

/** One tap. Every try of it sends the same two, so the server does it once. */
interface Tap {
  /** A random UUID. */
  readonly requestId: string;
  /** In UTC, like 2027-01-04T19:00:00Z. */
  readonly happenedAt: string;
}

/** An action that changes something needs its tap. The server refuses it without one. */
export type Send = <Name extends ActionName>(
  name: Name,
  input: ActionInput<ContractOf<Name>>,
  tap?: Tap,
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
  update_needed: true,
  still_running: true,
  taken_back: true,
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
  return async (name, input, tap) => {
    const contract: Action = contracts[name];
    let token: string | null;
    try {
      token = await readSessionToken();
    } catch {
      return notSent; // The phone's secure store can fail. That does not mean signed out.
    }
    const headers = {
      "Content-Type": "application/json",
      [actionHeaders.appVersion]: String(appVersion),
      [actionHeaders.appCommit]: readCommit(),
      [actionHeaders.happenedAt]: tap?.happenedAt ?? new Date().toISOString(),
      ...(tap && { [actionHeaders.requestId]: tap.requestId }),
      ...(token !== null && { Authorization: `Bearer ${token}` }),
    };
    const reply = await post(
      `${serverUrl}/actions/${name}`,
      { method: "POST", headers, body: JSON.stringify(input) },
      tap ? 1 : 2,
    );
    if (!reply) return noSignal;
    // readResult checked the answer against this action's own contract, which types cannot follow.
    return readResult(contract, reply.body) as SendResult<ContractOf<typeof name>>;
  };
}

/** The app config puts it in every build. */
function readCommit(): string {
  const commit: unknown = Constants.expoConfig?.extra?.commit;
  return typeof commit === "string" ? commit : "unknown";
}

/**
 * Null when no full answer came back in time.
 *
 * An iPhone app that was in the background can hold connections our server has closed since. The first
 * send on one fails at once, though the signal is fine, and iOS only tries a GET again by itself
 * (developer.apple.com/library/archive/qa/qa1941). So what has no tap, and is safe to ask twice, gets
 * a second try. What has a tap belongs to the outbox, which decides about every try.
 */
async function post(
  url: string,
  request: { method: "POST"; headers: Record<string, string>; body: string },
  tries: number,
): Promise<{ body: string } | null> {
  const timer = new AbortController();
  const timeout = setTimeout(() => {
    timer.abort();
  }, longestWaitMs);
  try {
    for (let left = tries; left > 0 && !timer.signal.aborted; left -= 1) {
      try {
        const response = await fetch(url, { ...request, signal: timer.signal });
        return { body: await response.text() };
      } catch {
        // No answer came to this try.
      }
    }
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
