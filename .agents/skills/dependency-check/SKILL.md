---
name: dependency-check
description: Use when a Questing PR adds or changes a package or lockfile, or on the weekly check of main, to find vulnerable packages and licenses that don't fit a commercial app.
---

# Dependency check

## Finished result

Every new or changed package is named, with its known vulnerabilities and its license. A high or critical vulnerability that the app can reach, or a license that would force sharing our code, is a fail.

## Steps

1. See what changed: `git diff origin/main...HEAD -- package.json '*/package.json' package-lock.json`.
2. List known vulnerabilities: `npm audit --json`. Also read the open alerts: `gh api repos/Sky-High-Infinite-Techwork/Questing/dependabot/alerts --jq '.[] | select(.state=="open") | .dependency.package.name'`.
3. For each high or critical one, say if shipped code can reach it. A flaw only in test or build tools (jest, jsdom, eslint) is lower risk. Say which it is.
4. Licenses: read the `license` field of each new or changed package in `package-lock.json`. This needs no install and no network:

   ```
   git diff origin/main...HEAD -- package-lock.json | grep -E '^\+\s+"(node_modules/[^"]+|license)"'
   ```

   If a package has no license field, read `node_modules/<name>/package.json` after `npm ci`.
5. Allowed: MIT, ISC, BSD, Apache-2.0, 0BSD, CC0, Unlicense, BlueOak-1.0.0. MPL-2.0 is fine for a package we do not change. Needs a decision: GPL, AGPL, LGPL, SSPL, BUSL, CC-BY-NC, or no license. Unknown licenses fail until someone decides.
6. A fix is an upgrade in its own small PR, never a downgrade of a feature and never `npm audit fix --force` without reading what it changes.

## Pass or fail

- Fail: a new high or critical vulnerability in shipped code, or a license that needs a decision.
- Pass with a note: existing vulnerabilities that this PR did not add. List them so the weekly check picks them up.

## Output

```
Dependencies on <full head sha>:
- <package> <version>: <severity>, <shipped or test only>, <license>. <fix version if any>
Verdict: pass | fail
```

Post it inside the shield result, or as a compliance result.

## Speed

- Skip this skill when no package file changed, except on the weekly check.
- `npm audit` takes seconds. Do not install anything new to run it.
