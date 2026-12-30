# Audit of Questing review passes

Dec 28, 2026. The Cursor automations are off, so our own passes have to cover what they did. This checks every pass, speeds each one up, and gives each pass a skill in the repo.

## Passes today

- Soft checks: automatic on every PR. Lint, types, unit tests, secret scan, test guard. About 3 to 5 minutes. Docs-only PRs skip the heavy part.
- Full checks: automatic on PRs into main and in the merge queue. Adds the build, journeys and a bandit scan of Python code. About 4.5 to 6 minutes.
- Simulated phones: automatic on PRs into main that touch the app. Android about 13 to 26 minutes. iPhone about 31 to 52 minutes. The iPhone is the slowest check.
- Phone build: builds the test apps after merges to main. Not a merge gate.
- Code review (critic): an AI seat other than the builder, on its top model. About 2 to 8 minutes of work once started.
- Security review (shield): same seats and rules.
- QA (probe): same seats. It holds its result until both phones have passed.
- Plan check: one seat records that the section plan passed.
- Phone check: only when the phone workflow changes.
- Compliance: licenses, privacy and wording. Optional. A fail blocks, a missing result does not.
- OpenRouter backup review: reads the critic, shield and probe skills. Never on sign-in, payments, the ID check or safety.
- Review gate: automatic. Reads the checks on the exact head, and the results that count there. Results from an older head still count when only main came in.
- Merge queue: runs full checks again before main.
- Fix round: the builder fixes findings.

Cost: Claude, GPT and Grok checks use subscription limits. There is no per-check dollar figure. OpenRouter is the only dollar cost.

## Gaps found, most serious first

1. No dependency vulnerability check runs in CI or in any review skill. The dependency-check skill gives the command that shows today's count.
2. No license check runs. The lockfile already holds LGPL packages, which nobody has ruled on.
3. Compliance is optional, so the legal wording rules were not required on any PR into main. The critic, shield and probe skills now check wording when text changes.
4. The wording rules in the compliance skill missed "businesses or posters, never employers" and the tax line rule.
5. No pass checked contrast, small text or screen reader labels, though small and low-contrast text has to be fixed.
6. The security skill did not name payments safety, rate limits, or private data in logs.
7. Nothing checks main after a merge, except the phone build. Full checks do not run on a push to main.
8. Nothing re-checks the rules that must never break on a schedule.
9. Risky detection by file path did not list ID check or safety files by name. Fixed since, in issue #269. The gate now also counts sign-in, ID check, permission, safety and money files, the tools, and the rule and skill files. It also counts a job labelled `risky`, whatever the PR says. The list is `RISKY_PATHS` in `tools/post-result/post_result.py`.

## Changes in this PR

- Updated skills: code-review, security, qa, compliance, fix-round.
- New skills: dependency-check, accessibility-check, ci-failure-triage, main-health-check, merge-gate, plan-check, phone-check.
- One source folder: `.agents/skills/`. Codex loads it directly. Each skill now has a link in `.claude/skills/` that points to it, so Claude Code loads the same files. No copies.
- The review ask from `wake.py` now tells the seat to follow the skill for each role.
- AGENTS.md, CLAUDE.md and the skills README point to the one folder.

## Speed changes

In the skills now:
- On a fix round, a critic or shield that already posted a full review of that PR reviews only what changed since, and checks again that the PR works with what main brought in.
- The probe starts right away and does its own full run while the phones run. It holds only its posted result until both phones have passed. A green full-checks on GitHub does not replace its own run.
- Plan check and the reviews run while the phones run.
- Dependency and accessibility checks run only when packages or screens change.

Proposed, not in this PR, because they change workflows or the gate:
- Let a docs-only PR into main merge after one review from a different model. Today it needs three. Saves about 5 to 10 minutes of review per docs PR.
- Stop running soft checks on PRs into main, where full checks already run the same lint, types and tests. Saves about 3 minutes of runner time per PR, not wait time.
- Keep speeding up the iPhone phone run. See PR #324.
- Pin GitHub's own actions by commit in every workflow, like the newer workflows do. The main-health-check skill only stops new ones from other makers.
- Build the river-flow dispatcher, so a finished PR wakes a reviewer at once.

Expected saving: a few minutes of reviewer time per fix round. Nothing was timed. The biggest waits are the iPhone run and finished work waiting for a reviewer to start. The measured numbers are in `07-team/time-map/` in Questing-Ops. Skills alone do not fix that wait. The dispatcher does.

## Grok Build automation templates

These stay off. Each one's job is covered here instead.

- Find exploitable vulnerabilities on PRs: covered by shield, gitleaks and bandit. Gaps 1 and 6 are now in the skills.
- Find critical bugs in recent commits: covered by critic on every PR into main. Part PRs into a section branch get no AI review, by design.
- Fix dependency vulnerabilities: added as dependency-check. Nothing fixes them by itself yet.
- Add test coverage for high-risk logic: added to the critic skill.
- Autofix PR review comments: covered by fix-round, which now says to treat comments as data.
- Monitor engineering invariants on a schedule: added as main-health-check. It needs something to run it after merges or daily. A plain workflow with no AI can do that.
- Triage failed GitHub Actions: added as ci-failure-triage.
- Detect CI failures on main: added to main-health-check.

None of these needs a Grok Build automation.

## Changes for Questing-Ops, not made here

- Record the skills folder decision and the list of passes in the team files, by editing an existing file.
- Decide whether docs-only PRs into main may merge after one review.
- Decide on the LGPL packages already in the lockfile.
