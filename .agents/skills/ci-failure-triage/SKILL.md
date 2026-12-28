---
name: ci-failure-triage
description: Use when a GitHub Actions check fails on a Questing PR or on main, to find the cause fast and send it to the right fix.
---

# CI failure triage

## Finished result

Each failed check is sorted into one cause: the PR's code, a flaky run, a broken workflow or runner, or main already broken. The cause and the next step are written on the PR or an issue.

## Steps

1. Find the failed runs: `gh pr checks <pr>`, or for main `gh run list --branch main --limit 20`.
2. Read the failed step: `gh run view <run id> --log-failed`.
3. Sort it:
   - Code: the log shows a test, lint, type or build error in the changed files. Send it to the fix-round skill.
   - Flaky: the same commit passed before, or the log shows a lost emulator, adb or network reply. Run it again once on the same head: `gh run rerun <run id> --failed`. Reviews of that head still count.
   - Workflow or runner: the failure is in setup, a download or a cache. Say so on the PR. Do not change app code to get past it.
   - Main already broken: main fails the same check without this PR. Open or update one issue for main, and link it.
4. Never skip, loosen or delete a test or check to get green.
5. If the same failure comes back twice after a rerun, treat it as real and find the cause.

## Output

```
CI triage: <check name> on <full sha>
Cause: code | flaky | workflow | main broken
Evidence: <one log line>
Next: <fix round | rerun | issue link>
```

## Speed

- Read only the failed step log, not the whole run.
- Rerun only the failed jobs.
