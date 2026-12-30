---
name: dependency-check
description: Use when a Questing PR adds or changes a package or lockfile, or on the weekly check of main, to find vulnerable packages and licenses that don't fit a commercial app.
---

# Dependency check

## Finished result

Every new or changed package is named, with its known vulnerabilities and its license. A high or critical vulnerability that the app can reach, or a license that would force sharing our code, is a fail. A check that could not run is named, and then there is no pass.

## Steps

Read the files. Do not install or run anything from the PR: a package can run its own code while it installs.

1. See what changed: `git diff origin/main...HEAD -- package.json '*/package.json' package-lock.json`.
2. List known vulnerabilities from the lockfile alone: `npm audit --package-lock-only --json`. Compare with the same command on main, so you know which ones the PR adds.
3. For each high or critical one, say if shipped code can reach it. A flaw only in test or build tools (jest, jsdom, eslint) is lower risk. Say which it is.
4. Licenses: read the `license` field of each new or changed package in `package-lock.json`. This needs no install and no network:

   ```
   git diff origin/main...HEAD -- package-lock.json | grep -E '^\+\s+"(node_modules/[^"]+|license)"'
   ```

   If a package has no license field there, read what the registry says: `npm view <name>@<version> license`.
5. Allowed: MIT, ISC, BSD, Apache-2.0, 0BSD, CC0, Unlicense, BlueOak-1.0.0. MPL-2.0 is fine for a package we do not change. Needs a decision: GPL, AGPL, LGPL, SSPL, BUSL, CC-BY-NC, or no license. Unknown licenses fail until someone decides. Packages already decided on are in the `REVIEWED` list in `tools/main-health/main_health.py`, and `python3 tools/main-health/main_health.py licenses` checks the whole lockfile.
6. A fix is an upgrade in its own small PR, never a downgrade of a feature and never `npm audit fix --force` without reading what it changes.

If a question can only be answered by installing, do it in a throwaway container with no GitHub login, keys or other secrets in it, and with `npm ci --ignore-scripts`.

## Open alerts are a separate job

GitHub's dependency alerts need a login with extra access. Read them only on the check of main, from a clean copy of main, and never in the session or folder that holds a PR's code. Alerts are private: put them in Questing-Ops or tell Skyy, and never list them in this repo.

## Pass or fail

- Fail: a new high or critical vulnerability in shipped code, or a license that needs a decision.
- No pass yet: the audit or a license could not be read. Say which one and why, and don't post a pass until it can.
- Pass with a note: existing vulnerabilities that this PR did not add. Give the count only, so the check of main picks them up.

## Output

```
Dependencies on <full head sha>:
- <package> <version>: <severity>, <shipped or test only>, <license>. <fix version if any>
Could not check: <what and why, or nothing>
Verdict: pass | fail
```

Name only packages the PR adds or changes. Post it inside the shield result, or as a compliance result. How a flaw could be used against us goes in Questing-Ops, not here.

## Speed

- Skip this skill when no package file changed, except on the weekly check.
- Reading the lockfile takes seconds. Nothing has to be installed.
