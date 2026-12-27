// Proves the app, the server and the pull request are one and the same commit.
import type { Relay } from "./relay.ts";
import { waitUntil } from "./wait.ts";

export interface Commits {
  readonly "the pull request": string | undefined;
  readonly "the app file": string | undefined;
  readonly "the running app": string | undefined;
  readonly "the server": string | undefined;
}

/** A missing or "unknown" commit is never a match. */
export function checkSameCommit(commits: Commits): void {
  const all = Object.entries(commits) as [string, string | undefined][];
  const first = all[0]?.[1] ?? "";
  if (/^[0-9a-f]{40}$/.test(first) && all.every(([, commit]) => commit === first)) return;
  const list = all.map(([who, commit]) => `- ${who}: ${commit || "missing"}`);
  throw new Error(`These must all be the same commit:\n${list.join("\n")}`);
}

/**
 * Waits for the server to answer the app itself, then compares the commits. A request that got no
 * answer proves nothing, so `after` is how many answers there were before this part of the journey.
 */
export async function checkServerAnswersApp(
  relay: Pick<Relay, "buildAnswers">,
  after: number,
  known: Pick<Commits, "the pull request" | "the app file">,
  limitMs = 30_000,
): Promise<void> {
  await waitUntil("the server to answer the app", limitMs, () => relay.buildAnswers.length > after);
  for (const { appCommit, serverCommit } of relay.buildAnswers.slice(after)) {
    const commits = { ...known, "the running app": appCommit, "the server": serverCommit };
    checkSameCommit(commits);
    console.info("All the same commit:", commits);
  }
}
