# Shared skills

This folder holds the skills that Questing builders share. Claude Code, Codex, and their cloud sessions all use the same files here.

Each skill is a folder with one `SKILL.md` file:

```
.agents/skills/<skill-name>/SKILL.md
```

Codex finds skills here by itself. Claude Code loads project skills from `.claude/skills/`, so each skill has a link there, `.claude/skills/<name>`, that points to its folder here. The links hold no text of their own.
Do not copy skills into `.claude/skills/`. Keep one copy, here, so the tools never drift apart. When you add a skill, add its link too: `ln -s ../../.agents/skills/<name> .claude/skills/<name>`. When you remove one, remove its link.

## Which skill runs which pass

Each check or review pass has one skill. Change how a pass works by editing its skill, not by copying the rules into a prompt.

- Soft checks and full checks: automatic, in `.github/workflows/`. A failure goes to [ci-failure-triage](ci-failure-triage/SKILL.md).
- Simulated phones: automatic, in `.github/workflows/phone-journeys.yml`. A change to that file gets [phone-check](phone-check/SKILL.md).
- Code review (critic): [code-review](code-review/SKILL.md).
- Security review (shield): [security](security/SKILL.md), plus [dependency-check](dependency-check/SKILL.md) when packages change.
- QA (probe): [qa](qa/SKILL.md), plus [accessibility-check](accessibility-check/SKILL.md) when screens change.
- Licenses, privacy and wording: [compliance](compliance/SKILL.md).
- Plan check on a section PR: [plan-check](plan-check/SKILL.md).
- Backup review on OpenRouter: [openrouter-review](openrouter-review/SKILL.md).
- Fix round after a fail: [fix-round](fix-round/SKILL.md).
- Merge into main: [merge-gate](merge-gate/SKILL.md).
- Main after merges, and once a day: [main-health-check](main-health-check/SKILL.md).
- After a failure on main or a deploy: [incident-note](incident-note/SKILL.md).

The audit of these passes is in [REVIEW-PASSES-AUDIT.md](REVIEW-PASSES-AUDIT.md).

## When to make a skill

- You did the same multi-step job twice.
- You, or another builder, made the same mistake again.

If neither is true, you don't need a skill yet.

## How to write one

Start `SKILL.md` with a name and a one-line description of when to use it:

```markdown
---
name: skill-name
description: Use when ... (say the job and the moment it applies).
---
```

Then write:

- The steps, in order. Keep each step short.
- One real example of the skill in use.
- How to check the result.

Keep it short and plain. Use lowercase words, not all capitals. Do not add "important" or "think hard" lines.
Use `cheap-ask/SKILL.md` in this folder as the example to copy.

## How to share it

- Add or change a skill through a normal pull request, like any other change.
- Before you add a new skill, look here for one that already does the job.
- If one is close, edit that skill instead of making a near-duplicate.
- Say in the PR what job the skill saves time on.

## Rules

- A skill never contains secrets, keys, tokens or private data.
- Never add a skill from a third-party pack without a review first.
- A skill does not change the team rules in START-HERE.md.

## Our skills and downloaded skills

Skyy, Dec 22, 2026: keep our custom skills separate from downloaded ones, and check them weekly so they do not bloat and keep improving.

- Our own skills stay here, in `.agents/skills/<name>/SKILL.md`.
- Downloaded or third-party skills go in `.agents/vendor-skills/<name>/`, each with a short `SOURCE.md`: repo URL, commit or version, license, date added, security intake result, and who checked.
- Never edit a downloaded skill in place. Put our tweaks in our own skill that points to it.
- No downloaded skill is added without a security intake scan.
- Once a week, any seat runs the [skills-check](skills-check/SKILL.md) skill.
