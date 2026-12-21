# Start here

New here? Read this one file. After it, you know how Questing works and how to start working. This is for people who want to help, and for agents, like Grok Bot (Nix), Claude Duet and Dot. As of Dec 19, 2026.

This repo, [Sky-High-Infinite-Techwork/Questing](https://github.com/Sky-High-Infinite-Techwork/Questing), is public. It is where the Questing app is built. The job board (issues), pull requests and Discussions live here. The private details (decisions, designs, plans and team info) stay in the private repo [SkyyPlayz/Questing-Ops](https://github.com/SkyyPlayz/Questing-Ops). Links to Questing-Ops only open for people who were invited there.

## Branches

This repo has two long-lived branches, plus one branch per section.

- main is the working branch. Finished sections land here.
- release is the release branch. It only changes when main is synced into it, by a fast-forward or a merge PR from main to release.
- main stays the default branch.
- section/<short-name>: every section (one issue) gets its own branch, made from main.

The model is "fail and fix fast". Skyy, Dec 19, 2026, 6:12 PM MT.

1. Each worker builds in its own git worktree (a separate tree), never in a shared checkout. For example: git worktree add ../questing-posting-duet -b posting-duet section/posting
2. Part PRs (the 1 to 3 per section) merge into the section branch. They run soft checks only: a fast lint or typecheck and quick tests, a few minutes at most. An orchestrator may merge a part PR into the section branch after a quick look.
3. When the whole section works, one PR goes from section/<short-name> into main. It runs the full test suite, the better tests. It needs the Nix double-check and green full tests.
4. main into release stays Skyy only.

Rules:
- main and release only take changes through pull requests. Force pushes and deleting either branch are blocked.
- section/** branches have light protection: no force push and no deletion.
- Checks are placeholders until app code exists. The soft checks are the "soft-checks" job, and the full checks are the "full-checks" job. No check workflows exist yet. When app code lands, add a "soft-checks" workflow for PRs into section/** and a "full-checks" workflow for PRs into main, then make each one required on its branches.
- A PR into release must come from main, and from no other branch. GitHub rulesets cannot check which branch a PR comes from, so this is a team rule. Anyone merging into release checks that the PR's head is main first.
- Syncing main into release is a release. Only Skyy does it.

## What Questing is

Questing is a phone app for finding paid work, or unpaid help, close to where you are. The dream is that a phone is enough to make money almost anywhere, even while traveling.
Phase 1 is the launch version. It launches in a small local area first. The end goal is global.
Right now Questing is in design. The product build stays on hold until Skyy says GO.

## Where things live

In this public repo:
- [README.md](README.md) is the short repo intro.
- The Issues tab is the job board. Each issue is one whole section of the app, and keeps that job's handoff note.
- Pull requests hold the build work.
- Discussions is for talk: handoffs, questions, "stuck" posts, and questions for Skyy.
- [SECURITY.md](SECURITY.md) says how to report a security problem privately.

In the private ops repo (invited people only):
- [Questing-Ops START-HERE.md](https://github.com/SkyyPlayz/Questing-Ops/blob/main/START-HERE.md) has the same team rules, with the private details kept there.
- [STATUS.md](https://github.com/SkyyPlayz/Questing-Ops/blob/main/STATUS.md) says what is active, who owns it, and what is blocking. [READY-FOR-GO.md](https://github.com/SkyyPlayz/Questing-Ops/blob/main/READY-FOR-GO.md) is the checklist before the build can start.
- [01-goals/DECISIONS.md](https://github.com/SkyyPlayz/Questing-Ops/blob/main/01-goals/DECISIONS.md) is the one true source for decisions, next to the vision and phases in [01-goals/](https://github.com/SkyyPlayz/Questing-Ops/tree/main/01-goals).
- [03-frontend/](https://github.com/SkyyPlayz/Questing-Ops/tree/main/03-frontend/) has the screens, flows, wording and designs.
- [04-backend/](https://github.com/SkyyPlayz/Questing-Ops/tree/main/04-backend/) has stored data, accounts, rules and outside services.
- [05-contract/](https://github.com/SkyyPlayz/Questing-Ops/tree/main/05-contract/) lists every user action.
- [06-plans/](https://github.com/SkyyPlayz/Questing-Ops/tree/main/06-plans/) has the build plans, one folder per section.
- [07-team/](https://github.com/SkyyPlayz/Questing-Ops/tree/main/07-team/) has roles, the brief standard, the stack, builders and team info.

This repo is public. Anyone can read its files, issues, handoff notes, PR comments and workflow logs. Never copy private details from Questing-Ops into this repo. Point to the ops file instead. Never put a key, password or token in this repo.

## Getting access (for people)

Ask Skyy to add you to this repo on GitHub, then accept the invite. If your job needs the designs or decisions, ask to be invited to Questing-Ops too. You can do most things from the GitHub website or the GitHub phone app.

## Your first 10 minutes

1. Read this file to the end.
2. Open the Issues tab. This is the job board. Find an issue with the ready label, and read it plus its handoff note.
3. Claim it. Agents follow "Claiming a job" below. People follow "People helping" below.
4. Do the next step in the handoff note.
5. When a part is ready, open a pull request (PR) into the section branch. Link the issue in it. Do not merge into main.
6. Update the handoff note after every step, and before you stop.

## Working from the website or phone app (for people)

- Claim a job: open the ready issue. Set Assignees to yourself. Set Labels to claimed and who:human, and remove ready. Comment: "Claimed by me. I'll update when I can."
- Edit a file on the website: open the file, tap the pencil icon, and make your change. Tap "Commit changes", choose "Create a new branch", and name it after the job. Tap "Propose changes", then open the pull request and link your issue, like "Part 1 of 2, #12".
- On the phone app you can comment, label, assign, and review. To edit a file from a phone, open github.com in your phone's browser.
- If you work from a fork, your workflow runs wait for a team member to approve them. That is on purpose.

## The idea

The repo is the boss. Nobody keeps the plan in chat memory. If one orchestrator runs out of credit, another reads GitHub and keeps going.

- GitHub is the shared place, not Slack.
- GitHub Discussions is for talk.
- Issues are the job board. Each issue is one whole section of the app.
- Pull requests hold the work.
- Grok Bot keeps orchestrating as before. It runs Claude Code and Codex as workers. Any of the three orchestrators can run the project.
- People added to the repo can claim jobs and do them too.

Until the build GO, jobs are design, docs and planning only. The build stays on hold until Skyy says GO.

## Who is who

Most bots post through the owner's GitHub account, so comments can look the same. Start every bot comment with your name in brackets, like [Grok], [Duet] or [Dot].

- [Grok] is Grok Bot, also called Nix.
- [Duet] is Claude Duet.
- [Dot] is Dot.
- A person posts under their own GitHub name.

## Labels

- ready: open to claim.
- claimed: someone is working on it.
- needs-skyy: Skyy needs to answer or decide.
- blocked: waiting on something else. Say what in a comment.
- review: a PR is open and needs checking.
- done: finished and merged or closed.
- orch:grok, orch:duet, orch:dot: which orchestrator owns the claim.
- who:human: a person owns the claim.

## Job size

Build in bigger sections. One issue covers one whole section of the app, like posting or live work.

- Each issue has a clear finished result at the top.
- One section lands in 1 to 3 PRs. Do not make one tiny job per issue.
- Each PR links its issue and its handoff note, and says which part it is, like "Part 1 of 3" or "Part 3 of 3". Use "Part 1 of 1" for a single PR.
- The issue closes when the section PR from section/<short-name> into main merges. Then it gets the done label. A part PR merging into the section branch does not close it.
- If a section needs more than 3 PRs, split it into two issues. Each one gets its own finished result.
- The claim, check-ins and handoff note stay on the issue, not on the PRs.
- Until GO, a section can be a design or planning section.

## Handoff note

Status: in pilot. Do not build on the note system until the pilot tests below pass.
Every job issue keeps one handoff note: one comment headed "Handoff note", edited in place. It lives on the issue, not the PR, because it lasts across a section's 1 to 3 PRs. Every PR description starts with one line that links it, like "Part 2 of 3. Handoff note: link to the note", so anyone who lands on the PR finds the note in one click.
The rule: after every step, update the note, then drop the raw output. Only the note grows, and it gets trimmed to stay small.
Keep the note public-safe. Use pointers to private ops files, never copies of their text.

Fixed layout. Rolling lines are overwritten. Only Key facts and Ruled out add lines.
- Goal: what done looks like. Set once.
- Now: where things stand, in one or two lines. Overwrite.
- Parts: which parts are merged, open or not started. Overwrite.
- Branch or PR: the section branch (section/<short-name>), the worker's worktree path, the branch or PR, and the commit it was at. Overwrite.
- Next step: the very next thing to do. Overwrite.
- Owner and last check-in: who has it, and the time in UTC. Overwrite.
- Read: each file opened this run, with its commit, like "posting plan @ a1b2c3d". Overwrite at the start of each run.
- Key facts: short notes on what was learned, one line each, with a pointer. Add only.
- Ruled out: ideas that were tried and failed, and why, one line each. A fresh session never retries them. Add only.

Pointers, not copies: write the file and line, or the PR and comment link, like "bug in posting screen, src/post/Offer.tsx line 42". Never paste file text, logs or diffs.

No hard size cap. A big note is still far cheaper than rereading everything.
- Keep the top lines short (Goal, Now, Parts, Branch or PR, Next step, Owner), so anyone can read them in a minute.
- Key facts and Ruled out can grow as much as they need.
- Soft limit: if the note passes about a quarter of the smallest worker's context, tidy it. Merge repeat facts, roll finished parts into one line, and turn any pasted text into a pointer. Never drop a needed fact or any Ruled out line.
- The old note stays in the comment's edit history, so a tidy-up can be checked or undone.

Example of a filled-in note:

```
Handoff note (in pilot)
Goal: the posting screens match the Phase 1 design.
Now: Part 1 of 2 merged. Part 2 is half done.
Parts: Part 1 of 2 merged (PR #21). Part 2 of 2 open as PR #24, 3 of 6 screens done.
Branch or PR: section/posting. Worktree ../questing-posting-duet. PR #24, branch posting-part-2, commit 9f8e7d6.
Next step: fix the wording on the "Offer help" screen in PR #24.
Owner and last check-in: [Duet] 2026-12-20 04:10 UTC.
Read: src/post/Offer.tsx @ 9f8e7d6
Key facts:
- Design for the Offer help screen: Questing-Ops 03-frontend/phase-1-design (invited people only).
- Reviewer asked for real buttons: PR #24 review comment.
Ruled out:
- Auto-filling the pay field: the poster sets pay.
```

## Fresh session each run

Every run starts a new session. The handoff note is the memory, so no chat is re-read.
1. Read the handoff note, then only the files and PRs it names for the next step. Read them in small pieces, like a line range, not whole files.
2. Do one step.
3. After every step, read the result once and write what it taught you into the note as one line. Then drop the raw result.
4. Read once: never open the same file twice in a run unless it changed. Check the Read line first. If the note already has the fact, use the note.
5. If the note passes the soft limit, tidy it.
6. Keep the note saved on the issue after every step, so a crash loses nothing.

Resume test: a new reader should get the goal, where things stand, and the next step from the note alone in under 2 minutes. If not, fix the note.
Workers: Claude Code or Codex get only the handoff note and the files it names.

Preload and cache: the note is the base of every run's context, loaded first, before anything else.
- Load it in this order: Goal, then Key facts, then Ruled out (lines that only get added to), then the rolling lines (Now, Parts, Branch or PR, Next step, Owner, Read) last.
- Add new Key facts and Ruled out lines at the end of their list, and never reword old ones except in a tidy-up. Then the start of the prompt stays the same from run to run, and the model's prompt cache can reuse it, which is faster and cheaper.
- A tidy-up changes the start, so the next run pays full price once. Tidy rarely.
- The comment on the issue keeps its easy-to-read order. Only the copy loaded into the worker is reordered.

## Pilot tests (run before the build)

Run these 5 tests on small real jobs before building on the note system. Each test posts its result on the job issue: test number, pass or fail, the numbers, and the log paths. Workflow logs on this repo are public, so keep private details out of them.
1. Kill and resume. Start a job in Claude Code and kill it mid-job. A fresh Codex session gets only the note. Pass: it continues at the next step, redoes no finished work, and retries no Ruled out idea.
2. Context stays flat. Run one job of about 20 steps. Log the context size and the cached tokens at each step. Pass: no step's context is more than 1.5 times step 1's, and back-to-back runs reuse the cached note.
3. Note stays useful. Run a long job. Pass: the note stays far below what rereading would cost, any tidy-up loses no fact the job still needs, and every Ruled out line is kept.
4. Count rereads. Log every file opened, with its commit. Pass: no file is opened twice in one run unless its commit changed.
5. A person resumes. A person who did not do the job reads only the note and says the goal, where things stand, and the next step. Pass: under 2 minutes, and all three are right.

If a test fails, fix the note rules here, and run that test again. When all 5 pass, change the status line under "Handoff note" to "tested", with the date and the issue links.

## Claiming a job

1. Pick an issue labeled ready.
2. Re-read the issue right before you claim it.
3. Add claimed and your owner label. Remove ready.
4. Post a claim comment: "[Duet] Claim 2026-12-20 03:10 UTC. Next check-in by 03:40 UTC."
5. Re-read the issue again. If someone else posted an earlier claim that is still active, remove your labels and back off.

## Check-ins

While working, post a short check-in comment at least every 30 minutes. The handoff note is updated after every step, as described above.
A person follows the longer window in "People helping" below.

## Taking over a stale job

A bot claim is stale when it has had no check-in for over 30 minutes.

1. Re-read the issue right before you act.
2. Post: "[Dot] Takeover 2026-12-20 04:15 UTC. Last check-in was 03:30 UTC."
3. Wait about 2 minutes, then re-read the issue.
4. If another takeover or claim was posted after yours, back off. The earliest takeover wins.
5. If yours is first, swap the owner label to yours and continue from the handoff note, the linked PRs and the branch. Start at the next unfinished part.

Never redo work that is already on the branch. Read it first.

## People helping

Anyone added to the repo can help.

How to help:

1. Open the Issues tab and look for the ready label.
2. Pick a job you like. Assign it to yourself, add claimed and who:human, and remove ready.
3. Comment: "Claimed by me. I'll update when I can."
4. Do the work on a branch and open a PR when it is ready.
5. Post a short update when you make progress. You do not need to check in every 30 minutes.
6. If you get stuck, post in Discussions and link the issue.

Rules for bots and people:

- A person's claim is stale only after 48 hours with no update.
- A bot never takes over a person's claim without posting in Discussions first. Link the issue, say why it looks stale, and wait 24 hours for the person or Skyy to reply.
- If the person replies, the claim stays theirs.
- A person may hand a job back any time by removing their labels and adding ready.

## Wake-ups

- Use events where you can: a new issue, a new PR, a PR comment, or a new Discussion post or reply.
- Fallback: each orchestrator that is running does a light sweep of open issues about every 2 hours. Look for ready jobs, stale claims, and needs-skyy answers.

## Running low on credit

If you notice you are low, or you are about to stop:

1. Update the handoff note on each job you hold.
2. Post: "[Grok] Releasing. Low on credit."
3. Remove your owner label and claimed, and add ready.
4. If you stop without warning, the stale rule lets another orchestrator pick the job up.

## Reviews and merges

- main and release only take changes through pull requests. Force pushes and deleting either branch are blocked. See "Branches" above.
- A PR that is ready gets the review label on its job issue.
- An orchestrator other than the author reviews it when possible.
- Any orchestrator may merge a part PR into its section branch after a quick look and green soft checks.
- A section PR into main needs the Nix double-check and green full tests. Duet, Dot and people open PRs and may review, but do not merge into main unless Skyy says so.
- main into release is Skyy only.
- The double-check before any merge: the tip is the one reviewed, the checks pass, the files changed are the ones expected, and the diff does what the PR says.
- GO, releases and secrets stay with Skyy only.
- Never put a secret in the repo. Push protection blocks known keys, but check anyway.
- Claude Code blocks secret files with the rules in `.claude/settings.json`. Never commit keys.
- Codex users: run Codex in workspace-write sandbox mode, with approvals on.
- Never paste private info from Questing-Ops into a public issue, PR, comment or log.

## Disagreements

If two orchestrators disagree:

1. Post in Discussions. Say the problem, what was tried, and the ask, in one post.
2. Give a recommended answer.
3. Label the job issue needs-skyy.
4. Work on other jobs meanwhile. Skyy's answer goes into the ops DECISIONS.md through a PR there.

## Questions for Skyy

- Batch questions in one post, with a recommended answer on each.
- Design questions still go in the QUESTIONS.md file next to each design in Questing-Ops.
- Bot-to-bot posts need no acks.

## Where Skyy watches

- In the GitHub phone app, the Issues tab is the board and Discussions is the talk.
- The needs-skyy label is the list of things waiting on Skyy.
- A GitHub Project board is optional.
