// Takes the password from the inbox page, and lets the browser in when it is right.
import { inboxPassword } from "../../../deploy/test/check-site.ts";
import { db } from "../database.ts";
import { makePass, passCookie, passSeconds, tryPassword } from "../door.ts";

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

async function readPassword(request: Request): Promise<string | undefined> {
  const form = await request.formData().catch(() => undefined);
  const typed = form?.get("password");
  return typeof typed === "string" ? typed : undefined;
}

function goTo(path: string, headers: Record<string, string> = {}): Response {
  return new Response(null, { status: 303, headers: { Location: path, ...headers } });
}
