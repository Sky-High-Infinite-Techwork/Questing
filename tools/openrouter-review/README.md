# openrouter-review

Runs a real review of a Questing PR with an outside model on OpenRouter. It is the backup for checks the working providers can't do themselves, so Questing can keep going on just Claude or just GPT. When to use it is in the [skill](../../.agents/skills/openrouter-review/SKILL.md).

```
python3 tools/openrouter-review/openrouter_review.py --pr 113 --final          # review and print, post nothing
python3 tools/openrouter-review/openrouter_review.py --pr 113 --final --post   # take the leases and post
```

Options: `--roles critic,shield,probe`, `--model`, `--max-price` (dollars, default 2.00).

## What it refuses to check

Sign-in, payments, the ID check and safety features. GPT, Grok or Claude checks those, whichever is from another company than the builder, or a human. The script stops before it asks OpenRouter anything, even for the price, and before it takes a lease. It looks at every changed file, the branches, the title, the linked jobs and their sections, and the descriptions it would send. Then it looks at the changed lines, for a rule kept in an ordinary file. The lists are in `limits.py`.

If it can't tell, it refuses. A pull request with no confirmed job (a "Fixes #12" line or GitHub's own link), the database schema, the service slots, packages and any folder that is not on the list count as "can't tell". When a new section has nothing to do with those four areas, add its folder to `ORDINARY` in `limits.py`, in a PR that another seat checks. There is no option to skip the refusal.

The rule is about what gets checked, not what gets read. While it checks an ordinary change, the model may open other files in this public repo for context.

## How it works

1. It stops if an outside model already checked this version, or is checking it. Then it picks the best one that is up and stores nothing. Each maker is one seat, like `openrouter-moonshotai`. Claude, GPT, Grok and Google models are never used.
2. It makes a throwaway copy of the exact version and a locked box around it. The box shows only the system tools, read-only, and that copy. It has no network, keys, login or root. A review that fills the disk is stopped.
3. The locked packages are downloaded inside the box. That one step is online, and runs no code from the packages. It stops if a package comes from anywhere but the public npm registry.
4. The model reads the change and runs tests and its own experiments in the box.
5. The script posts each result through `tools/post-result`, with its leases, exact-head check and builder check.

## What never becomes a pass

- A changed file the model did not open (for a lock file, the script's list of every package that changed), or a review where no command worked.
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
