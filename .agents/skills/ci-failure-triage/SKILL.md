---
name: ci-failure-triage
description: Use when a GitHub Actions check fails on a Questing PR or on main, to find the cause fast and send it to the right fix.
---

# CI failure triage

## Finished result

Each failed check has one cause backed by evidence, or is marked "cause not proven" and stays open. It has one issue and one owner, and the next step is written there. A green rerun never closes it. This is "Fix the cause, not the symptom" in START-HERE.md, applied to a failed check.

## Steps

1. Find the failed checks on the exact head. These calls work in every session, cloud ones too:

   ```
   gh api "repos/Sky-High-Infinite-Techwork/Questing/commits/<full sha>/check-runs?per_page=100" --jq '.check_runs[] | select(.conclusion=="failure") | [.name, .details_url]'
   ```

   The number after `/actions/runs/` in the link is the run id. For main: `gh api "repos/Sky-High-Infinite-Techwork/Questing/actions/runs?branch=main&status=failure&per_page=20" --jq '.workflow_runs[] | [.id, .name, .head_sha]'`.
2. Read the failed step's log. The number after `/job/` in the link is the job id: `gh api repos/Sky-High-Infinite-Techwork/Questing/actions/jobs/<job id>/logs`.
3. Look for the same failure in open and closed issues. If there is one, add to it. If not, open one with an owner.
4. Sort it:
   - Code: a test, lint, type or build error that the PR's changes explain. Send it to the fix-round skill.
   - Flaky: the same commit both passed and failed. Something is wrong in the app, the test or the runner, and it has to be found.
   - Workflow or runner: the failure is in setup, a download or a cache. Say so on the PR. Do not change app code to get past it.
   - Main already broken: main fails the same check without this PR. Use the one issue for main, and link it.
5. A rerun of the failed jobs on the same head is allowed when it helps find the cause. Write both runs on the issue. A green rerun is evidence, not a fix: the issue stays open until the cause is proven and a check would catch it next time. Hold the affected PR until then.
6. Never skip, loosen or delete a test or check to get green, and never add a retry or a longer wait to hide a failure.

## Output

This repo is public, so write a short summary in your own words. Never paste raw log lines that hold a token, a private address, an email, account data or a security alert. Point to the run instead.

```
CI triage: <check name> on <full sha>
Cause: code | flaky | workflow | main broken | not proven
Evidence: <what the log shows, in your words>, <link to the run>
Owner: <seat>, on issue #<n>
Next: <fix round | what to test next | who acts>
```

## Speed

- Read only the failed step's log, not the whole run.
- Rerun only the failed jobs.
