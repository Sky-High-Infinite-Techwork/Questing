---
name: plan-check
description: Use when a Questing section PR goes into main, to record that the section plan passed its check and still matches what was built.
---

# Plan check

## Finished result

One plan-check pass that counts on the exact head of a section PR into main, from a seat other than the builder, with a link to the plan's passed check in Questing-Ops.

## Steps

1. Only a branch named `section/<name>` into main needs this. One seat is enough, on a risky PR too.
2. Check the PR body for the builder seat. If it is your seat, pick another PR. Take the lease for role plan-check.
3. Open the section plan in Questing-Ops and the check that passed it. Your model must differ from the one that wrote the plan and from every model that built the PR, on a risky PR too.
4. Compare the plan with what the PR builds. Missing parts, extra parts, or a changed rule are a fail.
5. Post it with the link. The repo is public, so give the link and nothing from the plan:

   ```
   python3 tools/post-result/post_result.py result --pr <pr> --role plan-check --sha <sha> --seat <seat> --provider <provider> --model <model> --verdict pass --notes "Plan check: <link to the plan check comment>"
   ```

6. A new push needs a new plan-check on the new head, unless only main came in and the gate says the old one still counts.

## Speed

- Do it while the simulated phones run, not after.
- If the plan did not change since the last head, only compare the new changes.
