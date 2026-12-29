// Describes an error for the logs without anything a person typed.
import { constants } from "node:os";

const { errno } = constants;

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

export function describeSafely(error: unknown): string {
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
