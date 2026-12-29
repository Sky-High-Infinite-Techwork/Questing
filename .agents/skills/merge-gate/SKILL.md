---
name: merge-gate
description: Use before merging a Questing PR into main, to confirm the review gate, the checks and the reviews all pass on the exact head.
---

# Merge gate

## Finished result

A PR merges into main only when main's own gate says ready on the exact head, and the probe's four lines fit what the PR changes. Only Skyy merges to release.

## Steps

1. Read the head: `gh pr view <pr> --json headRefOid,baseRefName,isDraft`.
2. Run main's copy of the gate: `git fetch origin main && git show origin/main:tools/post-result/post_result.py | python3 - gate --pr <pr>`.
3. Ready means: full-checks green, critic, shield and probe final passes from seats other than the builder, a second checker from another company on a risky PR, plan-check on a section PR, both simulated phones green when needed, and no fail from any role.
4. Read the probe's Full checks, Path, Errors tried and Not tested lines. The tool only checks they are filled in.
5. If the gate is not ready, do not merge. Say what is missing on the PR once.
6. Merge through the merge queue. Never merge into release.

## Speed

- A docs-only PR into main still needs the three reviews today. A lighter rule for docs-only PRs is a gate change, so it needs its own PR and a decision.
- Do not poll the gate. The review-gate status on the commit changes when results or checks change.
