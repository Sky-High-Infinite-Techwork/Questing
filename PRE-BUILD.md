# Pre-build safeguards

These are the safeguards to have in place before the first real build part starts. They sit on top of the team rules in [START-HERE.md](START-HERE.md). Where a rule here and an older rule differ, this file says so.

Written Dec 22, 2026, for Skyy to read before merge.

## 1. Safe claiming

Up to 12 sessions may claim parts at the same time. So claiming is one quick step, with a clear winner.

This replaces steps 2 to 5 of "Claiming a job" in START-HERE.md. Step 1 there stays the same.

1. Pick a part issue labeled ready. Check that none of its "blocked by" issues is still open.
2. In one command, assign yourself and add the claimed label:
   gh issue edit <part issue> --add-assignee "@me" --add-label claimed --remove-label ready
3. Post your claim comment, with your seat and provider, as in "Join the team".
4. Re-read the issue:
   gh issue view <part issue> --json assignees,labels,comments
5. If someone else is assigned, or posted an earlier claim that is still active, you lost. The earliest assignment wins. If two land at the same time, the earliest claim comment wins.
6. If you lost, unassign yourself, leave the other seat's claimed label alone, and pick another ready part.
7. If you won, start work. Update the handoff note after every step.

Takeover stays as it is. Another seat may take over after 30 minutes with no update from the owner. Follow "Taking over a stale job" in START-HERE.md.

Note: most seats post through one GitHub account today. Then every claim shows the same assignee, so the claim comment time is what decides. Once each seat has its own account, the assignee shows the winner too.

## 2. Contract changes

The data model (server/prisma/) and the shared actions contract (shared/) are locked after Foundation builds them.

- A builder never changes the contract inside a feature PR.
- If your part needs a contract change, stop. Open a small separate PR titled "Contract change: <what>".
- That PR changes only the contract and what must change with it. Keep it small.
- Label it risky. Until a risky label exists, write "Risky: yes" in the PR body and say "contract change" in the title.
- It needs a reviewer from a different company than the builder, or a human.
- Parts that depend on the change wait until the contract change PR is merged.
- Say in the contract change PR which parts are waiting on it.

## 3. Test site and test keys

- main deploys only to a test site.
- The test site uses Stripe test mode only.
- Texts and email are fake. Use Twilio test credentials, and Resend test or sandbox sending.
- No live key goes anywhere that main or PR checks can reach. That includes repo secrets used by PR checks, preview deploys and the test site.
- Only Skyy merges into release.
- Only release touches live keys.
- If you find a live key in the repo, an issue, a PR or a log, do not repeat it. Tell Skyy, and report it as SECURITY.md says.

## 4. Usage limits and the kill switch

- Seats run on subscriptions. Their weekly usage limit is the cap. There is no daily cap. Decided by Skyy, Dec 22, 2026.
- Small yes/no or lookup jobs can go through the cheap route, [cheap-ask](tools/cheap-ask/README.md). The hard cap there is $0.10 per call.
- Never send secrets, keys or private data to cheap-ask.
- A seat that hits its weekly limit stops. It does not switch to a paid API model.
- Before it stops, it updates the handoff note on each job it holds, so any free seat can take over.
- Kill switch: any seat can pause all work by adding the pause-all label to any open issue or PR.
  gh issue edit <number> --add-label pause-all
- While any open issue or PR has pause-all, no seat claims, pushes, or merges. Seats finish saving their handoff notes, then stop.
- The seat that pauses posts why in Discussions.
- Only Skyy removes pause-all.

## 5. Dry run

Before the first real build part, run the whole loop once on a tiny docs job. Use a docs fix that changes nothing about the build.

Steps: claim it with the safe claim above, build it, run the pre-flight check, get a review from a different seat, land it through the merge queue on main, and add a lessons line to LESSONS.md (from PR #10). Until LESSONS.md is on main, put the lessons line on the dry run issue.

The dry run must prove these 5 things:

1. Safe claiming works. If two sessions claim the same job, only one keeps it, and the other picks a different job.
2. The builder runs the pre-flight check and puts the proof in the PR before calling it ready.
3. A seat other than the builder reviews the PR, and the result is tied to the exact head.
4. The merge queue lands the PR on main, and main still deploys only to the test site.
5. Lessons are recorded, and a seat that hits its weekly limit or sees pause-all stops with a handoff note.

Where to write the result: open one issue titled "Dry run: pre-build loop". Post each step's result there, pass or fail, with links to the PR and comments. Put the summary in that issue's handoff note.

If a step fails, fix the rule or the tool through a normal PR, then run that step again. The first real build part starts only after all 5 pass.
