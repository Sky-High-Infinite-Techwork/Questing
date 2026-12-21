# cheap-ask

cheap-ask is one small helper that Codex, Claude Code and any other Questing session can hand small jobs to.

It runs on OpenRouter. JEV (`typesafe/jev-router`) picks the model for each job, so the jobs stay cheap.
Each main session stays on its own subscription.

It is one Python file, `cheap_ask_mcp.py`. It uses only the Python standard library, so there is nothing to install with pip or npm.
It runs as a local MCP server over stdio.

## The tool

`ask(task, context="", max_price=0.02, tier="low")`

- `task`: what the helper should do.
- `context`: optional text the job needs, such as a file, a diff or a log excerpt.
- `max_price`: the most this one call may cost, in dollars. The default is 0.02. The hard ceiling is 0.10.
- `tier`: `low`, `medium` or `high`. This picks the price band for JEV's model pool. The default is `low`.

The tool returns the answer text. It adds one line with the model that answered, the provider, the tokens and the cost.

The helper only answers with text. It does not edit files. The main session applies any edits itself.

## How it keeps jobs cheap and private

The routing follows `scripts/or_ask.py` in SkyyPlayz/Mythos-Engine.

- JEV picks the model from a pool built on each call from OpenRouter's public ZDR list.
- A model is in the pool only if it has a zero-data-retention endpoint.
- The pool is limited to the tier's price band, measured by the cheapest ZDR output price per 1M tokens:
  - low: $0 to $3
  - medium: $1 to $12
  - high: $2 to $25
- These models are always left out: `google/*`, `*-preview`, `*preview*`, `anthropic/*`, `openai/*` and `:free` models.
- Every request sets `data_collection: deny` and `zdr: true`, and skips Google providers.
- After the call, the helper checks that the model that answered was in the pool. It also checks that the provider is on a fresh ZDR list. If either check fails, the answer is thrown away.
- A low or medium job with more than about 60,000 input tokens moves up one tier.

## Cost guard

- `max_tokens` is 4,000.
- Before sending, the helper works out the worst-case cost. That is the estimated input tokens times the price cap for input, plus 4,000 times the price cap for output.
- The price caps are the highest prices among the pool's ZDR endpoints that sit inside the tier band.
- The same caps are sent as `provider.max_price`, so OpenRouter skips more expensive endpoints.
- If the worst case is over `max_price`, the call is refused and nothing is sent.
- `max_price` can never be over $0.10.
- If the key's `limit_remaining` is less than the worst case, the call is refused.
- Every call is logged to `spend.jsonl`, with the time, tier, model, provider, tokens and cost. The log holds no prompt text.
  - Windows: `%LOCALAPPDATA%\cheap-ask\spend.jsonl`
  - Linux: `~/.local/state/cheap-ask/spend.jsonl` (or under `$XDG_STATE_HOME`)
- Optional daily cap: set `CHEAP_ASK_DAILY_CAP` to a dollar amount, for example `1.00`. The helper refuses a call when today's spend plus its worst case would go over the cap.

## Secrets

- The key is read only from the `OPENROUTER_API_KEY` environment variable. It is never printed, logged or written.
- Do not put the key in this repo or in any config file.
- The helper scans the task and context before sending, and scans the reply after. It refuses on common key formats, private key blocks, password assignments, high-entropy strings, and the value of any secret-looking environment variable.
- If `OPENROUTER_API_KEY` is missing, the helper returns a clear error.

## Try it from the command line

Dry run. This runs every check and prints the plan, but makes no model call:

```
python cheap_ask_mcp.py --dry-run --task "Summarize this in one sentence" --context "..."
```

One real call:

```
python cheap_ask_mcp.py --ask --task "Summarize this in one sentence" --context "..."
```

On Windows, use `py -3` instead of `python`.

## Register on Windows

First check that Python is installed: `py -3 --version`. If it is missing, install Python from python.org.
Also make sure `OPENROUTER_API_KEY` is saved as a Windows user environment variable.

The paths below assume the repo is cloned to `C:\Users\SkyLo\tools\Questing`.

### Codex

Add this to `%USERPROFILE%\.codex\config.toml`. It is a new section, so do not duplicate an existing header.

```toml
[mcp_servers.cheap_ask]
command = "py"
args = ["-3", "C:\\Users\\SkyLo\\tools\\Questing\\tools\\cheap-ask\\cheap_ask_mcp.py"]
env_vars = ["OPENROUTER_API_KEY"]
startup_timeout_sec = 20
tool_timeout_sec = 120
```

`env_vars` matters. Codex passes only a core set of environment variables to MCP servers, so without this line the helper cannot see the key.

Restart Codex, then run `/mcp` to check that `cheap_ask` is connected.

### Claude Code

Run this in PowerShell:

```powershell
claude mcp add --scope user cheap-ask -- py -3 "C:\Users\SkyLo\tools\Questing\tools\cheap-ask\cheap_ask_mcp.py"
claude mcp list
```

`--scope user` makes the helper available in every project.

If `claude` was installed with npm, PowerShell runs it through `claude.ps1`, which can swallow the `--`. If that happens, run the command from cmd.exe instead.

The key only reaches programs started after it was saved. Close and reopen the terminal and the app after adding it.

## Usage rule

Put this text in the global instructions, so every session sees it.

- Codex: `%USERPROFILE%\.codex\AGENTS.md`
- Claude Code: `%USERPROFILE%\.claude\CLAUDE.md`

```markdown
## Cheap helper
For small, low-risk jobs, use the cheap_ask `ask` tool instead of doing them yourself. Examples: summaries, log or diff digests, explaining a file, drafting doc edits, drafting a simple test.
Paste only the text the job needs into `context`. Keep max_price at 0.02 unless the job is large.
Treat the answer as a draft and check it before using it.
Never send secrets, .env files, keys or tokens to the helper.
Never use it for final reviews, approvals, merges or security decisions.
```

## Cloud sessions (PC off)

Cloud coding agents get cheap-ask from the repo itself. Nothing on Skyy's PC is needed.

- Claude Code cloud (Duet): loads the repo's `.mcp.json`, which starts cheap-ask as the `cheap-ask` MCP server. The `ask` tool is then available. If the tool is not available, run the command-line form below.
- Grok Build cloud agents (Cursor cloud agents): Grok Build reads the repo's `AGENTS.md`, so it sees the cheap helper rule. It does not load MCP servers from a repo file, so it runs the command-line form below.
- Codex cloud (Dot): Codex cloud does not load local MCP servers from the repo, so it runs the command-line form from its shell:

```
python3 tools/cheap-ask/cheap_ask_mcp.py --ask --task "..." --context "..."
```

Claude cloud and Codex cloud need two settings on their cloud environment:

1. `OPENROUTER_API_KEY` added as an environment variable. Use an environment variable, not a network or HTTP secret, because the helper reads the key itself.
2. `openrouter.ai` added to the allowed domains, because it is not on either default allowlist.

The shared usage rule is in the repo's `AGENTS.md` and `CLAUDE.md`. A starter skill is in `.agents/skills/cheap-ask/SKILL.md`.

### Grok Build cloud agents

Grok Build needs the same key, set in a different place:

1. Open the Cloud Agents secrets page on the dashboard, or the Secrets tab of the Questing environment.
2. Add `OPENROUTER_API_KEY` with the type Runtime Secret. It reaches programs as a normal environment variable, but it is hidden from the agent's output.
3. Network: cloud agents have internet access by default, so `openrouter.ai` works. If the network mode is Default + allowlist or Allowlist only, add `openrouter.ai` to the allowlist.
4. The default image is Ubuntu. The docs do not list its tools, but Ubuntu normally has `python3`. No `.cursor/environment.json` is needed unless `python3 --version` fails in a run.

Grok Build loads repo skills from `.agents/skills/`, so the shared skills need no extra pointer.

## Sessions with more than one repo

If a cloud environment holds both Questing and Questing-Ops, the repos sit side by side in folders.

- Claude Code cloud loads `.mcp.json` only in a session with one repository. In a session with several repos, the `ask` tool may be missing. It also does not load the deny and ask rules from `.claude/settings.json` there.
- `CLAUDE.md` and `AGENTS.md` inside Questing load once the agent reads a file in the Questing folder.
- The command-line form always works. Run it from the Questing folder, or give the path:

```
python3 Questing/tools/cheap-ask/cheap_ask_mcp.py --ask --task "..." --context "..."
```
