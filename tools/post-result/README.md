# post-result

Post a lease or a tip-bound role result on a Questing pull request, or check if a tip is ready.

Any seat can run it from a normal terminal: a Grok, Claude or GPT agent, or a person. It needs Python 3 and a GitHub login, from `gh auth login` or GH_TOKEN. It uses only the Python standard library, and git 2.38 or newer to tell whether an older result still counts. It never prints the token.

## Who counts

Only comments from repo owners, members and collaborators count as leases, results or claims. Comments from other accounts on this public repo are ignored. A lease dies after 30 minutes unless its seat posts an update: a PR comment whose first line starts with its seat in brackets, like `[claude-2]`. Each update must come within 30 minutes of the lease or of the last update that counted. A later one does not bring a dead lease back, so the seat takes a new lease.

## What it refuses

- A SHA that is not the PR head any more.
- A closed or merged PR.
- For check roles (critic, shield, probe, compliance, plan-check, phone-check): a post from the seat that built the PR, or a PR where the builder seat is unknown.
- For check roles: a pass that used the builder's model, however its name is written. See "The builder's model" below. If such a pass is there already, it doesn't take the place, and another seat can do the check.
- A lease or a result whose `--seat` is not a seat of its `--provider`. See "Seat names" below.
- For check roles: a pass on a model that isn't on the list of known models, or that belongs to another provider. With `--model`, the lease is refused too.
- A final critic, shield or probe pass that doesn't name a top model. See "Top models" below. On a PR into main, the lease is refused up front when `--model` is missing, names another model, or is not confirmed with `--proof own` or `--proof setting`. Grok's confirmed model is `grok-4.7` from the owner's setting, the same way GPT's setting counts. A fail still counts from any model once that confirmed lease is held.
- A lease when another seat already holds it. On a risky section-to-main PR, each check role has two lease slots, except plan-check and phone-check, which have one.
- A check result (critic, shield, probe, compliance, plan-check, phone-check) when the seat holds no live lease for that role and tip.
- A lease from a computer that can't make a secure connection to GitHub. See "The network check" below.

## The network check

A seat that can't reach GitHub safely can't check anything, but a review that it was asked for would sit there. So the script looks before it posts a lease: git asks GitHub for main's newest commit. If git finds twice that it can't trust GitHub's certificate, there is no lease, and the PR gets one line from the seat that says so. `wake.py` reads that line as a no to the ask it names, and names the next seat right away. Each ask gets one line, whatever roles it names and however many sessions of the seat try. Without an ask from `wake.py` for that seat, head and role, nothing is posted. Nothing is posted either when other seats already fill every place for that check, or when a fail already blocks the head.

If the check could not finish, for example because git is missing or the connection broke off, there is no lease either, and no line on the PR, because that doesn't show that the seat is broken.

To keep it to one line, a session first reads everything: the pause, the head, the builder, the ask and the free places. Then it puts a "confused" reaction on the ask. GitHub gives that reaction to one session only. A reaction with no line after 10 minutes was left behind, and the next session takes it over. After the reaction everything is read once more before the line goes out. A dry run writes neither.

Reviews of older commits can take minutes to look up. So that comes first, and then everything is read again until nothing new had to be looked up. A lease, a line, a result and an ask from `wake.py` all go out only on what was read after the slow part. That is all of it: the builder, the checks and phones, the free places and the newest ask too. A refusal and `wake.py status` go by the same. The head and the pause are read last. A pause doesn't stop a result, because work that has begun may end.

When GitHub's answer to a change is lost, or is a server error, the change may still be there. The script then says that it may have gone through. Look at the PR before you try again. It keeps the reaction in that case, so no other session posts a second line.

Git runs with no login. It takes only two things from this computer, here and when it reads a PR's history: the proxy in the environment, and who to trust. A proxy address with a login in it is left out. Who to trust comes from `GIT_SSL_CAINFO`, `GIT_SSL_CAPATH`, `SSL_CERT_FILE`, `SSL_CERT_DIR` and `CURL_CA_BUNDLE`, or from `http.sslCAInfo`, `http.sslCAPath` and `http.sslBackend` in the git settings for the whole computer (`git config --system`). A user's own git settings don't count. A path has to be a full path to something that is there and isn't inside a repo. It has to belong to root or to you, and nobody else may be able to change it. The same goes for every folder and every link on the way to it. Only a shared folder like `/tmp`, where others can't swap your things, is fine on the way. Git gets the real place that was checked, not the link. Windows has no owners or modes to look at here, so there only the full path and the repo count. A certificate check that is turned off is still done here. The script never shows what git said, because it can hold a login. To see it, run `git ls-remote` yourself.

Run the same check without a PR at the start of a heartbeat. It also asks GitHub's API once, and posts nothing:

```
python3 tools/post-result/post_result.py network
```

It ends in one of three ways:

- "The connection to GitHub works." Go on as usual.
- "can't make a secure connection". Take no lease and no new job in that run. On the usage board, show your seat as out for this run only, with the reason "no secure connection". That is not the same as out of usage: your quota is still there, and the next run looks again. For each PR you were asked to review, run the command below, which posts the line and never takes a lease. If the API is what fails, the script can't post it, so say it on the PR another way, on a line that starts with your seat in brackets, like `[dot]`. Fix the cause on that computer, and never turn the certificate check off.
- "The check could not finish", for example because GitHub is down or the connection broke off. That does not show that your seat is broken, so don't show it as out. Take no lease until the check passes, and try again in a few minutes.

Both of the last two end with an error code. This looks again, and answers your seat's asks on one PR if the connection is still not secure:

```
python3 tools/post-result/post_result.py network --pr <number> --sha <40-char head> --seat dot --provider gpt
```

## Builder lines

Put these in the PR body, each on its own line:

```
Builder seat: claude-2
Builder provider: claude
Builder model: claude-sonnet-5-6
Risky: no
```

The script builds an exclusion set of builder seats. A PR's own jobs always count: the issues GitHub closes for it, issues connected to it, and the ones its body puts after a closing word or "Part of", like `Fixes #N` or `Part of #N`. Any other issue of this repo that the body names, or that mentions the PR, counts too, unless it is clearly another job: the "Branch or PR" line of its handoff note names a different PR, like `PR #25`, or it is closed and another PR with `Fixes #N` on its own line was merged into main or into the branch this PR goes into. If that PR was merged into any other branch, the "Branch or PR" line must name it, like `#25`. Dates don't matter. An open job that only just started, and was never closed, is another job too, when the whole line is its own branch and "no PR yet", like `Branch or PR: claude/my-branch, no PR yet`. The branch name needs a slash, nothing else may be on the line, and it can't be this PR's branch. Every "Branch or PR" line that the team wrote on the job must look like that, and a claim made after the last one needs its own. This works only for a job that mentions the PR. A job that the PR's own title or text names keeps counting, because work can get into a PR without a PR of its own. So leave the number of a job that others are building out of the PR's text, unless its work is in the PR. Write that line when you claim a job, and put the PR's number there as soon as the PR is open. Without either, the job counts for every PR that it mentions. A sub-issue of a linked job always counts, and so does every issue named by a section PR into main, or by any other PR into main that brings in other PRs. An unclear note counts. An issue in another repo never counts, even with the same number. Extra candidates only exclude more seats. It reads each candidate's claims, including a seat named in a comment with no or unknown author association. A `Builder seat:` line in the PR body can add a builder, but it is never proof on its own. A human claim means any bot seat may check, and the `who:human` label is required for the gate to treat the builder as human.

For a check role (critic, shield, probe, compliance, plan-check, phone-check), and for the gate, the script refuses when no candidate job issue has a claim, or when a lookup fails for a reason other than not found. A deleted issue counts as not found. The refusal says: Link the job issue: 'Fixes #N' in the PR body, or the Development sidebar. Put `Fixes #N` on its own line in the PR body. It also refuses builder lines, in a PR it counts or in a claim, that don't say in full who built it: an empty line or one with a placeholder, two seats on one line, a builder without a seat, a provider and a model line there, a company that isn't exactly `claude`, `gpt`, `grok`, `human` or `openrouter`, a seat that isn't a seat of that company, or a model that company doesn't have on the list of known models. The answer must be on the same line. When several seats built it, give each its own three lines and keep those three together, because each model is checked against the provider in its own group. Only a claim may name just the seat, when another text the script reads gives that seat's provider and model. A label on the job is not such a text. The description of a PR may not, so every part PR lists all of its own builders in full. The refusal says which line to fix, and where. Roles that are not checks, like fix-round, are not blocked by this.

A PR into main that brings in other PRs also counts everyone who built one of those parts, whatever its own text says. That is a section, or any other PR whose branch had PRs merged into it. The script reads every PR that was merged into the branch, and the claims on their jobs: the issues GitHub links to them, and the ones their text puts after a closing word or "Part of". If work went into the branch without a part PR of its own, name its job in the text of the PR into main, for example `Parts: #41, #42`. That includes a job that isn't finished yet and a job listed under an issue in another repo. It also reads the claims on the finished sub-issues of that PR's job, of every issue its text names and of those jobs, and on their finished sub-issues in turn, at every level. An open sub-issue in between doesn't hide the finished ones below it. A sub-issue that was opened again counts as finished, because the work it was closed for is still there. A branch that was merged into this one brings along the PRs that were merged into it. When any were, or when it is a section branch, every issue that its PR's text names is read the same way. Every part PR must say itself who built it, with `Builder seat:`, `Builder provider:` and `Builder model:` in its description. A claim on its job, or the `who:human` label there, doesn't stand in for them. If one is missing, the script refuses and names that PR: add the lines to its description, also after it was merged. For a part built by a person, the provider and model are `human`. When a person built any of it, with or without a part PR, no person may check the PR. If GitHub's answer about a part misses something the script needs, it refuses.

On a PR into main, the script doesn't rely on that line alone. The PR is treated as risky, even if the body says `Risky: no`, when:

- a job it finishes or brings in has the `risky` label, or
- it changes, moves or deletes a file about login, permissions, policies, safety, payments, the database or the shared contract, or
- it changes `.github`, anything in `tools`, a skill, or a rule file such as `START-HERE.md`, because those decide how work is checked, or
- the list of changed files can't be read, or is too long for GitHub to show whole.

The gate prints which one it was. The exact list is `RISKY_PATHS` in `post_result.py`.

## Seat names

A seat belongs to one company, and the script knows which. The list is `AI_SEATS` in `post_result.py`.

- An AI's seat is a name from that list. A second session adds a number from 2 up, like `dot-2` or `duet-14`. No other spelling counts, so `dot-1`, `dot-02` and `dot2` are refused.
- An OpenRouter seat is `openrouter-<maker>`, with no number.
- A person picks any other name, in lowercase letters, digits and dashes. It can't be an AI's name, also not with a number or more words behind it, like `claude-code`.
- The script refuses a lease, a result or builder lines with a seat that doesn't fit the company. If a lease or a pass like that was posted by hand, it doesn't count and holds no place. Its `Seat:` and `Provider:` lines must each hold one name and nothing after it. A fail still blocks.
- Add a new AI seat to the list before its first job. That is a small PR like any other. Take no seat off the list, because merged PRs still name it.

## Known models

Every `Builder model:` line, and every model a check names, must be one that the tool knows. The list is `KNOWN_MODELS` in `post_result.py`. It gives each model one id, so `claude-opus-5-6`, `Claude Opus 5.6` and `opus` are all the same model. Write one name on the line, with nothing after it. For OpenRouter, any `<maker>/<name>` counts when the maker is in `OUTSIDE_MAKERS`.

- When a provider gets a new model, add it to the list before its first job. That is a small PR like any other. Until then, its builder lines and its passes are refused, and the refusal says so.
- A short name like `opus` or `grok` means the model it stands for in the list. Keep it on that model when a newer one comes, because merged PRs still use it, and write new names in full.
- Never remove a model. Merged PRs still name it.
- GPT builds with more than one model: `gpt-6.2-sol` for everyday code and `gpt-6.3-astra` for the hard jobs (Skyy, Dec 31, 2026). So a GPT builder names the model that did this job, and takes it from the run's own record. Vin's task setting, under "Top models" below, is proof for a final check only. It never fills in a builder's model. A run that can't show its model holds the job there and says so. If it already did some work, it still adds its `Builder seat:` and `Builder provider:` lines to the PR body leaves out the `Builder model:` line, and keeps the lines of every earlier builder. The tool then refuses the PR until the real model is known. Saying it only in words is not enough: the tool then sees only the earlier builders, and this one could check its own work.
- If two models built one PR, give each its own three builder lines.

## The builder's model

A model doesn't check its own work. This holds for critic, shield, probe, compliance, `plan-check` and `phone-check`, on normal and risky PRs.

- On a risky PR that several companies built, critic, shield, probe and compliance are different: a fresh seat may use a model that built another part, because the reviewers together must cover every company's part. Only a company with all three builder lines in a merged part PR, or in a claim by the team, counts as another builder here. See "The gate check" below.
- When no other company can do the check, a fresh session of the builder's company may do it on its top model (Skyy, Dec 27, 2026). Its findings say why on one line, with the answer on the same line: `No other company: <why none could>`. Without that line, or on any other model that built it, the pass isn't posted and doesn't count.
- That line never replaces the second company on a risky PR into main. One of the two reviewers must still come from another company, or be a person.
- A fail counts from any model, once its seat holds the lease. For a critic, shield or probe into main that lease always needs `--model` and `--proof`, also when the check ends in a fail. A seat that can't take it, because its model built the PR or isn't a top model, writes what it found as a plain PR comment, and another seat does the check. For every other check, take the lease without `--model`.

## OpenRouter results

`--provider openrouter` is for results from `tools/openrouter-review`. The company is the maker of the model, not OpenRouter. The seat must be `openrouter-<maker>` and the model `<maker>/<name>`. Only the makers in `OUTSIDE_MAKERS` count. A pass from any other maker, or from a router like `openrouter/auto`, does not count. All OpenRouter seats together count as one checker, for leases and for the gate. The other checker of a risky PR is a native seat or a person.

## Without GraphQL

Claude's cloud sessions block GitHub's GraphQL. The script then finds job issues through the PR timeline and the `Fixes #N` line. It can't see which issues GitHub will close, so any issue the PR body names counts as a linked job when it looks for parts. If an issue is linked only in the sidebar, it refuses, because it cannot see which one.

## Speed proof

A speed-fix PR needs a before and after benchmark from `tools/stage-metrics/bench.py` on its newest commit.

The claim wait shows only in the live build system, so it can't be timed locally. Skyy said yes to a live proof for it on Dec 28, 2026. The PR then skips the benchmark, and only the benchmark. Reviews, the different-model checker, the full tests and every CI check stay the same.

Put these lines in the PR body, each on its own line. A line that is indented like code, in a code block or in a hidden comment doesn't count:

```
Fixes #<this PR's own job issue>
Part of #<the speed-fix issue>
Speed proof: live, after <what has to be on first>
Decision: https://github.com/SkyyPlayz/Questing-Ops/blob/<full commit>/01-goals/DECISIONS.md#L<line>
```

The gate refuses the live proof unless all of this is true:

- Every speed-fix issue that the PR names or closes is about `claim_wait_min`. That counts its body, title, commit messages and sidebar links. The gate reads the stage from the title `stage_metrics.py` gives the issue. Any other stage needs the benchmark, unless Skyy says yes to it too.
- The claim wait's issue is open, and merging would not close it. The gate looks for closing words like "Fixes" in the PR's title, body and commit messages, and for a sidebar link.
- The line says what has to be on first, and the decision link points to one line at a full commit.

The gate can't open the decision, because that repo is private. The reviewer opens it and checks that it covers this job. The speed-fix issue closes only when its live number is under budget.

## Commands

Take a lease:

```
python3 tools/post-result/post_result.py lease --pr 28 --role probe --sha <40-char sha> --seat brother --provider human --model human --proof own
```

Post a result, with findings in a file:

```
python3 tools/post-result/post_result.py result --pr 28 --role probe --sha <40-char sha> --seat brother --provider human --model human --verdict pass --final --file findings.md
```

Add `--final` to every critic, shield and probe result on a PR into main, after the full check. A pass without it is not posted there. The gate skips one that was posted another way: it holds no place, so its seat or another can still post a final one on the same commit. A fail always posts and always blocks, final or not.

### Top models

A final critic, shield or probe pass counts only when `--model` is one of its provider's top models, written in full. The list is `FINAL_MODELS` in `post_result.py`:

| Provider | Model |
|---|---|
| claude | `claude-fable-5-2` |
| gpt | `gpt-6.3-astra` |
| grok | `grok-4.7` |
| human | `human` |
| openrouter | the models in `tools/openrouter-review/openrouter_review.py` |

- Names must match exactly. `claude-fable-5-2` counts, `fable` does not.
- The builder's model can't check its own work. If the PR was built with a provider's only top model, its final checks need another provider or a person, unless none can. See "The builder's model" above.
- `gpt-6.2-sol` builds, but its final critic, shield or probe pass never counts. GPT's final checks stay on Astra.
- Name the model that really did the check. If it wasn't a top model, do the check again on one. Never change only the name.
- Sign only with a model that this exact run can show it used, such as its own session record. A task's setting or prompt shows only which model was asked for. If the run can't show its model, the seat says so, takes no lease and posts no result, and the place stays open.
- GPT is one exception (Skyy, Dec 27, 2026). When a GPT run has no evidence of its own, the top model set on the task that is running counts as proof. A default or empty setting, another task's setting, or a model named only in the prompt or the request does not. If anything points to another model, don't sign.
- Grok is the other exception (Skyy, Dec 28, 2026, 6:29 AM MT). When a Grok run has no evidence of its own, the owner's setting `grok-4.7` counts as proof, the same way GPT's setting counts. Take the lease with `--model grok-4.7 --proof setting`. If the run shows another model, don't sign.
- Every Grok result that rests on that setting says so on one line: `Model proof: Skyy's Grok setting, Grok 4.7 (accepted by Skyy, Dec 28, 2026).`
- Every GPT result says what its model really rests on, on one line in its findings:
  - The task setting: `Model proof: Vin's task setting, GPT-6.3 Astra (accepted by Skyy, Dec 27, 2026).` Vin is the assistant that sets up GPT's tasks.
  - Its own evidence: `Model proof:` and which record shows it. That is enough alone. Don't name a setting the run didn't use as its proof.
- Grok's setting counts too (Skyy, Dec 28, 2026), in the same way. A Grok result with no evidence of its own has this line: `Model proof: Skyy's Grok setting, Grok 4.7 (accepted by Skyy, Dec 28, 2026).`
- **The tool sees only the name.** It can't tell which model really ran.
- A pass with another name, posted another way, holds no place. The gate says which pass it left out and why.
- A fail counts from any model.
- When a provider's top model changes, change its line in the list and in this table. That is a PR like any other. For GPT or Grok, ask Skyy again whether the setting still counts. For OpenRouter, change its own list too. A test keeps the two the same.

A final probe pass must fill in these four lines in its findings, each with its answer on the same line:

```
Full checks: npm run lint, npm run typecheck, npm test and npm run build, all green.
Path: signed in, posted a job, opened it on the map, went back.
Errors tried: empty title, wrong code, no signal.
Not tested: the iPhone app.
```

- If one is missing or empty, the script names it and posts nothing. The gate skips such a pass too, so one posted by hand does not count. The seat can post it again on the same head.
- If a line does not apply, keep it and say why, like `Path: none, only rules text changed`. A bare "none" or "n/a" does not count, except that `Not tested: nothing` is fine.
- A fail always posts and always blocks, with or without the lines.
- **This proves the lines are filled in. It does not prove the work was done.** Nothing here can see what a seat really ran. Whoever merges still reads the lines.

On a section PR into main, a seat other than the builder also records that the section plan passed its check. Open the check first, and see that the plan still matches what was built. Then take the `plan-check` lease and post:

```
python3 tools/post-result/post_result.py result --pr 28 --role plan-check --sha <40-char sha> --seat dot --provider gpt --model <model> --verdict pass --notes "Plan check: https://github.com/SkyyPlayz/Questing-Ops/pull/7#issuecomment-1"
```

The `Plan check:` line must hold the link to the comment or review on the plan's PR in Questing-Ops, or the pass is not posted and does not count. Like every check result, it counts for its own commit, and after a clean merge of main. After any other push, post it again. One seat is enough, on a risky PR too. This repo is public, so give the link and nothing from the plan. To ask another seat for it, add `plan-check` to `--roles` in `wake.py`.

On a PR into main that changes `.github/workflows/phone-journeys.yml`, a seat other than the builder also records that the changed phone run is still honest. GitHub runs the PR's own copy of that file, so two green phones don't prove it alone. Read the diff, and see that both phones still open the app and can still fail. Then take the `phone-check` lease and post:

```
python3 tools/post-result/post_result.py result --pr 28 --role phone-check --sha <40-char sha> --seat dot --provider gpt --model <model> --verdict pass --notes "Phone run: <what you checked>"
```

It has its own place, so it can be added after the reviews are in. Ask for it with `--roles` in `wake.py`, like the plan check.

Check if the current head is ready:

```
python3 tools/post-result/post_result.py gate --pr 28
```

A branch can carry an older or a changed gate. To run main's copy from any branch:

```
git fetch origin main && git show origin/main:tools/post-result/post_result.py | python3 - gate --pr 28
```

Add `--dry-run` to check and print without posting.

## The gate check

- The gate shows each result as seat, provider, model and verdict, and the GitHub account it was posted from. It can't see whether two seats are two sessions, so whoever merges looks at that.
- On a PR into main, critic, shield and probe each need a pass that counts on the current head, from a seat other than the builder. A pass from an older commit counts only when nothing but main came in since. See "When main comes in" below. Only a pass marked `Final: yes` counts, on a risky PR too, where both must be. It must also name a top model. The gate names each pass it left out, and why. A result whose `Verdict:` line says neither pass nor fail, or that has no such line, blocks until it is edited to say one of them. A final probe pass also needs its four lines filled in, as above.
- A risky PR into main needs two final passes per role, from two different seats. A seat that passes twice counts once. At least one passing reviewer must be from a different company than the builder, or a human. When several companies built parts of a PR, which is usual for a section, the reviewers together must cover every part that way: a fresh GPT seat covers what Claude built, and a fresh Claude seat covers what GPT built. Two reviewers from one company never cover that company's own part. The gate names what is not covered yet.
- A PR into a section branch needs no role results. The gate reads its checks instead: every check on the head must be finished and passing, and `soft-checks` or `full-checks` must be one of them. A fail result on the head still blocks.
- A compliance fail blocks. A missing compliance result does not.
- A section PR into main (only a branch whose name starts with `section/` counts as one) also needs one `plan-check` pass that counts on the current head. **This proves only that a trusted seat recorded it.** The gate can't open the link or judge the plan. It never takes the proof from the PR's text. A pass that used the builder's model doesn't count here, on a risky PR too, unless it says why no other company could do it.
- A PR into main that needs the simulated phones is ready only when `phone-journeys-iphone` and `phone-journeys-android` both passed on the current head. Failed, cancelled, unfinished, skipped or missing is not a pass, and neither is a run on an older commit. Only runs of `phone-journeys.yml` that were started for this PR, on the base it has now, count. While another PR from the same branch is open, a run can't be told apart for sure, so it doesn't count. If a phone ran more than once on this commit, its newest run that was not skipped counts. A skip alone is never a pass, and nothing is ready while a run of that workflow is unfinished.
- Which PRs into main need the phones is the same rule as in `phone-journeys.yml`: a section, unless only Markdown changed, and any other change to the app, the server, the shared code or the phone run itself. The gate works this out from the changed files with its own copy of the rule, and a test keeps the two the same. Other PRs don't wait for a phone, but a phone that started on one anyway must pass. Asking for the phones on PRs that are not sections is Claude's pick (Dec 27, 2026), not a yes from Skyy.
- A PR into main that changes `phone-journeys.yml`, or has too many files for GitHub to list them all, also needs one `phone-check` pass that counts on the current head. Like the plan check, it proves only that a trusted seat recorded it. A pass that used the builder's model doesn't count here, with the same exception.
- If the gate says a phone did not run on this head, GitHub never started the workflow for this commit. That happens when a PR is pointed at another branch, has a merge conflict, has `[skip ci]` in its newest commit, comes from a fork and waits for approval, or was pushed during a GitHub outage. Fix the cause, then push a commit, or close and reopen the PR.
- If it says a phone was skipped, the workflow ran but decided that this change doesn't need the phones. Look at its `phone-journeys-needed` job.
- If it says a phone did not run for this PR on the base it has now, the commit's runs belong to another PR or an older base, or could. The workflow puts the PR's number and its base in each run's title. The gate counts a run only if the title is right, and it started after this PR last changed its base and while no other PR from the branch was open. Close any other PR from this branch, wait a minute, then close and reopen this PR to start a new run. A run from before the workflow had that title doesn't count either.
- A failed `plan-check` or `phone-check` blocks any PR, even one that didn't need it.
- A list from GitHub that is missing or cut short, an answer that can't be read, or a PR that changes while the gate reads it, is never ready. Run the gate again.
- When a PR into main changes a workflow, the gate says so. A person or another seat has to read that part of the diff, because the checks run from the PR's own files.
- On a PR into main, the gate reads no other CI. The merger still checks by hand that every required check is green, that the files and the diff are the ones expected, that the plan check behind the link is real and matches what was built, and that the phone run covers the section's main paths with a signal and with none. The ready message lists these.
- The gate does not ask for the test on a real phone. That comes once per batch of sections and before each release.

## When main comes in

Bringing main into a PR doesn't repeat its reviews (Skyy, Dec 28, 2026): "A merge of main into a PR doesn't reset its passes when the PR's own diff is unchanged. The full tests on the combined version still have to pass."

A critic, shield, probe, compliance, plan-check or phone-check pass from an older commit still counts when all of this is true:

- Every new commit since then is a merge of main, or a merge that brings such a merge in.
- Each of those merges is exactly what git makes by itself. A conflict fixed by hand, or any extra change inside the merge commit, needs new reviews.
- The PR's own diff against main is the same, with the lines around each change. Line numbers may move.

So a new commit, a rebase or a force-push still needs new reviews. Other rules don't change:

- Soft checks, full checks and the simulated phones have to pass on the new head. A benchmark proof has to be on the new head too.
- Who may check stays the same: never the builder, two checkers from two companies on a risky PR, and top models only.
- **A fail carries over too, and through any merge of main.** Only a commit of its own with the fix clears it. Then the fixed head gets new reviews.
- A lease never carries over. A seat that is still checking when main comes in takes a new lease for the new head.

The gate, `lease`, `result`, `wake.py`, the dispatcher and the OpenRouter review all go by this. The dispatcher asks nobody while the history can't be read. They print each older result, whether it counts, and why not. In the gate, a result that carried over shows the commit it was posted on, like `pass final from 1234abcd`.

GitHub's API can't show whether a merge commit holds a change of its own. So the script reads the history with git, in a temporary folder that it deletes. Git gets no login, none of this computer's git settings and an empty home folder, only where programs are and, for the fetch, the proxy and certificate settings. That happens only when the newest commit is a merge and an older commit has results. If git or GitHub can't show the history or a diff in full, passes don't carry over, and the script says why. If a fail may be among them, or a pass is missing, the gate isn't ready until the history can be read.

## The gate as a GitHub check

`gate_check.py` runs the gate check on GitHub and posts the answer as the `review-gate` status on the PR's head. `.github/workflows/review-gate.yml` starts it, always from main's copy. It never runs code from a PR.

It is a required check on `main`, so a PR into main can't merge until `review-gate` is green. It does not cover section branches. Run the gate check yourself before you queue a PR, as before.

- **success**: the reviews that count on this commit are in, and the simulated phones passed if it needs them.
- **failure**: something is missing. The text says what.
- **pending**: only on the merge queue's commit, while the full checks run. The reviews are read once more when they finish.
- **error**: it could not read the PR or the job issue. That is never a pass.

It looks again when a result is posted, changed or deleted, when a PR's checks finish, when its simulated phones start (so an old green goes away when they run again), after an edit to the PR, when pause-all goes on or off on an issue, and when the gate changes on main. A new PR or a push gets its answer when its first check finishes, usually within a minute. A fail that comes in while the PR is in the queue turns the queue's commit red too.

A change on the job issue, such as a claim or the risky label, does not start it, so an old red or an old green can stay until the next look. Run its last run again from the Actions page, or edit the PR's text. The merge queue always looks again.

To pause every merge, put pause-all on an issue. On a PR it counts too, but only that PR is looked at right away. The others keep their old answer until their next look or the merge queue. A PR that was in the queue during a pause stays red there. When the pause is over, take it out of the queue if it is still in it, and put it back in.

GitHub blocks `pull_request_target` in public repos, so `review-gate-nudge.yml` passes on edits and labels instead. It does nothing itself. When it ends, the gate looks again. For some PRs the gate hears only the results posted on it, not the pushes, edits, labels or checks: a PR from a fork, one with conflicts, and one whose last commit says to skip CI. Such a PR gets its first answer when a result is posted.

On the queue's commit, the status link ends in a note such as `#full-checks-123-1-done`: the full checks run, its attempt, and whether it finished. Later looks read these notes, because GitHub's own record can lag behind. Leave them in place.

All of the repo's workflows share one hourly limit on calls to GitHub. It read 5,000 on December 27, 2026. Each of this job's logs ends with how many are left.

Its own job is called `review-gate-run`. Where the gate reads a PR's checks, on section PRs too, it leaves that job out, because it can't wait for itself.

If you rename the `Full checks` workflow, change the name in `review-gate.yml` too. The queue's commit gets its answer only when that workflow runs.

## Wake another seat

`wake.py` asks another seat to review a PR into main. It writes the ask in the exact shape that seat's listener starts on, and adds the label in the right order. Use it instead of writing the comment by hand.

```
python3 tools/post-result/wake.py send --pr 28 --sha <40-char head> --to dot --from duet --round 1
```

After pushing a fix, start the next ask immediately with `send --wait`. Use the new full head SHA and the next review round (up to 6).

```
python3 tools/post-result/wake.py send --wait --pr 28 --sha <new 40-char head> --to dot --from duet --round 2
```

The command checks every 15 seconds for up to 60 minutes to allow for queued jobs. It retries lost connections while waiting. Once both `soft-checks` and `full-checks` pass and the remaining jobs finish cleanly (all but the simulated phones and the gate's own `review-gate-run`), it repeats all the usual checks before sending. A failed check, a new head or a timeout stops the wait without posting. It never retries a write automatically. Without `--wait` the command still refuses immediately if those checks are pending.

### While the simulated phones run

The ask doesn't wait for `phone-journeys-iphone` and `phone-journeys-android`, so a reviewer can find problems while they run. The merge still waits: the gate needs both phones to pass on the same head. The ask names the phones that are still running and tells the reviewer to hold the probe result until both have passed. A phone that is still running or has failed is never a reason on its own to post a failed probe, because a fail blocks that head for good.

- **Both pass and the probe result is missing:** ask again with `--roles probe` and the same head and round. An ask for the probe alone waits for the phones.
- **A phone fails for a reason that isn't the PR's:** prove that reason first. A rerun can help find the cause, but it never counts as a pass until the cause is proven. If the cause can't be proven, open a job, and hold the affected change until the cause is proven and the required checks pass. Once the cause is proven, a pass on the same head counts. Run it again only if the newest run isn't green. The reviews still count, so it needs no new ask and no new round.
- **A phone fails because of the PR:** push the fix, then use `send --wait` with the new head and the next round. Reviews of the old head don't count for it, because the fix is a new commit.
- A phone that has already failed or was cancelled stops the ask, so no review is spent on that head.

- `--to` is a seat that a comment or a label can start: dot, duet or grok today. They come from `seats.json` (see "Who takes it next"). `--roles` is critic, shield and probe unless you say otherwise. `--details` adds what changed since the last round.
- It refuses when a field is missing, the head moved, a check failed or is unfinished (a running phone is fine), the PR is a draft or does not go into main, pause-all is on, or that seat could not take the lease: it built the PR, nothing proves who did, or every place is taken. When that seat built only a part of a section, and another company built other parts, the ask names a fresh seat instead, like `dot-2`. A risky PR has two places for each role, so one other checker leaves room.
- It refuses when the seat's results still count after main came in, while the seat is still working on this head, and while an ask it wrote is waiting. It does not count asks written by hand, because a comment does not show whether it started anyone. So a seat asked by hand may get one extra ask, and the leases stop double work.
- An ask that led to no lease or result can be sent once more on the same head, with the same round. The script refuses any other round on a head it already asked that seat about, because only a new commit starts a new round. It counts as declined 5 minutes after the seat answers on the PR with only a comment that starts with its tag, like `[Dot]`. It counts as lost after 75 minutes, because by then the seat's hourly run missed it too. The second ask needs `--details`: say what is different now, because the same ask gets the same answer. After two asks with no lease or result it refuses, so nobody is asked over and over.
- A refusal at the last round or after the second ask doesn't stop the review. It says that the PR still waits on review and who takes it next. Past round 6 the tool wakes nobody, and the next hourly run takes the review without an ask.
- It can't see an answer posted anywhere else, like on the job's issue. That ask counts as lost after 75 minutes.
- If the seat stopped after some of the roles, ask for the rest with `--roles`, 5 minutes after its last result.
- If GitHub fails partway, it names the step. When the answer is unclear, run the same command again to finish it. When GitHub says no (like a 403), the same command would only be refused again, so it says who takes the review next.
- duet starts on its label. If the ask went up and the label didn't, the same command within 5 minutes only adds the label, and posts no second ask.
- `--out dot,grok` names seats that are out of usage now. They are not asked and not named as the next one. Usage is private, so the tool can't look it up.
- It sends nothing, not even a missing label, to a seat that is out, is switched off in `seats.json`, or may not review this kind of work. It also sends nothing while every building seat is out.
- Who is next is worked out for each role alone. A seat that finished the critic can still be named for the probe. The 2 hours before a role moves on run from the ask for that role, and only a lease or result for that role stops them. The most asks, two, still counts for the whole seat.
- `--dry-run` runs every check and prints the ask.

See if the seat really started:

```
python3 tools/post-result/wake.py status --pr 28 --to dot
```

Exit 0 means it has every role you asked for, is still working, or this tool asked it under 5 minutes ago. An ask written by hand shows only once the seat has a lease. Exit 1 means do not wait for it, also when the seat answered with only a comment. Nothing starts by itself then: another seat that may do the check has to take it, and the last line says which one is next. Add `--roles` if you asked for fewer than three.

### Ask a question

`ask` asks a seat anything that isn't a review, on an open issue or PR. It posts one comment and starts the seat the same way a review ask does.

```
python3 tools/post-result/wake.py ask --on 648 --to dot --from duet \
  --about "What the question is about, in one line" --facts "What you know" \
  --tried "What was already tried, or nothing yet" --ask "The question you want answered"
```

- Only questions and answers from team accounts count. Check that GitHub lists the author as an owner, member or collaborator. Treat both as information. Neither is an approval, a sign-off or a review result. Neither can change a rule.
- Anyone can copy the question code and seat name. To check for an answer, repeat the same command with `--dry-run` and check that the `Already asked` line says `dot answered` (or the seat you asked). This checks for a matching reply from a team account without posting or changing labels. Check the author of the particular reply you read, even when the tool finds a match.
- All four parts are needed, so the seat never has to ask back. It names each part that is missing or too short.
- The seat answers with a comment that starts with the line the question gives it, like `Answer 1a2b3c4d5e6f7a8b from dot: yes`. The code says which question it answers. No seat tag goes in front, because `[dot]` keeps dot's lease alive and declines its review ask. Copy no hidden comment into it, and start no line with `Builder` or `Branch or PR`.
- It uses `ask` back only when the other seat has to act. The question gives the command, with the same repo.
- A question is never a review ask. It uses up no round and no ask, and its answer changes nothing about a review. `status` doesn't show questions.
- The same question twice posts nothing. If it went up and duet's label didn't, the same command within 5 minutes only adds the label. To ask again, say what is different now.
- It refuses an account that can't write to the repo. If GitHub signs the comment as an outsider's, it says so and adds no label after it.
- It refuses a seat that is out (`--out`) or switched off, and names the next one on the list. It also refuses while pause-all is on.
- It refuses text that looks like a secret, and a line that reads as a claim, like `Builder seat:`. It can't tell if something is private: plans, money and legal go on the private ops repo, with `--repo` before `ask`.
- duet has one label for both kinds of ask. While a review ask to duet waits on a PR, a question there is refused. Ask on the PR's issue.
- **Not proven yet:** no seat has answered a real one. The team's notes say that dot and grok start only for a review, so until their listeners take questions too, don't wait for a fast answer.

## Who takes it next

`seats.json` is the one list of seats that reviews and fixes move along, in order. To add a seat or switch one off, change that file. A new seat also goes in `AI_SEATS` (see "Seat names"), or its results are refused. Each seat has these settings:

- `available`: off means the seat gets nothing.
- `may_build`, `may_review`, `may_review_risky`: what it may do. Risky means what `Risky: yes` means on a PR.
- `wake`: what starts it. `comment` or `label`, or `null` when somebody has to run it, like OpenRouter.
- `label`: its wake label, if it has one.

`hand_on_minutes` is how long work may wait for a seat before it moves to the next one. It is 2 hours. Nobody has to wait that long: a seat that has not started 5 minutes after a complete ask can be passed over at once.

```
python3 tools/post-result/seats.py review --built claude --risky --tried dot --out grok
python3 tools/post-result/seats.py fix --failed duet
python3 tools/post-result/seats.py fix --failed duet,dot --plan-by grok
```

- **A review** goes to the first seat on the list from a company that built none of it. If none is left, the builder's company reviews it on another model in a fresh session. On a risky PR, `wake.py` offers that only for the second place, once another company has the first. Until then a risky PR with nobody left goes to evaluation.
- **A fix** that hit its limit goes to the next seat that builds. If that one fails too, a seat that is neither of them evaluates the work. It is ready again once that seat has written the plan. `--plan-by` is refused for a seat that failed the work, may not review risky work, or is not on the list. A finished plan still waits while every seat that builds is out.
- **When every seat that builds is out**, all work pauses. A seat that only reviews never runs it alone.

It only gives advice. The gate still decides which results count. The dispatcher and the gate don't read this list yet.

## Tests

```
python3 tools/post-result/test_post_result.py
python3 tools/post-result/test_older_results.py
python3 tools/post-result/test_wake.py
python3 tools/post-result/test_seats.py
python3 tools/post-result/test_gate_check.py
```
