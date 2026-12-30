# main health

The daily check of main, with no AI. `.github/workflows/main-health.yml` runs it every day at 12:23 UTC, and by hand from the Actions tab.

It runs three checks:

- Tests: the same full checks the merge queue runs, on main.
- npm audit: red on any known high or critical problem. It prints counts only, because the log is public.
- License check: red on any license that is not allowed in [dependency-check](../../.agents/skills/dependency-check/SKILL.md) and not in the `REVIEWED` list in `main_health.py`. Each line there is one exact package and license, and it counts only when the package's real name and download address match. Add a package only after its license was looked at.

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
