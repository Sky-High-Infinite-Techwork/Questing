---
name: cheap-ask
description: Use when you have a small, low-risk text job, such as a summary, extraction, simple draft or classification, and want a cheap helper model to do it.
---

# cheap-ask

cheap-ask sends one small job to a cheap model through OpenRouter and returns the answer as text.
It needs `OPENROUTER_API_KEY` in the environment. It never prints the key.

## When to use it

- Summaries of a log, a diff or a file.
- Pulling a list of items out of text.
- A first draft of a doc edit or a simple test.
- Sorting items into a few groups.

## When not to use it

- Never send secrets, keys, tokens, `.env` files or private data.
- Never use it for code review, security, merges, approvals or final decisions.
- If the key is missing or the call fails, do the job yourself.

## Steps

1. Pick the job. Write it as one clear task.
2. Copy only the text the job needs.
3. Optional check with no cost:

   ```
   python3 tools/cheap-ask/cheap_ask_mcp.py --dry-run --task "<task>" --context "<text>"
   ```

4. Make the call. If your session has the cheap-ask `ask` tool, you can use that instead.

   ```
   python3 tools/cheap-ask/cheap_ask_mcp.py --ask --task "<task>" --context "<text>"
   ```

5. Read the answer. It is a draft. Check it against the source before you use it.
6. The last line shows the model and the cost. Keep `max_price` at 0.02 unless the job is large. The hard cap is $0.10.

## Example

Task: classify a report as a bug or a feature.

```
python3 tools/cheap-ask/cheap_ask_mcp.py --ask --task "Classify this as bug or feature" --context "the save button does nothing"
```

Real result from a test run:

```
Bug - the save button not responding is broken behavior.

[cheap-ask: model=mistralai/mistral-5-nano provider=Mistral tier=low tokens in=163 out=58 cost=$0.000017]
```

More detail is in `tools/cheap-ask/README.md`.
