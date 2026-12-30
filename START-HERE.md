# Start here

New here? Read this one file. After it, you know how Questing works and how to start working. This is for people who want to help, and for agents, like Grok Bot (Nix), Claude Duet and Dot. As of Dec 19, 2026.

This repo, [Sky-High-Infinite-Techwork/Questing](https://github.com/Sky-High-Infinite-Techwork/Questing), is public. It is where the Questing app is built. The job board (issues), pull requests and Discussions live here. The private details (decisions, designs, plans and team info) stay in the private repo [SkyyPlayz/Questing-Ops](https://github.com/SkyyPlayz/Questing-Ops). Links to Questing-Ops only open for people who were invited there.

## Branches

This repo has two long-lived branches, plus one branch per section.

- main is the working branch. Finished sections land here.
- release is the release branch. It only changes when main is synced into it, by a fast-forward or a merge PR from main to release.
- main stays the default branch.
- section/<short-name>: every section (one issue) gets its own branch, made from main.
- There is no shared test tree. Section PRs go into main through GitHub's merge queue. See "Merge queue on main" below.

The model is "fail and fix fast". Skyy, Dec 19, 2026, 6:12 PM MT.

All work happens in separate trees. You build in a tree, merge into the section branch with softer checks, make sure it all works, then push whole sections at a time to main with the better tests. Fail and fix fast beats testing for hours, like SpaceX building and crashing many more rockets than NASA. So section-branch checks stay quick: minutes, not hours. A red check on a section branch is normal. It just gets fixed in the next PR. Do not pile slow gates onto section branches.

1. Each worker builds in its own git worktree (a separate tree), never in a shared checkout. For example: git worktree add ../questing-posting-duet -b posting-duet section/posting
2. Part PRs merge into the section branch. A section has as many part PRs as it needs. Each PR stays small: about 400 changed lines or fewer. They run soft checks only: a fast lint or typecheck and quick tests, a few minutes at most. The seat that built a part PR may merge it into the section branch once the soft checks are green on its exact head. No other AI reviews it, and nobody asks Skyy (Skyy, Dec 26, 2026).
3. When the whole section works, one PR goes from section/<short-name> into main. The four steps in "Section into main" below say what happens before and after that PR opens. It runs the medium tests, the better tests, in 15 minutes or less. It needs green medium tests and the big final pass from seats other than the builder, run once on the exact tip. It lands through the merge queue. See "Teams working in parallel" and "Merge queue on main" below.
4. A section branch that runs past 2 days is not abandoned. See "Section stuck past 2 days" below.
5. main into release stays Skyy only.

Rules:
- main and release only take changes through pull requests. Force pushes and deleting either branch are blocked.
- section/** branches have light protection: no force push and no deletion. A finished or test section branch therefore stays on GitHub. Only a repo admin can remove that rule.
- The soft checks are the "soft-checks" job. The medium tests on the way into main are the "full-checks" job. Both workflows exist now, and "full-checks" also runs on the merge_group event (updated Dec 25, 2026, PR #15). The ruleset on main requires "full-checks". "soft-checks" is not required on section/** yet, so whoever merges a part PR checks it first.
- The "full-checks" workflow must also run on the merge_group event, because the merge queue tests PRs in a merge group. Without it, the required check never reports and the queue cannot merge.
- A PR into release must come from main, and from no other branch. GitHub rulesets cannot check which branch a PR comes from, so this is a team rule. Anyone merging into release checks that the PR's head is main first.
- Syncing main into release is a release. Only Skyy does it.

## Parts and order

Skyy, Dec 22, 2026, 6:17 and 6:20 AM MT.

- [PARTS.md](PARTS.md) lists every section and part, what each part is blocked by, and the files each part owns. Skyy approved it with the GO on Dec 25, 2026.
- Section 0, Foundation, merges first and alone. It sets up the repo, the database, the shared types, the app shell, tests and feature flags.
- A section is one whole app section. One section is one issue and one branch, section/<short-name>.
- Each part of a section is a sub-issue of the section issue. A part is what one seat claims.
- Dependencies are GitHub "blocked by" links on the issues, copied from PARTS.md.
- A part is ready as soon as every blocker it lists is merged. A blocker in another section counts when that section is merged into main. A blocker in the same section counts when it is merged into the section branch. Label it ready then. There is no limit on how many parts are ready.
- Parallel sessions follow each team's caps. Team Skyy: Claude 6, GPT 4, Grok 2, 12 in total (Skyy, Dec 25, 2026). See "Heartbeat" below. Old rule, overturned Dec 25, 2026: "as many parallel sessions as there are ready parts, from 2 to 12 at once."
- Each part owns its own files, so parallel sessions do not edit the same files. If two ready parts must touch the same file, the orchestrator makes one blocked by the other.
- A blocked part waits for its real blockers. It does not build early on guesses. Rare exception: a part that only touches the locked contract may start early. It still does not merge into main before its blockers.
- The orchestrator keeps PARTS.md and the blocked-by links correct. Ranger (Grok) is the favorite orchestrator. Dot (GPT) and Duet (Claude) can do the same job from the repo alone. See the orchestrator skill in .agents/skills/orchestrator/.
- Skyy said GO on Dec 25, 2026, so build issues are open.

## Planning

Skyy, Dec 26, 2026. Plans come before building, in three layers: the whole app, then each section, then a few lines for each small PR. The whole app plan is checked by another company's AI. A section plan is checked by a new session, which can be the same AI. A section is not built until its plan has passed. Accounts had already started, so it keeps going.
The plans are private, so they live in Questing-Ops. How they are written and checked is in its START-HERE.md, under "Planning".

## Changes the design doesn't show

Skyy, Dec 26, 2026. This is for every AI, and it is part of finishing the job. Read this whole section before you file a note. When a plan or a build adds or changes something people will see, and the design doesn't show it, write a note so the design gets updated. That covers a new screen, sheet, button or switch, changed words, and any error, offline or empty state.

1. Look in the design first, `03-frontend/phase-1-design/artifact/App.dc.html` in Questing-Ops. Only real differences need a note.
2. Check whether a note there already covers it, such as one from the section plan. If so, link that one.
3. If not, add a new file in `03-frontend/phase-1-design/` in Questing-Ops, named like `2026-12-26-short-name.md`. One per change or closely related batch. A plan adds it in the plan PR. A build opens its own PR here first, with the line in step 6 set to `pending`, then adds the note in a small PR there.
4. Start it with "For the scheduled Claude Phase 1 design sync." Then say why, which screen, what to add, the exact words, when it shows, and its first, error and no-signal states. Say what Skyy decided, what was picked, and what is still open.
5. Never edit a note that is listed in `artifact/SYNC.json`, and never edit an `artifact/` folder. Add a new note. Do not end a title with "(sync)".
6. Put one line in your PR body here. It is always one of these, and it must be true:
   - `Design note: <link>` once the note has a link. A link to its open PR in Questing-Ops counts.
   - `Design note: pending` when a note is needed and has no link yet. Swap it for the link as soon as you have it.
   - `Design note: none needed` only when the design already shows everything people will see.
7. A part PR may merge into its section branch while the line says `pending`, so building never waits. The part's job issue is not marked done, and no PR merges into main, until the link is there.

If you can't open a PR in Questing-Ops:

1. Set the line to `Design note: pending`.
2. On the part issue, ask for a seat with Questing-Ops access to write the note. Give only this PR's number and the names of the screens or files here that changed. Never put the note's text or anything from the design on the issue.
3. The helper reads this PR and the design, writes the note in Questing-Ops, and replies on the issue with only its link.
4. The builder puts that link in the PR body, then marks the part done. If the builder has stopped, the helper does both.

The design is private, so write the details in Questing-Ops, not here. The full rule is in its START-HERE.md, under the same name. Do not wait for the design to be updated. Keep building.

## Skyy signs off on major things first

Skyy, Dec 26, 2026. This is for every AI, for plans and for builds. Words people agree to, promise or accept (agreements, promises, terms, consents, rules people must follow), and the major details of whole new pages or steps, need Skyy's sign-off in the design before the exact version is built. Button labels, short help text, and error, empty, loading and no-signal states do not. If you can't tell, treat it as major.

1. The list of what is signed is `03-frontend/SIGN-OFFS.md` in Questing-Ops. Only "Signed off" there counts. Being in the design, in a plan or already in the app does not.
2. Signed off: build exactly what was signed.
3. Not signed off: write the design note with its questions for Skyy, and add a "Waiting" row to the list. The full steps are in the START-HERE.md there, under the same name. The design project asks Skyy, draws the answers, and gets the sign-off on what it drew. An answer alone is not a sign-off. Do not ask in a build chat, and do not build a suggested answer as final.
4. Keep building the groundwork meanwhile: the page, the layout, the buttons and the server side. Where the exact words or details go, show "Waiting for sign-off", with a code comment that has its number from the list, like `SIGN-OFF S1`. Groundwork can merge into the section branch and into main.
5. Open a job here to put in the signed-off version, with its number in the title, and label it blocked. This repo is public, so give the number and the file names, not the words. A heartbeat marks it ready after the sign-off.
6. No release while anything in it waits. Before a release, `git grep "SIGN-OFF " -- app server shared` finds nothing, and the list has no "Waiting" row for something in the release.

If you can't open Questing-Ops, treat it as not signed off, build the groundwork with `SIGN-OFF pending` as the comment, and ask for help on the part issue as in "Changes the design doesn't show". The helper gives you the number. Swap it in before the part is marked done.

## Section into main

Skyy, Dec 26, 2026 (step 4 changed later that day). Every section does these four steps, in this order, before it merges into main. Steps 1 and 2 come before the PR into main opens. Steps 3 and 4 happen on that PR.

1. Finished plan. The section plan passed its check, and it matches what was built.
2. Up to date. Bring the latest main into the section branch through a pull request: make a branch from the section branch, merge main into it, fix what breaks, and open a PR into the section branch. When the soft checks are green, merge it with a merge commit, not a squash, so later updates do not bring back old conflicts. GitHub refuses a direct push to a section branch unless soft-checks already passed on that commit. Creating a new section branch still works by push. The size limit for part PRs does not apply here. Do it before the full test, and again whenever a shared piece the section uses lands on main before that test. After the test, "When main moves after the checks" below decides. Never force push.
3. Full test. A seat that did not build the section runs the whole section in the app, start to finish, as part of the big final pass. That includes errors, going back, and no signal. The main paths are also automatic run-through tests that stay in this repo, so later sections run them too.
4. Simulated phones. GitHub Actions builds the app and runs the section's main paths on a simulated iPhone and a simulated Android, once with a signal and once with none. Both must be green on the exact head that merges. A browser or a web page does not count. It can run at the same time as step 3, and it needs nothing from Skyy. The iPhone simulator has no airplane mode, so cut the app off from the server another way, and say how in the run.

The section issue records the proof: a link to the passed plan check, and a link to the simulated phone run with its head SHA. Whoever merges the section PR checks that both are there.
On the PR itself, a seat other than the builder records the plan check with the post-result script and the role `plan-check`, on the exact head. The gate is not ready without it, or without both simulated phones green on that head. The gate sees only that the plan check was recorded, so the merger still opens the link. A PR that changes `phone-journeys.yml` also needs one `phone-check` result, because the phones run the PR's own copy of that file. See `tools/post-result/README.md`.
If a step cannot be done yet, for example because the simulated phone run is not built, the section waits on its branch. Do not skip the step. Say what is missing on the section issue.
A small PR that goes straight to main, like a contract change or a tool fix, does not do these steps. It keeps its review by another seat and main's checks. If it changes the app, the server, the shared code or the phone run, both simulated phones run on it too, and must be green on its exact head. That last part is Claude's pick (Dec 27, 2026), not a yes from Skyy.

### When main moves after the checks

These are Skyy's rules from Dec 26, 2026, 9:43 PM MT, and Dec 28, 2026, 6:19 PM MT. Where they differ, the Dec 28 rule wins.

- If main only got notes or team tools, the section merges as it is. The merge queue checks it.
- If what's new on main could change how the app runs, the section brings main in first. That means anything in the app, the server, the shared code, the phone tests, the packages or the build steps.
- A checker makes that call and writes it on the PR. The builder never does.
- Dec 28 rule, for every PR into main: "A merge of main into a PR doesn't reset its passes when the PR's own diff is unchanged. The full tests on the combined version still have to pass." So full-checks, and the simulated phones where the PR needs them, must be green on the new head. If the PR's own diff changed, for example to fix a conflict, it is reviewed again.
- The gate goes by the Dec 28 rule. A pass from an older commit still counts when every new commit since is a clean merge of main and the PR's own diff is unchanged. After a conflict fixed by hand, any other new commit, or a rebase, the PR needs new passes. A fail also stays through any merge of main, until a commit with the fix. The details are in `tools/post-result/README.md`, under "When main comes in".

## Real phone test

Skyy uses the app on a real phone once per batch of sections, and before each release (Skyy, Dec 26, 2026). It never holds up a section on its way to main. A batch is one wave in PARTS.md.
Ask once, when the whole batch is on main, with one install link and a short list of what to tap and what should happen. Each problem Skyy finds becomes a fix job. No release goes out until this test has passed on what is being released, and nothing in it is waiting for Skyy's sign-off. See "Skyy signs off on major things first".

## Merge queue on main

Skyy, Dec 22, 2026.

- Section PRs into main go through GitHub's merge queue. There is no shared test tree.
- The merge queue puts each section PR on top of the latest main and the PRs already in the queue. It runs the medium tests on that combined result. That is the step where sections are checked together.
- If the combined result fails, the queue removes the failing PR. The other PRs keep going.
- A seat adds a section PR to the queue only after the double-check (see "Reviews and merges") and a passing gate on its exact head. For a section PR, the gate also wants the recorded plan check and both simulated phones green on that head.
- GitHub also runs the gate on every PR into main and shows it as `review-gate`. It is a required check on main, so a red one stops the merge. It does not cover section branches. The seat still checks the gate before it queues the PR. See `tools/post-result/README.md`.
- Auto-merge lets a ready PR merge, or enter the queue, as soon as its requirements pass.
- Rulesets on main require the medium tests. CODEOWNERS can ask for review on risky paths, like login, payments, the database and workflows.
- These are admin settings. Only Skyy or a repo admin turns them on. Seats do not change settings.
- Until the merge queue is on, a seat merges a section PR into main by hand, after the same checks.

## Section stuck past 2 days

Skyy, Dec 22, 2026.

A section branch that runs past 2 days is never abandoned. It goes to evaluation.
So does work where a fix used up its three rounds, passed to the next seat, and that seat failed too. That goes at once, without waiting for the 2 days (Skyy, Dec 29, 2026). See "Who takes stuck work" below.

1. The orchestrator labels the section issue evaluation, or the job issue when a fix failed twice. It posts that it went to evaluation, with the date.
2. A seat other than the builder uses its top model, for example Fable, to review the whole section branch. After two failed fixes, it is neither of the seats that failed.
3. That seat finds out why it failed and writes a clear fix-or-finish plan in the handoff note: why it failed, what works, what is broken, and the steps left.
4. The orchestrator removes evaluation, claimed and the owner label, and adds ready. Any team may claim it and follow the plan.
5. The 2-day count starts again when a team claims it.

## Who takes stuck work

Skyy, Dec 29, 2026: work never just stops, unless it truly needs Skyy.

- One list says who is next: [tools/post-result/seats.json](tools/post-result/seats.json). It has the seats in order, and what each one may do. To add a seat or switch one off, change that file.
- A claim or a review request that nobody picked up within 2 hours moves to the next seat on the list that didn't build the work and is allowed for its risk. If no seat may take it, it goes to evaluation.
- A round limit, an ask limit or a refused label doesn't end a review. The PR still waits on review, and `wake.py` names the next seat. It doesn't ask that seat. Whoever runs it does.
- A fix that used up its three rounds goes to the next seat that builds. If that seat fails too, the work goes to evaluation.
- If no other company can review it and work isn't paused, the last resort is the builder's own company, on a different model in a fresh session. The seat that built it never reviews it. On a risky PR this fills only the second place, once another company has the first. Until then, a risky PR that no other company can take goes to evaluation.
- When every seat that builds is out of usage, everything pauses. A seat that only reviews never runs the work alone.

`python3 tools/post-result/seats.py` says who takes a review or a failed fix next. It can't see who is out of usage, so name those seats with `--out`. It only gives advice, and the gate still decides which results count. How to run it is under "Who takes it next" in [tools/post-result/README.md](tools/post-result/README.md).

## What Questing is

Questing is a phone app for finding paid work, or unpaid help, close to where you are. The dream is that a phone is enough to make money almost anywhere, even while traveling.
Phase 1 is the launch version. It launches in a small local area first. The end goal is global.
Skyy said GO on Dec 25, 2026. Phase 1 is being built now.

## Where things live

In this public repo:
- [README.md](README.md) is the short repo intro.
- [COMPANY-GOAL.md](COMPANY-GOAL.md) is the goal every build follows.
- [QUALITY.md](QUALITY.md) is the code quality guide: build steps, self-review and definition of done.
- [FIX-THE-CAUSE.md](FIX-THE-CAUSE.md) is the playbook for serious, recurring or unclear failures. The short rule is under "Fix the cause, not the symptom" below.
- [LESSONS.md](LESSONS.md) says how to write down what checks and reviews found, and how lessons become guards. Each new lesson is its own file in [metrics/lessons/](metrics/lessons).
- [PRE-BUILD.md](PRE-BUILD.md) has the safeguards in place before the first real build part: safe claiming, contract changes, test keys, usage limits and more.
- [.agents/skills/README.md](.agents/skills/README.md) says where our own skills and downloaded skills live. The weekly [skills check](.agents/skills/skills-check/SKILL.md) keeps them short and current.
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

## Join the team

For a new seat, like another Claude subscription, or a person, like Skyy's brother.

1. Get access. Ask Skyy to add you to this repo on GitHub. See "Getting access (for people)" below.
2. Pick a seat name. One name per agent or person, lowercase, with dashes if needed. Examples: grok, duet, claude-2, claude-3, gpt, brother. Check "Who is who" and recent claims so the name is not taken. An AI uses its company's seat name, and a second session adds a number from 2 up, like `duet-2`. A new AI seat goes in `AI_SEATS` in `tools/post-result/post_result.py` before its first job. A person's name can't be an AI's, also not with a number or more words behind it.
3. Know your provider: claude, gpt, grok or human.
4. Read this file to the end. Then read `.agents/skills/README.md`, and the skill for the job you take.
5. Set up your terminal. You need Python 3, git, and the GitHub CLI logged in with `gh auth login`. No bot account is needed.
6. Claim, check in, hand off and take over as in the sections below. Every claim and result names your seat and your provider.
7. Post leases and results with `tools/post-result/post_result.py`. See "Teams working in parallel".

Example of a claim comment on a job issue:

```
[claude-2] Claim 2026-12-22 18:05 UTC. Seat: claude-2. Provider: claude. Model: sonnet. Next check-in by 18:35 UTC.
Builder seat: claude-2
Builder provider: claude
Builder model: sonnet
```

Example of a result on a section-to-main PR, posted by the script:

```
### Result: probe on PR #28
Role: probe
Verdict: pass
Head: 4f2a9c1d0e8b7a6c5d4e3f2a1b0c9d8e7f6a5b4c
Seat: brother
Provider: human
Model: human
Final: yes

Full checks: npm run lint, npm run typecheck, npm test and npm run build, all green.
Path: signed in on an iPhone, posted a job, opened it on the map, went back.
Errors tried: empty title, wrong code, no signal.
Not tested: Android.
```

## Teams working in parallel

Skyy, Dec 21, 2026, 5:48 PM to 6:03 PM MT.

- Parallel claims. Whoever is free claims any ready part. A part is one piece of a section, listed in PARTS.md. Each seat builds its part in its own worktree on the section branch (section/<name>). A section has as many parts and PRs as it needs. Seats work on different parts at the same time. Any seat can take over any part, because the workflow, skills and structure live in this repo.
- No fixed owners. Any free seat may claim ready work. A favorite seat for a job is only a soft preference, never a requirement. Only work that got stuck moves along a set order: see "Who takes stuck work" (Skyy, Dec 29, 2026).
- Seat and provider. Every claim, lease and result names the seat and the provider (claude, gpt, grok, human, or openrouter for an outside model). Results also name the model used.
- Takeover. Another seat may take over a part after 30 minutes with no update from the owner. See "Taking over a stale job".
- Builder lines. Every PR body names the builder, each on its own line: `Builder seat:`, `Builder provider:`, `Builder model:`, and `Risky: yes` or `Risky: no`.
- No self-checks. A seat never reviews, QAs, security-checks or compliance-checks a PR it built. The checker is a different seat.
- Normal PRs. Any different seat that uses a different model is enough.
- One provider is enough. If only Claude or only GPT is working, it keeps building, and Grok does the reviews that need another company. OpenRouter is the backup, for small reviews that aren't risky. See `.agents/skills/openrouter-review/`. Checks on sign-in, payments, the ID check, safety features and secrets never go to OpenRouter. They go to GPT, Grok or Claude, whichever is from another company than the builder, or a human. If none of them can take it, the work goes to evaluation. If Claude and GPT are both out, everything pauses (Skyy, Dec 26 and Dec 29, 2026).
- Risky sections. Risky means the section touches login, permissions, safety, payments, the database, the shared contract, workflows, the tools, or the rule and skill files, or its job has the `risky` label. A risky section-to-main PR needs two different checker seats, and neither is the builder. At least one passing checker must be from a different company than the builder, or a human. When several companies built parts of a PR, the checkers together must cover every part that way.
- PRs into a section branch. These need only green soft-checks. No other AI reviews them (Skyy, Dec 26, 2026).
- Big final pass. It is not per PR. It runs once, on the PR from the section branch into main, when the whole section is done, on the exact tip. It is full-checks plus the Critic, Shield and Probe roles on the reviewing seat's top model. Its lease and result are tied to that section-to-main PR's tip SHA. The result says `Final: yes`.
- Leases. Before a check, the seat takes a lease on the PR, role and head SHA with the post-result script. If another seat holds it, skip. A risky final pass has two lease slots per role. A lease dies when the head changes or after 30 minutes with no update.
- Results. Results are PR comments posted by `tools/post-result/post_result.py`. The script refuses a SHA that is not the PR head, and refuses a check from the builder seat. `python3 tools/post-result/post_result.py gate --pr <pr>` says if the current head has its role results, and the plan check and simulated phones where it needs them.
- Role skills. The roles are in `.agents/skills/`: orchestrator, builder, code-review (Critic), security (Shield), qa (Probe), compliance, fix-round, incident-note and feature-video. Any seat or harness can follow them.
- If every seat that builds is out of limits, everything pauses, also when a seat that only reviews still has usage (Skyy, Dec 29, 2026). Nothing merges.
- Videos. Narrated feature videos attach to the PR and the draft release. Skyy picks what gets published.

## Getting access (for people)

Ask Skyy to add you to this repo on GitHub, then accept the invite. If your job needs the designs or decisions, ask to be invited to Questing-Ops too. You can do most things from the GitHub website or the GitHub phone app.

## Your first 10 minutes

1. Read this file to the end.
2. Open the Issues tab. This is the job board. Find a part issue with the ready label, and read it, its section issue and its handoff note.
3. Claim it. Agents follow "Claiming a job" below. People follow "People helping" below.
4. Do the next step in the handoff note.
5. When your work on the part is ready, open a pull request (PR) into the section branch. Link the issue in it. Do not merge into main.
6. Update the handoff note after every step, and before you stop.

## Working from the website or phone app (for people)

- Claim a job: open the ready issue. Set Assignees to yourself. Set Labels to claimed and who:human, and remove ready. Comment: "Claimed by me. I'll update when I can."
- Edit a file on the website: open the file, tap the pencil icon, and make your change. Tap "Commit changes", choose "Create a new branch", and name it after the job. Tap "Propose changes", then open the pull request and link your issue, like "Part 1 of 2, #12". Put `Fixes #N` on its own line in the PR body.
- On the phone app you can comment, label, assign, and review. To edit a file from a phone, open github.com in your phone's browser.
- If you work from a fork, your workflow runs wait for a team member to approve them. That is on purpose.

## The idea

The repo is the boss. Nobody keeps the plan in chat memory. If one orchestrator runs out of credit, another reads GitHub and keeps going.

- GitHub is the shared place, not Slack.
- GitHub Discussions is for talk.
- Issues are the job board. Each section issue is one whole section of the app. Its parts are sub-issues.
- Pull requests hold the work.
- Since Dec 25, 2026, each provider runs its own hourly heartbeat in its own cloud. See "Heartbeat" below. Nothing depends on Grok. Any of the three orchestrators can run the project.
- People added to the repo can claim jobs and do them too.

Skyy said GO on Dec 25, 2026, so jobs now include the product build.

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
- blocked: waiting on something else. Say what in a comment. The "blocked by" links show the same thing.
- evaluation: a section branch ran past 2 days, a fix failed with two seats, or no seat may take the review. It waits for a fix-or-finish plan, then goes back to ready.
- risky: touches login, permissions, safety, payments, the database, the shared contract, workflows, the tools, or the rule and skill files. On a PR into main, the gate reads this label and the changed files too, so "Risky: no" in the PR can't undo them.
- pause-all: kill switch. While on any open issue or PR, no seat claims, pushes, or merges (enforced by post_result.py). Only Skyy removes it.
- speed-fix: automatic speedup item opened by tools/stage-metrics/stage_metrics.py when a build stage breaches budget.
- review: a PR is open and needs checking.
- done: finished and merged or closed.
- orch:grok, orch:duet, orch:dot: which orchestrator owns the claim.
- who:human: a person owns the claim.

## Job size

Build in whole sections. One section issue covers one whole section of the app, like posting or live work. Its parts are sub-issues.

- Each issue has a clear finished result at the top.
- A section has as many parts and PRs as it needs. There is no cap on parts or PRs per section.
- The size limit is on each PR. Keep each PR to about 400 changed lines or fewer, so its checks finish in under 5 minutes and review stays fast.
- Each PR links its part issue and its handoff note, and says which part it is, like "Part P2 of posting". Put `Fixes #N` on its own line in the PR body.
- The section issue closes when the section PR from section/<short-name> into main merges. Then it gets the done label. A part PR merging into the section branch does not close it.
- The claim, check-ins and handoff note stay on the part issue, not on the PRs.
- The gate finds the builder from a claim on a linked job issue. A section PR into main links its section issue. If that section issue has no claim, the section PR also puts `Fixes #N` on its own line for a claimed part issue of that section.

## Handoff note

Status: in pilot. Do not build on the note system until the pilot tests below pass.
Every job issue keeps one handoff note: one comment headed "Handoff note", edited in place. It lives on the issue, not the PR, because it lasts across all of a section's PRs. Every PR description starts with one line that links it, like "Part P2 of posting. Handoff note: link to the note", so anyone who lands on the PR finds the note in one click.
The rule: after every step, update the note, then drop the raw output. Only the note grows, and it gets trimmed to stay small.
Keep the note public-safe. Use pointers to private ops files, never copies of their text.

Fixed layout. Rolling lines are overwritten. Only Key facts and Ruled out add lines.
- Goal: what done looks like. Set once.
- Now: where things stand, in one or two lines. Overwrite.
- Parts: which parts are merged, open or not started. Overwrite.
- Branch or PR: the section branch (section/<short-name>), the worker's worktree path, the branch or PR, and the commit it was at. Overwrite.
  - When a job starts, write only its own branch and "no PR yet", like `Branch or PR: claude/my-branch, no PR yet`. Nothing else goes on the line. Write it after the claim comment.
  - When the PR opens, put its number there right away, like `Branch or PR: PR #25, claude/my-branch`.
  - Why: with any other wording, the review tool can count the job as a builder of every PR the job mentions, and that cancels real reviews.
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

1. Pick a part issue labeled ready. Check that none of its "blocked by" issues is still open.
2. Re-read the issue right before you claim it.
3. Add claimed and your owner label. Remove ready.
4. Post a claim comment that names your seat and provider, plus Builder seat, Builder provider and Builder model lines. See the example in "Join the team". Old form: "[Duet] Claim 2026-12-20 03:10 UTC. Next check-in by 03:40 UTC."
5. Re-read the issue again. If someone else posted an earlier claim that is still active, remove your labels and back off.

Steps 2 to 5 above are replaced by the safe claim in [PRE-BUILD.md](PRE-BUILD.md), section 1. Step 1 stays the same.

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
- To ask another seat for a review, use `tools/post-result/wake.py`, once `soft-checks` and `full-checks` are green on the exact head. The simulated phones may still be running, and merging still waits for them. Only an ask for the probe alone waits for the phones too. It refuses an ask that would not start a review. See [tools/post-result/README.md](tools/post-result/README.md).
- Fallback: each orchestrator that is running does a light sweep of open issues about every 2 hours. Look for ready jobs, stale claims, and needs-skyy answers.

## Running low on credit

If you notice you are low, or you are about to stop:

1. Update the handoff note on each job you hold.
2. Post: "[Grok] Releasing. Low on credit."
3. Remove your owner label and claimed, and add ready.
4. If you stop without warning, the stale rule lets another orchestrator pick the job up.

## Fix the cause, not the symptom

Fix the cause, not the symptom. First decide whether it's a bug, a broken check, or work waiting on something. Give it one owner and one issue. Contain harm first. Use evidence to find what triggered the failure and what let it through, then look for the same pattern across the app and build system. Never hide a failure with a retry, a longer wait or a skipped test. Hold the affected change until the cause is proven and the required checks pass. Prove the fix on the original path and keep a check that catches it next time. A green rerun can inform the investigation; it can't close it. Record what's fixed, what's unproven, and who acts next. For serious, recurring, or unclear failures, open [the full playbook](FIX-THE-CAUSE.md).

## Reviews and merges

- main and release only take changes through pull requests. Force pushes and deleting either branch are blocked. See "Branches" above.
- A PR into main that is ready gets the review label on its job issue.
- A seat other than the builder reviews it. See "Teams working in parallel".
- The seat that built a part PR may merge it into its section branch after green soft checks. It needs no review and no okay from Skyy. Any seat may create a section branch from main.
- A section PR into main needs all four steps in "Section into main" done, green medium tests (full-checks) on its exact head, and a big final pass that counts there, from seats other than the builder. See "Teams working in parallel".
- Any seat may add a PR to the merge queue on main once every required check is green on the exact head and every role result counts there, after the double-check below. Until the queue is on, any seat may merge it into main the same way. Merging to main only updates the test site.
- main into release is Skyy only. That merge is what puts the site live.
- The double-check before any merge: the tip is the one reviewed, or the gate says that only main came in since, the checks pass, the files changed are the ones expected, and the diff does what the PR says.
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

## Heartbeat

Added Dec 25, 2026.

Each provider (Claude, GPT and Grok) runs an hourly heartbeat that claims ready parts and starts fresh cloud sessions. The heartbeat steps, the team split files, the caps and the one questions list live in the private ops repo, because they hold team info.

- Heartbeat steps: [Questing-Ops START-HERE.md](https://github.com/SkyyPlayz/Questing-Ops/blob/main/START-HERE.md), under "Heartbeat".
- Team caps: Questing-Ops `07-team/splits/`, one split file per team.
- Running sessions: [Questing-Ops STATUS.md](https://github.com/SkyyPlayz/Questing-Ops/blob/main/STATUS.md), under "Running sessions".
- Build questions for Skyy: Questing-Ops `07-team/QUESTIONS.md`.

The job board stays in this repo. Claims, check-ins, reviews and merges here follow this file and PRE-BUILD.md. A seat that cannot open Questing-Ops cannot run a heartbeat. Ask Skyy for access.

## Where Skyy watches

- In the GitHub phone app, the Issues tab is the board and Discussions is the talk.
- The needs-skyy label is the list of things waiting on Skyy.
- A GitHub Project board is optional. The parts list is PARTS.md, and the issues with their blocked-by links are the board.
