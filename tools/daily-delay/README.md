# daily delay check

A no-AI daily discussion. One issue, two short rounds, then a checklist.

```
python3 tools/daily-delay/delay_check.py
```

Without `DELAY_CHECK_BOT_TOKEN` it does nothing and says why. With the token it opens `Daily delay check YYYY-MM-DD` around 6 AM MT, wakes Claude (`duet`), GPT (`dot`) and Grok (`grok`), and asks:

> What are currently the biggest delays in the system and how can we close those gaps?

Grok is skipped at or over 95% used, using the same usage board PR #402 reads. The day is skipped when Claude and GPT are both near their limits. Round 2 goes out when every woken seat has answered, or at noon MT, with the round-1 replies quoted:

> Aside from the replies we got, what are currently the biggest delays in the system and how can we close those gaps?

Cheap ask may add one lowest-tier answer when `OPENROUTER_API_KEY` is set. It never picks jobs or reviews. pause-all stops the run. The issue ends with a checklist: turn the best ideas into normal jobs, and compare the time map by hand the next day.

Tests:

```
python3 tools/daily-delay/test_delay_check.py
```
