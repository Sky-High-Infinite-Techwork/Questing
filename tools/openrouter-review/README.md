# openrouter-review

Runs a real review of a Questing PR with an outside model on OpenRouter. It is the backup for checks the working providers can't do themselves, so Questing can keep going on just Claude or just GPT. When to use it is in the [skill](../../.agents/skills/openrouter-review/SKILL.md).

```
python3 tools/openrouter-review/openrouter_review.py --pr 113 --final          # review and print, post nothing
python3 tools/openrouter-review/openrouter_review.py --pr 113 --final --post   # take the leases and post
```

Options: `--roles critic,shield,probe`, `--model`, `--max-price` (dollars, default 2.00).

## What it refuses to check

Sign-in, payments, the ID check and safety features. GPT, Grok or Claude checks those, whichever is from another company than the builder, or a human. The script stops before it asks OpenRouter anything, even for the price, and before it takes a lease. It refuses everything except a change where every file is on the short `ORDINARY` list in `limits.py`: how the app looks, the shared look pieces that hold no rule from those areas (named one by one), the map and its tiles, plain lists, and the lessons. Posting, chat, profiles and most other sections are not on it, because they hold ID, block, dispute or pay rules. So this backup is for a small part of the work, on purpose.

As a second net, it also refuses when a branch, title, job, section, description or changed line names one of the four areas, or when the pull request has no confirmed job (a "Fixes #12" line or GitHub's own link), or that job is not under a section issue. The section's description is checked too, and never sent. These can only add a refusal. A changed lesson, in LESSONS.md or `metrics/lessons/`, is read more closely: it gets every word that a description gets, and it is refused when it looks like it holds a key, a phone number, an address or a link, or isn't a plain text file that ends with a new line, with only plain keyboard characters (no Windows line ends, curly quotes or hidden characters). Those last faults are looked for in the whole file, not only in the changed lines. That is a filter, not a guarantee: it can't catch a name or a private thing said in other words, so keep those out of a lesson. The unchanged lines that Git shows around a change count too. There is no option to skip it. To add a place to the list, open a PR that another seat checks.

A whole section's pull request can be checked too, when every file in it is on the list. One file outside the list refuses all of it. That pull request links its own section issue, which has no parent. An issue without a parent counts as a section only when GitHub lists sub-issues of it. The title and description of the section and of every job under it, at every level, are checked the way the pull request's own jobs are, and never sent, even when the pull request names that job too. So one job about payments refuses the whole section, whether or not the pull request names it. A job under it that can't be read, or is in another repo, refuses it too. So does any pull request, job or section that GitHub sends without its title or its description field. An empty description is fine.

A new file in `app/ui/` is refused until someone reads it and adds its name to `LOOK_PIECES` in `limits.py`.

The rule is about what gets checked, not what gets read. While it checks an ordinary change, the model may open other files in this public repo for context. Lessons are the exception, because a lesson can quote anything. LESSONS.md, `metrics/lessons/` and all older history are never in the copy it works in, so no command or file can show them. It sees only the lines of a change to a lesson, after they were read as above. If a lesson or its folder is a link or a submodule, the review stops.

## How it works

1. It stops if an outside model already checked this version, or is checking it. Then it picks the best one that is up and stores nothing. Each maker is one seat, like `openrouter-moonshotai`. Claude, GPT, Grok and Google models are never used.
2. It makes a throwaway copy of the exact version, with the version before the change and nothing older, and a locked box around it. The box shows only the system tools, read-only, and that copy. It has no network, keys, login or root. A review that fills the disk is stopped.
3. The locked packages are downloaded inside the box. That one step is online, and runs no code from the packages. It stops if a package comes from anywhere but the public npm registry.
4. The model reads the change and runs tests and its own experiments in the box.
5. The script posts each result through `tools/post-result`, with its leases, exact-head check and builder check.

## What never becomes a pass

- A changed file the model did not open (for a lock file, the script's list of every package that changed), or a review where no command worked.
- A probe that does not say which full checks it ran, the path it used, the errors it tried and what it did not test, or why one does not apply. The script checks that these are filled in, not that they are true. The commands it saw are listed below them.
- A verdict sent in the same message as its proof, or before that role's checklist was shown.
- An answer from another model, a refused call, the money or time limit, or a review that stops early.
- A head that moved during the review, a fork, or a reviewer that differs from the one on `main`.

These end with exit code 1 and no result. If some roles finish and others don't, none are posted. Only a refusal from GitHub during posting can leave some roles posted and others not.

## Needs

- Linux as root, with `unshare` and `setpriv`. Claude's cloud has these. If the box can't be locked, it refuses to run.
- `OPENROUTER_API_KEY`, and `openrouter.ai` and `binaries.prisma.sh` allowed on the network. `binaries.prisma.sh` is for the database tool the app's checks use.
- Credit on the OpenRouter account, and a key whose own limit is not used up. A small PR costs about $0.15. All of Foundation cost $0.67 and took 7 minutes. A key from an organization account cannot read the credit, so there only the limits are checked first.
- A GitHub login for the script. The model never sees it.

Only this public repo is sent. The script can't be pointed at another one, and stops if this one becomes private. Never paste anything from Questing-Ops into a PR to give the reviewer more to go on.

## Tests

```
python3 -m unittest discover -s tools/openrouter-review -p 'test_*.py'
```
