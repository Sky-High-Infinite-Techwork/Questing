---
name: merge-gate
description: Use before merging a Questing PR into main, to confirm the review gate, the checks and the reviews all pass or still count on the exact head.
---

# Merge gate

## Finished result

A PR goes into the merge queue only when main's own gate says ready, every required check is green, and someone has looked at the parts the gate can't see, all on the same head. Only Skyy merges to release.

## Steps

1. Read the head, the base and the draft state: `gh api repos/Sky-High-Infinite-Techwork/Questing/pulls/<pr> --jq '[.head.sha, .base.ref, .draft]'`.
2. Look for a hold: a `pause-all` label on any open issue, or a comment on the PR or its job issue that says to wait. A hold wins over green checks. Only whoever set it, or Skyy, lifts it.
3. Run main's copy of the gate: `git fetch origin main && git show origin/main:tools/post-result/post_result.py | python3 - gate --pr <pr>`. It checks:
   - Final critic, shield and probe passes that count on this head (from this head, or from an older one when only main came in since), from seats that did not build it.
   - On a risky PR, two final passes for each of those roles from two different seats, at least one from a different company than the builder, or from a person. When several companies built parts, the checkers together must cover every part that way.
   - A plan-check on a section, a phone-check when `phone-journeys.yml` changed, and both simulated phones when they are needed.
   - No fail from any role.
4. The gate does not check these, so do it yourself, on the same head:
   - Every required check is green, `full-checks` too: `gh api "repos/Sky-High-Infinite-Techwork/Questing/commits/<full sha>/check-runs?per_page=100" --jq '.check_runs[] | [.name, .status, .conclusion]'`. Skipped or cancelled is not green.
   - The changed files are the ones you expect, and the diff does what the PR says.
   - For a section: open the plan-check link. The plan passed its check, and it matches what was built.
   - For a change to `phone-journeys.yml`: the phone-check says what was checked, and it fits the diff.
   - For a section: the phone run covers its main paths, with a signal and with none.
   - The probe's Full checks, Path, Errors tried and Not tested lines fit what the PR changes. The tool only checks they are filled in.
5. If anything is missing, do not merge. Say what is missing on the PR once.
6. Read the head again. If it moved, start over. Then add the PR to the merge queue. Never merge into release.

## Speed

- A docs-only PR into main still needs the three reviews today. A lighter rule for docs-only PRs is a gate change, so it needs its own PR and a decision.
- Do not poll the gate. The review-gate status on the commit changes when results or checks change.
