# main health

The daily check of main, with no AI. `.github/workflows/main-health.yml` runs it every day at 12:23 UTC, and by hand from the Actions tab.

It runs three checks:

- Tests: the same full checks the merge queue runs, on main.
- npm audit: red on any known high or critical problem. It prints counts only, because the log is public. It sets the npm settings it depends on itself, gives npm none from the machine or the repo, and first gives npm a package with a known problem that only a workspace uses. If npm does not find exactly that problem, in that workspace and nowhere else, the check says it could not run. The same goes for an answer whose list and summary disagree, that names a package we don't have or puts it in a folder that holds another one, that covers another number of packages than the lockfile, or that doesn't fit how npm ended. It also says so, without asking npm, when a package in the lockfile has no name npm can have or no whole version, or when a link leads to anything but our own workspaces, because npm skips those without a word. A field that is there twice, in the lockfile or in an answer, is an error too. npm says nothing about a prerelease, such as 1.2.0-beta.1, of a version with a known problem, so this check can't either.
- License check: red on any license that is not on the `ALLOWED` list in `main_health.py` and not covered by the `REVIEWED` list there. `ALLOWED` holds the licenses from [dependency-check](../../.agents/skills/dependency-check/SKILL.md), plus MIT-0 and Python-2.0, which were accepted as licenses in the same review. Each `REVIEWED` line is one exact package and license, and it counts only when the package's real name and whole download address match. Add a package only after its license was looked at. The list doesn't pin versions, so "ok" is not a fresh license review of a newer version. Only our own workspaces, and the links that lead to them, are skipped.

Both package checks first validate the whole workspace list in the lockfile. We support literal relative folders made of letters (A–Z or a–z), digits, underscores and hyphens, separated by single slashes. Each folder must exist in the lockfile, outside `node_modules`, with no link or download address on the workspace entry. If npm omits the package name because it matches the folder name, a matching link must confirm that name. Names and paths must be unique even ignoring case. A link must be at `node_modules/<workspace name>` and point exactly to that folder. Any name on the link must match too.

Patterns, exclusions, missing folders, ambiguous paths and unsupported links mean both checks say "could not run" before calling npm. A disallowed license on an ordinary external package still reports red.

If a check fails or could not run, it opens one issue called "Main health" that names each one and links the run. While that issue is open, later runs update it. When everything is green, it closes the issue. It only touches an issue it made itself.

Run the two package checks yourself, from the repo root. They install nothing:

```
python3 tools/main-health/main_health.py audit
python3 tools/main-health/main_health.py licenses
```

Tests:

```
python3 tools/main-health/test_main_health.py
```
