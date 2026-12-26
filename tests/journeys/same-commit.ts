// Proves the app, the server and the pull request are one and the same commit.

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
