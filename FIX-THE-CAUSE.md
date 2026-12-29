# Fix the cause, not the symptom: the playbook

When anything breaks: a bug, a failed check, a stuck job or a bad handoff.

1. Sort it. Bug, test or machine fault, outside outage, or work waiting on a step? Waiting isn't a failure: say what it needs, who has it, and when to look again. One owner, one issue.
2. Contain the harm. If people, data or money are at risk, stop that feature first. Keep the evidence, without secrets or personal data. A stopgap gets an owner and an end date, and is called mitigated, not fixed.
3. Reproduce it. Record the exact version, what you expected and what happened. Compare with the last version that worked. If you can't reproduce it, say so and add logging.
4. Prove the cause. Find what triggered it and what let it through. A guess doesn't count.
5. Look for it elsewhere. Search the whole app and the build system for the same mistake.
6. Fix both: the trigger and the gap. Never hide a failure with a retry, a longer wait or a skipped test. Those are only a fix when timing is the proven cause.
7. Prove the fix. Add a test that fails without it and passes with it. Test what the fix touches, then the original path on the same kind of phone or machine.
8. Hand it off in a few lines: impact, cause, fix, what was tested, what wasn't, and who does what next. The reviewer checks the evidence, not only the green badge.

A rerun can help you investigate, but it never counts as a pass until the cause is proven. If it can't be proven, open a job, and hold the affected change until the cause is proven and the required checks pass. Other work keeps moving.

If it's serious (payments, privacy, safety, lost data, or it keeps coming back), also:

- Compare two or three real options for a contained fix. Go up to five to ten when the problem is hard or the obvious fixes share the same weakness. The point is to avoid settling for the first idea, not to hit a number. Write down why you chose one.
- Have a way to undo the fix before it goes out.
- After release, name who watches it, what proves it worked, and when to roll back.

Match the effort to the problem: a typo needs a line. This replaces no existing review or test rule.
