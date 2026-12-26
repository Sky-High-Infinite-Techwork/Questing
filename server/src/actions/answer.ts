// Answers one action sent by the app. It checks who is asking and what they sent before any
// section's code runs, and checks the answer before it leaves.
import type { Action, ActionResult, CommonFailure } from "@questing/shared/action";

import type { FindPerson, RegisteredAction, RegisteredActions } from "./handlers.ts";

/** Far above the longest real input. Photos and videos never travel inside an action. */
const longestBody = 100_000;

const refusals: Record<CommonFailure, { status: number; message: string }> = {
  not_signed_in: { status: 401, message: "Please sign in and try again." },
  not_allowed: { status: 403, message: "You can't do that." },
  not_found: { status: 404, message: "We couldn't find that. Update the app and try again." },
  bad_input: { status: 400, message: "Something is missing or not right. Check it and try again." },
  too_many_tries: { status: 429, message: "Too many tries. Wait a bit and try again." },
  server_error: { status: 500, message: "That didn't go through. Try again." },
};

export interface ActionSetup {
  readonly actions: RegisteredActions;
  readonly findPerson: FindPerson;
}

export async function answerAction(
  request: Request,
  name: string,
  { actions, findPerson }: ActionSetup,
): Promise<Response> {
  const action = Object.hasOwn(actions, name) ? actions[name] : undefined;
  if (!action) return respond(refuse("not_found"));
  try {
    return respond(await runAction(request, action, findPerson));
  } catch (error) {
    console.error(`Action ${name} failed: ${describeSafely(error)}`);
    return respond(refuse("server_error"));
  }
}

async function runAction(
  request: Request,
  { contract, handler }: RegisteredAction,
  findPerson: FindPerson,
): Promise<ActionResult<Action>> {
  let result: ActionResult<Action>;
  if (handler.who === "anyone") {
    const input = contract.input.safeParse(await readJson(request));
    if (!input.success) return refuse("bad_input");
    result = await handler.run(input.data);
  } else {
    const token = readSessionToken(request);
    const person = token === undefined ? null : await findPerson(token);
    if (!person) return refuse("not_signed_in");
    const input = contract.input.safeParse(await readJson(request));
    if (!input.success) return refuse("bad_input");
    result = await handler.run(input.data, person);
  }
  return checkResult(contract, result);
}

/** Keeps only what the contract lists, so a private field cannot slip out. */
function checkResult(contract: Action, result: ActionResult<Action>): ActionResult<Action> {
  if (result.ok) return { ok: true, data: contract.output.parse(result.data) };
  const { code, message } = result;
  const isListed = contract.failures.includes(code) || Object.hasOwn(refusals, code);
  if (!isListed || typeof message !== "string" || message.trim() === "") {
    throw new TypeError("A handler gave a failure that is not in its contract");
  }
  return { ok: false, code, message };
}

function readSessionToken(request: Request): string | undefined {
  return /^Bearer (\S+)$/i.exec(request.headers.get("authorization") ?? "")?.[1];
}

/** Undefined when the body is too long, cut off or not JSON. No contract accepts that. */
async function readJson(request: Request): Promise<unknown> {
  if (!request.body) return undefined;
  const chunks: Uint8Array[] = [];
  let length = 0;
  try {
    for await (const chunk of request.body) {
      length += chunk.byteLength;
      if (length > longestBody) return undefined;
      chunks.push(chunk);
    }
    return JSON.parse(Buffer.concat(chunks).toString("utf8")) as unknown;
  } catch {
    return undefined;
  }
}

function refuse(code: CommonFailure): ActionResult<Action> {
  return { ok: false, code, message: refusals[code].message };
}

function respond(result: ActionResult<Action>): Response {
  return Response.json(result, {
    status: result.ok ? 200 : statusOf(result.code),
    headers: { "Cache-Control": "no-store" },
  });
}

/** A section's own failure, like a wrong code, is an expected answer. */
function statusOf(code: string): number {
  return Object.hasOwn(refusals, code) ? refusals[code as CommonFailure].status : 422;
}

/** Logs only what looks like a built-in label and the places in our code. The rest can hold what a person typed. */
function describeSafely(error: unknown): string {
  if (!(error instanceof Error)) return "something other than an error was thrown";
  const name = /^[A-Za-z]{0,60}Error$/.test(error.name) ? error.name : "Error";
  const hasCode =
    "code" in error && typeof error.code === "string" && /^[A-Z][A-Z0-9_]{1,40}$/.test(error.code);
  const stack = error.stack?.replace(error.message, () => "") ?? "";
  const places = stack.split("\n").filter((line) => /^\s+at /.test(line));
  return [hasCode ? `${name} ${String(error.code)}` : name, ...places].join("\n");
}
