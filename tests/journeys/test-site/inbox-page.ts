// Reads the test site's inbox page the way Skyy does: type the password, then look for the code.
import assert from "node:assert/strict";

/** The page behind the password. */
export async function openInbox(url: string, password: string): Promise<string> {
  const opened = await fetch(`${url}/test-inbox/open`, {
    method: "POST",
    redirect: "manual",
    body: new URLSearchParams({ password }),
  });
  const [cookie = ""] = (opened.headers.get("set-cookie") ?? "").split(";");
  assert.ok(cookie, "The inbox didn't take the password.");
  const page = await fetch(`${url}/test-inbox`, { headers: { Cookie: cookie } });
  assert.equal(page.status, 200);
  return page.text();
}

/** The newest code a person sees on the page. */
export function codeOn(page: string): string {
  const seen = page.replace(/<(script|style)[^]*?<\/\1>|<[^>]*>/g, " ");
  const [code] = /\b\d{6}\b/.exec(seen) ?? [];
  // Never shows the page here: a run's log is public.
  if (code === undefined) throw new Error("There is no code on the inbox page.");
  return code;
}
