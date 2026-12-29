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
- 2026-12-22 | what: paid job accepted zero pay | why: only the happy path was tested | root cause: no edge case list in the plan | role: builder | repeats: 1
```

## Turn lessons into guards

- About once a week, or as soon as one lesson has repeated 3 times, any seat may turn it into a lasting guard.
- Put the guard where it belongs, in this order:
  1. If a machine can catch it, make it a lint rule or a test.
  2. If it needs judgment, add it to the skill of the role that made the mistake. A builder mistake goes in the builder skill. A review miss goes in the code-review skill. The same goes for the other roles.
  3. Add it to QUALITY.md only if every role needs the line.
- A lesson may add the role that made the mistake, so the guard lands in the right skill.
- The guard goes in through a normal pull request. It is reviewed like any other change.
- No seat edits the rules, QUALITY.md or a skill silently, or only for itself.
- When a lesson becomes a guard, mark its line "guarded" and link the PR.

## Keep it lean

- Remove lessons that are guarded and have not repeated since.
- Remove or loosen a guard that never catches anything, or that blocks good code. Removing a guard goes through a normal PR too.
- Keep QUALITY.md and the skills short. If a new line repeats an old one, merge them.
- The weekly skills check in [.agents/skills/skills-check/SKILL.md](.agents/skills/skills-check/SKILL.md) also looks at these lessons.

## Lessons list

- 2026-12-26 | what: a mistyped color passed the contrast test | why: its ratio was NaN, and NaN is never below the limit | root cause: the test helper did not check its input | role: builder | repeats: 1
- 2026-12-26 | what: a tab tapped right after opening could animate with Reduce Motion on | why: the setting is read a moment late, and the code assumed it was off until then | root cause: no test for the time before a phone setting is known | role: builder | repeats: 1
- 2026-12-26 | what: a card hold retried after its release came back as if it were live | why: the retry check compared the amount but not the state | root cause: no test for a retry after each final state | role: builder | repeats: 1
- 2026-12-26 | what: the stated Node minimum could not run the TypeScript tests | why: checks only ran on the newest Node 22 | root cause: no check ran on the oldest version we promise | role: builder | repeats: 1 | guarded: soft checks run on the minimum
- 2026-12-26 | what: the merge gate counted one checker's repeated pass as two checkers | why: it counted comments, not seats | root cause: no test for the same seat posting twice | role: builder | repeats: 1
- 2026-12-26 | what: a failed action could send the app private fields its handler left on the result | why: only the success path was checked against the contract | root cause: no test for extra fields on the failure path | role: builder | repeats: 1
- 2026-12-26 | what: the merge gate counted a job that only mentioned a PR as its builder, so good reviews stopped counting | why: every mention was treated as proof of building | root cause: no test for another job's note naming the PR in passing | role: builder | repeats: 1 | guarded: post-result tests
- 2026-12-26 | what: the app said an action was not sent when only the reply was lost | why: no answer was treated as not done | root cause: no test for the server finishing before the signal drops | role: builder | repeats: 1
- 2026-12-26 | what: error details were logged when their spelling looked harmless | why: a pattern was used where a list of known labels was needed | root cause: the log had no list of what may be written | role: builder | repeats: 1
- 2026-12-26 | what: a gateway page or an unreadable reply still told people their action failed | why: the earlier fix covered only a missing reply | root cause: no list of every way an outcome can be unknown | role: builder | repeats: 1
- 2026-12-26 | what: a guard that looks for risky words missed the real block rules in posting | why: its tests used made-up lines, not the lines of the code it protects | root cause: no rule to test a word guard with real code | role: builder | repeats: 1 | guarded: openrouter-review tests
- 2026-12-26 | what: the wake-up tool kept misjudging old review asks, six rounds in a row | why: it guessed from a hand-written comment whether it had started anyone, which a comment does not show | root cause: it relied on other people's text and not on a mark it writes itself | role: builder | repeats: 1 | guarded: wake tests
- 2026-12-26 | what: a review request timed out before a green iPhone check finished | why: the wait ended after 20 minutes | root cause: the timeout did not account for the phone job and its queue | role: builder | repeats: 1 | guarded: wake tests
- 2026-12-28 | what: a one-minute limit could run to minutes, and an answer after the limit still counted | why: the clock started after the first command, and each blocking command had its own longer limit | root cause: no single deadline shared by every step, and no test with slow commands | role: builder | repeats: 1 | guarded: simulated-root tests
- 2026-12-28 | what: a section PR showed as merged while none of its files reached main | why: a trial had joined the section's branch, the real fix reused the trial's branch and undid the code but kept its history, and main keeps full history, so the section's commits counted as merged | root cause: nobody checked which commits the PR would carry into main, only its file changes. Start a real PR from main, never from a trial branch, and read `git log origin/main..HEAD` before it is queued | role: builder | repeats: 1
- 2026-12-28 | what: a message the wake-up tool writes still told builders to just run a failed phone again after the rule changed | why: only the three files named in the job were updated | root cause: the search for the old rule covered the guides and not the text the tools write | role: builder | repeats: 1 | guarded: wake tests
- 2026-12-28 | what: the first fix to that message banned every rerun, though the rule allows one to help find the cause | why: the new line was stricter than the playbook, and no test compared the two | root cause: not proven | role: builder | repeats: 1 | guarded: wake tests
- 2026-12-28 | what: three fixes in a row to the search for a section's builders each left the next gap: a branch in between, a section inside the section, a reopened job in between | why: each fix answered the case the checker found | root cause: whether to look below something and whether it counts were one decision, so whatever did not count also hid what was under it | role: builder | repeats: 1 | guarded: post-result tests
- 2026-12-28 | what: the job dispatcher dropped review roles, released the wrong claims, and asked reviewers onto outside pull requests | why: its tests used made-up labels and never ran the live path | root cause: the release and ask rules were not checked against the real board labels and comment shapes | role: builder | repeats: 2 | guarded: dispatcher tests
- 2026-12-28 | what: a job released once could not be claimed again | why: the retry treated any later claim as an unfinished release | root cause: the retry keyed on a release mark that stays on the issue after the claim changes | role: builder | repeats: 1 | guarded: dispatcher tests
- 2026-12-28 | what: a new claim lost its labels before the claim comment, and a second release posted no comment | why: the retry looked only for a claim comment, and the release looked for any old release mark | root cause: a claim can start with labels alone, and each release needs its own mark | role: builder | repeats: 1 | guarded: dispatcher tests
- 2026-12-28 | what: the open-PR activity test failed once the clock moved past the fixed test time | why: the test used a frozen "now", and the dispatcher uses the real clock | root cause: a main() test measured a fresh pull request against a time that goes stale | role: builder | repeats: 1 | guarded: dispatcher tests
- 2026-12-28 | what: a change to a tool and its test was called ready with only its own tests run locally, not lint, types, app tests and builds | why: the builder skipped them because no app file changed | root cause: the exception for docs covers Markdown only, and the builder did not check that before using it | role: builder | repeats: 1
- 2026-12-28 | what: after main renamed the builder-line readers, the dispatcher crashed and its fake GitHub could not answer the new builder check | why: the merge kept both scripts, and the dispatcher still called the old names | root cause: no test ran the dispatcher against the post-result module from the same merge | role: builder | repeats: 1 | guarded: dispatcher tests
- 2026-12-28 | what: a late note from a seat brought its dead lease back, so a free check place looked taken | why: any later note counted, however long the gap before it | root cause: the rule was written as "newest note", and the only test of a dead lease had no notes at all | role: builder | repeats: 1 | guarded: post-result tests
- 2026-12-28 | what: the daily delay check marked a round done before the asks went out, used a stranger's issue with the same title, and treated pull-request wake labels as an issue start path | why: the first version copied the review wake shape and posted the round mark first | root cause: no recovery for a half-finished round, no trusted-author check on the issue, and no written start path for seats that listen on pull requests | role: builder | repeats: 1 | guarded: daily-delay tests
- 2026-12-28 | what: a late daily delay check still posted round 2 with no answers, and replies that landed before the round line were never quoted | why: the late skip looked only at a missing issue, and answers counted only after the round line | root cause: the wait was tied to the clock hour, not to when round 1 actually started, and Cheap ask's comment did not start with its tag | role: builder | repeats: 1 | guarded: daily-delay tests
- 2026-12-28 | what: the daily delay check skipped a new day from expired usage rows, sent round 2 to a seat that had since stopped, and named the private skip reason in public | why: it read the first weekly percent, reused the round 1 audience, and wrote the usage reason on the issue | root cause: usage rows were not checked against their reset time, round 2 did not recheck who can still answer, and skip text was not neutral | role: builder | repeats: 1 | guarded: daily-delay tests
- 2026-12-29 | what: a section's pull request could be cleared for an outside model although a job under it would be refused | why: the parts were read only to prove it is a section, and the test for a part's title also named that part in the pull request, so another check caught it | root cause: a new way through a guard was opened without listing everything the old way checks | role: builder | repeats: 1 | guarded: openrouter-review tests, which name only the section
- 2026-12-29 | what: new review skills told the probe to trust GitHub's green checks, let a green rerun close a failure, and sent reviewers to the pull request's own copy of the review rules | why: the speed-ups were written as short lines and not compared with the rules they touch | root cause: no step to read a skill change against START-HERE.md and the gate's own list before review | role: builder | repeats: 1 | guarded: wake.py tests for the last one, the rest by review
- 2026-12-29 | what: a stuck-job release erased a live check-in, a pause, a human claim, and a blocked job | why: the dispatcher decided from the first issue list and wrote later without reading again | root cause: the release did not re-check the claim at the write | role: builder | repeats: 2 | guarded: dispatcher tests
- 2026-12-29 | what: a stuck claim in evaluation was released as ready | why: the release skipped review and blocked jobs, and did not treat evaluation as a hold | root cause: the hold list did not include every label that means the job is waiting | role: builder | repeats: 1 | guarded: dispatcher tests
- 2026-12-29 | what: the dispatcher asked a capped Claude seat | why: only Grok's board row was read | root cause: the cap check was written for one seat, not for every seat on the board | role: builder | repeats: 1 | guarded: dispatcher tests
- 2026-12-29 | what: a stuck-job release kept going after a second owner, a closed issue, a needs-skyy hold, or a same-second check-in | why: the owner check read one label, the issue state was not read, and same-second events were treated as older | root cause: the release compared a partial snapshot, and GitHub times are only whole seconds | role: builder | repeats: 1 | guarded: dispatcher tests
- 2026-12-29 | what: five rounds of fixes to the stuck-job release each left another race, the last in jobs whose pull request goes into a section branch | why: every round added one more check before the writes | root cause: the script took a claim away from several separate reads and writes, so work could always land in between | role: builder | repeats: 5 | guarded: dispatcher tests, and the script now only reports a stuck job
- 2026-12-29 | what: a reviewer that took one role hid the other roles it was asked for, so nobody else was ever asked | why: the dispatcher asked "has this seat started?" once for the whole ask | root cause: work is taken one role at a time, but the script kept one yes or no per seat | role: builder | repeats: 1 | guarded: dispatcher tests
- 2026-12-29 | what: outsiders' comments could hold off or repeat a stuck notice, and a refused ask was tried again on every run | why: the job's own updated time counted as work, and nothing remembered a refusal between runs | root cause: a signal anyone can move was read as team work, and the first fix left the same signal on linked pull requests. The cost of a run was never counted against the hourly limit | role: builder | repeats: 1 | guarded: dispatcher tests
- 2026-12-29 | what: a file named check-runs got the second try with the spare token that only the check list should get | why: the address was tested for a piece of text | root cause: a rule about which token may be used matched part of an address, not the whole endpoint, and the tests had no address with the same last name | role: builder | repeats: 1 | guarded: post-result tests
- 2026-12-29 | what: a pull request went to review with test totals but no exact-commit pre-flight record | why: the builder ran the checks and wrote a short summary | root cause: the last step of the pre-flight check in QUALITY.md was skipped | role: builder | repeats: 1
- 2026-12-29 | what: a review ask whose label GitHub refused was posted again on every try, woke nobody, and told the caller to repeat it | why: the count of asks skipped every ask without its label, and each failure gave the same advice | root cause: a confirmed no and an unclear answer were treated alike, and a refusal ended the work without naming who takes it next | role: builder | repeats: 1 | guarded: wake.py and seats.py tests
- 2026-12-29 | what: a seat that finished the critic was never named for the probe, so a review with a free checker was sent to evaluation | why: "has this seat been tried?" was one yes or no for all roles | root cause: the dispatcher had this same fault the same day, and its lesson was not applied to the new code | role: builder | repeats: 2 | guarded: wake.py tests, each role on its own
- 2026-12-29 | what: a seat that was out or switched off still got the ask and its label, and a plan from a seat that may not evaluate made work ready | why: the switches were read only where the next seat is suggested, and the plan's author was not looked up | root cause: a rule was added to the advice and not to the step that acts on it | role: builder | repeats: 1 | guarded: wake.py and seats.py tests
- 2026-12-29 | what: a critic result hid that the same seat's probe had waited over 2 hours, so the probe never moved to the next seat | why: roles were judged alone, but their clock still came from the seat's last answer for any role | root cause: the earlier fix for judging roles alone changed one use of the shared answer and did not search for the others | role: builder | repeats: 3 | guarded: wake.py tests, one clock for each role
