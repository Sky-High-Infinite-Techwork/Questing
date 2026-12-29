---
name: main-health-check
description: Use after a merge to main, or once a day, to catch a broken main, new dependency alerts, and rules that must never break.
---

# Main health check

## Finished result

One short note that says whether main is healthy: its checks pass, no new high dependency alert is open, and the invariants below still hold. A break becomes one issue, not a chat message.

## Steps

1. CI on main: `gh run list --branch main --limit 20`. Look at Phone build on main, and Full checks in the merge queue. If one failed, follow [ci-failure-triage](../ci-failure-triage/SKILL.md).
2. Dependencies: `npm audit` on main, and the open Dependabot alerts. Follow [dependency-check](../dependency-check/SKILL.md).
3. Invariants, rules that must never break:
   - The gate on main still refuses a builder's own check, a same-model check on a normal PR, and a non-top-model final pass: `python3 -m unittest discover -s tools/post-result -p 'test_*.py'`.
   - OpenRouter still refuses sign-in, payments, the ID check and safety: `python3 -m unittest discover -s tools/openrouter-review -p 'test_*.py'`.
   - No secret files in the repo: `git ls-files | grep -E '(^|/)\.env|\.pem$|\.key$'` prints nothing.
   - Workflows keep `permissions` read-only and pin actions by commit.
   - Words people see follow the wording rules in [compliance](../compliance/SKILL.md) step 5: `git grep -niE '\bemployers?\b|1099|\btax' -- app server shared`.
   - No release was made by a bot. Only Skyy merges to release.
4. Write the note on one pinned issue, "Main health", and update it in place. Open a new issue only for a new break.

## Output

```
Main health <date>: ok | broken
- CI on main: ...
- Dependencies: ...
- Invariants: ...
```

## Speed

- No AI is needed for steps 1 to 3. A seat reads the note only when something broke.
- Run it after merges to main, or once a day. Do not run it on every PR.
