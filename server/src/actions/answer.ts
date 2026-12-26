// Answers one action sent by the app. It checks who is asking and what they sent before any
// section's code runs, and checks the answer before it leaves.
import { constants } from "node:os";

import type { Action, ActionResult, CommonFailure } from "@questing/shared/action";

import type { FindPerson, RegisteredAction, RegisteredActions } from "./handlers.ts";

const { errno } = constants;

/** Far above the longest real input. Photos and videos never travel inside an action. */
const longestBody = 100_000;

const refusals: Record<CommonFailure, { status: number; message: string }> = {
  not_signed_in: { status: 401, message: "Please sign in and try again." },
  not_allowed: { status: 403, message: "You can't do that." },
  not_found: { status: 404, message: "We couldn't find that. Update the app and try again." },
  bad_input: { status: 400, message: "Something is missing or not right. Check it and try again." },
  too_many_tries: { status: 429, message: "Too many tries. Wait a bit and try again." },
  // A handler can fail after it saved something, so this never says that nothing happened.
  server_error: {
    status: 500,
    message: "Something went wrong, so this may not have gone through. Check before you try again.",
  },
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
function checkResult(contract: Action, result: unknown): ActionResult<Action> {
  if (typeof result === "object" && result !== null && "ok" in result) {
    if (result.ok === true && "data" in result) {
      return { ok: true, data: contract.output.parse(result.data) };
    }
    if (
      result.ok === false &&
      "code" in result &&
      typeof result.code === "string" &&
      (contract.failures.includes(result.code) || Object.hasOwn(refusals, result.code)) &&
      "message" in result &&
      typeof result.message === "string" &&
      result.message.trim() !== ""
    ) {
      return { ok: false, code: result.code, message: result.message };
    }
  }
  throw new TypeError("A handler gave an answer that is not in its contract");
}

function readSessionToken(request: Request): string | undefined {
  return /^Bearer (\S+)$/i.exec(request.headers.get("authorization") ?? "")?.[1];
}

/**
 * Undefined when the body is too long, cut off or not JSON. No contract accepts that.
 * Asking for the JSON type also stops other websites from sending actions through a visitor's browser.
 */
async function readJson(request: Request): Promise<unknown> {
  if (!/^application\/json\b/i.test(request.headers.get("content-type") ?? "")) return undefined;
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

/** Error kinds and codes from our tools. Nothing else is logged, because it can hold what a person typed. */
const knownErrors = new Set([
  "Error",
  "TypeError",
  "RangeError",
  "ReferenceError",
  "SyntaxError",
  "AbortError",
  "TimeoutError",
  "ZodError",
  "PrismaClientInitializationError",
  "PrismaClientKnownRequestError",
  "PrismaClientUnknownRequestError",
  "PrismaClientValidationError",
]);

function describeSafely(error: unknown): string {
  if (!(error instanceof Error)) return "something other than an error was thrown";
  const name = knownErrors.has(error.name) ? error.name : "unknown error";
  const code = "code" in error && isKnownCode(error.code) ? ` ${error.code}` : "";
  return [name + code, ...placesInServer(error)].join("\n  at ");
}

/** Prisma's codes, like P2002, and the system's, like ECONNREFUSED. */
function isKnownCode(code: unknown): code is string {
  return typeof code === "string" && (/^P\d{4}$/.test(code) || Object.hasOwn(errno, code));
}

/**
 * The file, line and column of each step inside the server's folder. A stack starts with the error's
 * message, so it is cut off first. When it cannot be found there, no places are logged.
 */
function placesInServer({ stack = "", message }: Error): string[] {
  const start = `${/^[^\n:]*: /.exec(stack)?.[0] ?? ""}${message}\n`;
  if (message === "" || !stack.startsWith(start)) return [];
  const folder = `${process.cwd()}/`;
  return stack
    .slice(start.length)
    .split("\n")
    .flatMap((line) => {
      const place = /^ {4}at (?:.* \()?(?:file:\/\/)?(\/[\w./@[\]-]+:\d+:\d+)\)?$/.exec(line)?.[1];
      return place?.startsWith(folder) ? [place.slice(folder.length)] : [];
    });
}
