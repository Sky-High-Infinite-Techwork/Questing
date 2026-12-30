---
name: openrouter-review
description: Use when a Questing PR needs a check from another company, and neither Grok nor the other native provider has answered, so an outside model on OpenRouter has to do it.
---

# OpenRouter review

## Finished result

Critic, shield and probe results on the exact head, from a model whose maker did not build the PR, posted by the script. Skyy starts nothing by hand.

## When to use it

1. The PR is a risky section PR into main, and the gate still needs a pass from another company.
2. Grok was asked first and is out of usage, or has no lease on this head 5 minutes after a complete ask. The other native provider (GPT for Claude's work, Claude for GPT's) was asked too, and also has no lease after 5 minutes. `tools/post-result/wake.py` sends the ask and shows if it was taken.
3. The PR does not touch sign-in, payments, the ID check or safety features. See the limit below.
4. The normal checks are green on the head. Do not spend a review on a red PR.

It does one of the two seats. The other seat is a fresh session of a provider that is working, on a model that did not build the PR.

## The limit

Checks on sign-in, payments, the ID check and safety features never go to OpenRouter. They wait for GPT, Grok or Claude, whichever is from another company than the builder, or a human.

The script refuses such a PR before it sends anything. It lets through only a short list of places that are clearly ordinary, like the app's look, the shared look pieces that hold no rule from those areas, and the map, and refuses everything else. A whole section's PR gets through only when every file in it is on that list and no job under the section names one of the four areas. There is no way to skip this. Ask one of the checkers above, and never reword or split a PR to get past it.

## Steps

1. Go to an up-to-date checkout of `main`. The script refuses to post from a changed copy.
2. Run it. It takes 2 to 25 minutes, so run it in the background and check on it:

   ```
   python3 tools/openrouter-review/openrouter_review.py --pr <pr> --final --post
   ```

3. Read the exit code. 0: every role passed. 2: a role failed, so check each problem, then follow the fix-round skill. 1: no result, and the last line says why. If it says the PR may not go to OpenRouter, stop here and ask a checker it names.
4. After any other 1, fix the cause and run it once more. If it had already taken its leases, wait until they run out, 30 minutes after they were taken. If it still ends with 1, say so on the PR and leave the PR open. Never post a result for it by hand.
5. The model can't see the private plan, so it may fail something the plan decided on purpose. If the plan settles a problem, say it is a decision in a comment beside that code, without copying private text. That makes a new version to check. Never ignore a fail or post over it.
6. Run the gate as usual. This skill never merges.

## Example

On a version of PR #115 with a known bug, the reviewer failed it and named the right line and fix, for $0.11. On the fixed version it passed all three roles, for $0.14. On all of PR #113 it found three real problems the earlier checks missed, and one that the plan had decided on purpose, for $0.67.

## How to check the result

- The results say `Provider: openrouter`, name the model, and list the commands the script saw it run.
- Read "Not checked", which the probe calls "Not tested". This reviewer reads code and runs tests. It cannot judge how a screen looks, so a section with screens also needs the other seat to look at them.

More detail is in [tools/openrouter-review/README.md](../../../tools/openrouter-review/README.md).
