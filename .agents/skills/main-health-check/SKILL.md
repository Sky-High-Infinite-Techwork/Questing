---
name: main-health-check
description: Use after a merge to main, or once a day, to catch a broken main, new dependency alerts, and rules that must never break.
---

# Main health check

## Finished result

One short note that says whether main is healthy: its checks pass, no new high dependency problem is open, and the rules below still hold. A break becomes one issue with an owner, not a chat message.

## Steps

Work in a clean copy of main.

`.github/workflows/main-health.yml` runs the tests, npm audit and the license check once a day with no AI. When one is red, it opens an issue called "Main health", and it closes that issue when all is green. Read its last run first, then do only what it does not cover: the open alerts and the rules in step 3.

1. CI on main: `gh api "repos/Sky-High-Infinite-Techwork/Questing/actions/runs?branch=main&per_page=20" --jq '.workflow_runs[] | [.name, .status, .conclusion, .head_sha]'`. Look at Phone build on main, and at Full checks for the merge queue (`?event=merge_group&per_page=20`). If one failed, follow [ci-failure-triage](../ci-failure-triage/SKILL.md).
2. Dependencies: follow [dependency-check](../dependency-check/SKILL.md), the open alerts too.
3. Rules that must never break:
   - The gate still refuses a builder's own check, a same-model check on a normal PR, and a final pass from a model that isn't a top one: `python3 -m unittest discover -s tools/post-result -p 'test_*.py'`.
   - OpenRouter still refuses sign-in, payments, the ID check and safety: `python3 -m unittest discover -s tools/openrouter-review -p 'test_*.py'`.
   - No secret files in the repo: `git ls-files | grep -E '(^|/)\.env|\.pem$|\.key$'` prints nothing.
   - Workflows can write only what their job needs: `grep -nE ': write( |$)|write-all' .github/workflows/*.yml`. Five are known and needed: `statuses` in review-gate.yml posts the gate's answer, `issues` in stage-metrics.yml keeps the speed issues, `issues` in main-health.yml keeps the "Main health" issue, `contents` in the publish job of phone-build.yml publishes the test build, and `pull-requests` in start-grok.yml puts a rocket on the ask, so one ask never starts Grok twice. Any other line is a break until its need is written in the workflow and here.
   - Actions from anyone but GitHub are pinned by commit: `grep -nE '^[[:space:]]*(-[[:space:]]+)?uses:' .github/workflows/*.yml | grep -vE '@[0-9a-f]{40}|uses: actions/'` prints nothing.
   - Words people see follow the wording rules in [compliance](../compliance/SKILL.md) step 5: `git grep -niE '\bemployers?\b|1099|\btax' -- app server shared`. Read each line it prints. Only a signed-off line may stay.
   - No release was made by a bot. Only Skyy merges to release.
4. Write the note on the one open issue called "Main health", and update it in place. If the daily check made that issue, comment on it instead, because each run rewrites its text. If there is none yet, open it. Open a new issue only for a new break.

## Output

This repo is public. Give results, not raw logs. For dependency alerts say only "nothing new" or "something new, see Questing-Ops".

```
Main health <date>: ok | broken
- CI on main: ...
- Dependencies: ...
- Rules: ...
```

## Speed

- Steps 1 to 3 are commands, so a script can run them. A seat is needed only when something broke.
- Run it after merges to main, or once a day. Do not run it on every PR.
