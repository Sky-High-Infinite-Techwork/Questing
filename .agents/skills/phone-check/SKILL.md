---
name: phone-check
description: Use when a Questing PR into main changes .github/workflows/phone-journeys.yml, to confirm the changed phone run still opens the app and can still fail.
---

# Phone check

## Finished result

One phone-check pass that counts on the exact head, from a seat other than the builder, saying the changed phone run is still honest.

## Steps

1. Needed when a PR into main changes `.github/workflows/phone-journeys.yml`, or has too many files for GitHub to list. The PR runs its own copy of that file, so two green phones do not prove it alone.
2. Check the builder seat, then take the lease for role phone-check. Use a different model from the builder.
3. Read the workflow diff. Confirm both phones still install and open the real app, still run the journeys, and still fail when a journey fails.
4. Look for anything that hides a failure: `continue-on-error`, `|| true`, a skipped step, a shorter journey list, or a proof upload that passes when empty.
5. Post it:

   ```
   python3 tools/post-result/post_result.py result --pr <pr> --role phone-check --sha <sha> --seat <seat> --provider <provider> --model <model> --verdict pass --notes "Phone run: <what you checked>"
   ```

## Speed

- Read only the workflow diff and the journey list, not the whole run.
