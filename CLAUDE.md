# Questing instructions for Claude

Read START-HERE.md first. It has the job board and the team rules.

Every build follows [COMPANY-GOAL.md](COMPANY-GOAL.md). Before you build or review code, read [QUALITY.md](QUALITY.md).

## Reuse shared code first

Follow [QUALITY.md](QUALITY.md). Before starting a slice, skim lessons for your area in `Questing-Ops/07-team/LESSONS.md`. Check these locations before writing new code.

- Use the existing data path through `app/actions/send.ts`, `app/data/`, `app/store/database.ts`, `app/outbox/` and `server/src/actions/`.
- Check `shared/` for limits and lists, including `posting-limits.ts`, `choices.ts`, `fields.ts` and `job-types.ts`. Define each new shared number or list once there and import it into screens.
- Find action types in `shared/actions/` and `shared/action.ts`, and UI components and styles in `app/ui/` and `app/theme/`.

Answer these questions where they apply.

1. What existing code can I reuse?
2. Where is the single source of truth?
3. What could this change break?
4. What happens if it fails, and how will we know?
5. What happened when I tested it the way a real user would?

If these questions reveal a clearly better approach, record a **trial** lesson in `Questing-Ops/07-team/LESSONS.md` as part of the same PR's work. Explain what you found, why it improves things, why the old approach existed and what the change might cost later. If you lack access, flag it in the handoff without sharing private details. For public review findings, follow [LESSONS.md](LESSONS.md) separately.

Use the [PR template](.github/PULL_REQUEST_TEMPLATE.md) for every PR. When using the API, copy and complete the applicable sections in the body you send. Do not rely on web prefill.

For a big or risky PR, fill in **Big or risky changes** with the impact, rollback steps and decision note. This includes changes to shared code, data storage, payments, authentication, settings or many files.

Never add a step or round when an existing step can cover the checks. During the existing other-company review, check any new lessons and verify that the reason in the decision note matches the code.

## The build flow

Skyy, Dec 26, 2026. This is for every AI. The steps are in START-HERE.md, under the names in quotes.

1. "Planning": a section is built only after its plan has passed its check.
2. "Branches": small PRs into a section branch need only green soft checks. No review by another AI, and no asking Skyy.
3. "Section into main", in this order: finished plan and update from main, open the PR into main, review and full test by an AI that did not build it, a run-through on a simulated iPhone and a simulated Android, then the merge queue. Skyy's test on a real phone comes once per batch of sections and before each release. It does not hold up a section.
4. "Changes the design doesn't show": when you add anything people will see that the design doesn't show, write a design note in Questing-Ops. It is part of finishing the job, for plans and for builds.
5. "Skyy signs off on major things first": words people agree to, and the major details of whole new pages or steps, need Skyy's sign-off in the design before the exact version is built. Until then, build the groundwork with a "Waiting for sign-off" placeholder.
6. "Fix the cause, not the symptom" (Skyy, Dec 27, 2026): when anything breaks, read and follow that section in START-HERE.md.

## Cheap helper

For small, low-risk jobs, hand the job to cheap-ask instead of doing it yourself. Examples: summaries, extraction, simple drafts, classification.

- As a tool: use the cheap-ask `ask` tool, if your session has it.
- From the shell: `python3 tools/cheap-ask/cheap_ask_mcp.py --ask --task "..." --context "..."`
- To check first with no cost: use `--dry-run` instead of `--ask`.

Paste only the text the job needs into `context`. Treat the answer as a draft and check it before using it.
Never send secrets, keys, tokens, .env files or private data to cheap-ask.
Never use it for code review, security, merges, approvals or final decisions.
If cheap-ask is not available (for example, no OPENROUTER_API_KEY), just do the job yourself.

Shared skills live in `.agents/skills/<name>/SKILL.md`. Claude Code loads them through the links in `.claude/skills/`, which point to that folder. Edit the file in `.agents/skills/`, never a copy. Read `.agents/skills/README.md` before you make or change one.

## Teams, roles and results

The team rules are in START-HERE.md, under "Join the team" and "Teams working in parallel".
Role skills are in `.agents/skills/<role>/SKILL.md`, such as code-review, security and qa. Check that folder for the role you are doing.
If you run the job board, follow `.agents/skills/orchestrator/SKILL.md` step by step. Any seat on any provider can do it. The parts and their order are in `PARTS.md`.
Post leases and tip-bound results with `python3 tools/post-result/post_result.py`. See `tools/post-result/README.md`.
