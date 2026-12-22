# Lessons

The list of things checks and reviews found, and what we changed so they stop happening.

Every build follows [COMPANY-GOAL.md](COMPANY-GOAL.md) and [QUALITY.md](QUALITY.md). This file helps the team get closer to that goal over time.

## Finished result

Each finding becomes one line here. When a lesson repeats, or about once a week, it turns into a lasting guard through a normal pull request. The guide stays short, because stale rules get removed.

## Add a lesson

- Every time a check or review finds something, the seat that fixes it adds one line to the list below, in the same PR as the fix.
- One line has: the date, what was found, why it happened, and the root cause.
- Keep it short and general. No secrets, keys or private details from Questing-Ops.
- Do not add a line for the same finding twice. If it happens again, add the date to the existing line's repeat count instead.

Line format:

```
- 2026-12-22 | what: paid job accepted zero pay | why: only the happy path was tested | root cause: no edge case list in the plan | repeats: 1
```

## Turn lessons into guards

- About once a week, or as soon as one lesson has repeated 3 times, any seat may turn it into a lasting guard.
- A guard is one of: a lint rule, a test, a line in QUALITY.md, or a change to a skill.
- Prefer a guard a machine can check, like a lint rule or a test, over a line of prose.
- The guard goes in through a normal pull request. It is reviewed like any other change.
- No seat edits the rules, QUALITY.md or a skill silently, or only for itself.
- When a lesson becomes a guard, mark its line "guarded" and link the PR.

## Keep it lean

- Remove lessons that are guarded and have not repeated since.
- Remove or loosen a guard that never catches anything, or that blocks good code. Removing a guard goes through a normal PR too.
- Keep QUALITY.md short. If a new line repeats an old one, merge them.

## Lessons list

No lessons yet. The first one is added when a check or review finds something.
