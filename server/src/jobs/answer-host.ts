// Answers the host's call, once a minute, to run the jobs that are due. Only the host has the key.
import { createHash, timingSafeEqual } from "node:crypto";

import { describeSafely } from "../actions/describe-safely.ts";
import { type JobSetup, runJobs } from "./run-jobs.ts";

/** Without the right key, or when none is set, it looks as if there is nothing here. */
export async function answerHost(
  request: Request,
  { jobsKey, ...setup }: JobSetup & { readonly jobsKey: string | undefined },
): Promise<Response> {
  const sent = /^Bearer (\S+)$/i.exec(request.headers.get("authorization") ?? "")?.[1];
  if (!jobsKey || !sent || !isSame(sent, jobsKey)) return new Response(null, { status: 404 });
  try {
    await runJobs(setup);
    return new Response(null, { status: 204 });
  } catch (error) {
    console.error(`Running the jobs failed: ${describeSafely(error)}`);
    return new Response(null, { status: 500 });
  }
}

/** Takes as long for a wrong key as for the right one, so the time gives nothing away. */
function isSame(a: string, b: string): boolean {
  const [first, second] = [a, b].map((text) => createHash("sha256").update(text).digest());
  return first !== undefined && second !== undefined && timingSafeEqual(first, second);
}
