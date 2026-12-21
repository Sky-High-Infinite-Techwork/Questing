# Questing instructions for Claude

Read START-HERE.md first. It has the job board and the team rules.

## Cheap helper

For small, low-risk jobs, hand the job to cheap-ask instead of doing it yourself. Examples: summaries, extraction, simple drafts, classification.

- As a tool: use the cheap-ask `ask` tool, if your session has it.
- From the shell: `python3 tools/cheap-ask/cheap_ask_mcp.py --ask --task "..." --context "..."`
- To check first with no cost: use `--dry-run` instead of `--ask`.

Paste only the text the job needs into `context`. Treat the answer as a draft and check it before using it.
Never send secrets, keys, tokens, .env files or private data to cheap-ask.
Never use it for code review, security, merges, approvals or final decisions.
If cheap-ask is not available (for example, no OPENROUTER_API_KEY), just do the job yourself.

Shared skills live in `.agents/skills/<name>/SKILL.md`. Claude does not load this folder by itself, so check it for a skill that fits the job and follow it. Read `.agents/skills/README.md` before you make or change one.
