// Takes the password from the inbox page, and lets the browser in when it is right.
import { inboxPassword } from "../../../deploy/test/check-site.ts";
import { db } from "../database.ts";
import { makePass, passCookie, passSeconds, tryPassword } from "../door.ts";

/** In characters. Far more than any real password needs, even with every one of them written as %XX. */
const longestForm = 2000;

export async function POST(request: Request): Promise<Response> {
  const password = inboxPassword(process.env);
  if (!password) return new Response(null, { status: 404 });

  const typed = await readPassword(request);
  if (typed === undefined) return new Response(null, { status: 400 });

  // Render's front door sets this one itself. A visitor could add to X-Forwarded-For, so never use that.
  const address = request.headers.get("cf-connecting-ip");
  const answer = await tryPassword(db, { password, typed, address });
  if (answer !== "open") return goTo(`/test-inbox?answer=${answer}`);

  const pass = makePass(password, new Date());
  return goTo("/test-inbox", {
    "Set-Cookie": `${passCookie}=${pass}; Path=/; Max-Age=${String(passSeconds)}; HttpOnly; Secure; SameSite=Strict`,
  });
}

/** Undefined when it is missing or far too long. It stops reading there, so nobody can fill the memory. */
async function readPassword({ body }: Request): Promise<string | undefined> {
  if (!body) return undefined;
  const decoder = new TextDecoder();
  let form = "";
  for await (const part of body) {
    form += decoder.decode(part, { stream: true });
    if (form.length > longestForm) return undefined;
  }
  return new URLSearchParams(form).get("password") ?? undefined;
}

function goTo(path: string, headers: Record<string, string> = {}): Response {
  return new Response(null, { status: 303, headers: { Location: path, ...headers } });
}
