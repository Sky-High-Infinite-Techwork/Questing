---
name: skills-check
description: Use once a week, or when skills look bloated or out of date, to trim, merge and improve Questing skills, and to check downloaded skills for updates.
---

# Skills check (weekly)

## Finished result

One pull request with the skill tidy-ups, or a short note that nothing needed changing. Our own skills are short, clear and free of duplicates. Downloaded skills sit in their own folder, each with its SOURCE.md, and any update was re-scanned first.

## Where skills live

- Our own skills: `.agents/skills/<name>/SKILL.md`. This is the existing folder.
- Downloaded or third-party skills: `.agents/vendor-skills/<name>/`. Each one has a `SOURCE.md`.
- The two are kept separate, so we always know what we wrote and what came from outside.
- Never edit a downloaded skill in place. Put our tweaks in our own skill that points to it.
- No downloaded skill is added without a security intake scan.

## SOURCE.md for each downloaded skill

Each downloaded skill folder has a short `SOURCE.md` with:

- Repo URL.
- Commit or version.
- License.
- Date added.
- Security intake result.
- Who checked it.

## Steps

1. List every skill in `.agents/skills/` and `.agents/vendor-skills/`.
2. Read all the lessons with the command in [LESSONS.md](../../../LESSONS.md). Note lessons that point at a skill.
3. Trim bloat. Cut lines that repeat, lines nobody uses, and long explanations.
4. Merge duplicates. If two skills do the same job, keep one and point the other to it.
5. Remove rules that never fire. Check the lessons and recent PRs. If a rule never caught anything, propose removing it.
6. Improve unclear wording. Make each step short and plain.
7. Check each downloaded skill's SOURCE.md is complete.
8. Check each downloaded skill for a newer version upstream. Before updating, run the security intake scan on the new version. Record the new commit, date and result in SOURCE.md.
9. Put all changes in one normal pull request. Another seat reviews it. Nothing changes skills silently.
10. If nothing needs changing, post one short note on the job issue or in Discussions instead of a PR.

## Example of good work

```
Skills check, week of 2026-12-22. Seat: duet.
- builder and fix-round both said "never weaken a test" in different words. Kept one wording.
- qa skill had a 12-line intro. Cut to 3 lines.
- vendor skill example-pack: new upstream version v1.4. Intake scan passed. SOURCE.md updated.
PR #NN. Reviewed by grok.
```

## How to check the result

- Every changed skill is still short, plain and has its steps, example and check.
- No downloaded skill was edited in place.
- Every downloaded skill has a complete SOURCE.md.
- Any updated downloaded skill has a new intake scan result.
- The change went through a normal PR reviewed by another seat.
