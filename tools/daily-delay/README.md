# daily delay check

A no-AI daily discussion. One issue, two short rounds, then a checklist.

```
python3 tools/daily-delay/delay_check.py
```

Without `DELAY_CHECK_BOT_TOKEN` it does nothing and says why. The token needs write access to issues in this repo, and read access to `STATUS.md` in Questing-Ops.

With the token it opens `Daily delay check YYYY-MM-DD` around 6 AM MT and asks Claude (`duet`), GPT (`dot`) and Grok (`grok`):

> What are currently the biggest delays in the system and how can we close those gaps?

A new issue is a documented wake event. The pull-request listeners (`wake:dot`, `[wake seat]`) do not start from an issue, and the Questing-Ops heartbeat steps do not yet tell a seat to answer this daily issue. Seats answer only after that Ops change lands, or after Skyy points a listener at this issue. This tool does not add `wake:dot` or `wake:duet`.

Grok is skipped at or over 95% used, from the same usage board PR #402 reads. Expired weekly rows are ignored, so a reset does not keep yesterday's percent. The day is skipped when Claude and GPT are both near their limits, and when round 1 would start with less than 60 minutes before noon MT. Public skip lines stay neutral and do not name a usage reason. Round 2 never goes out in the same run that posted round 1. It goes out when every asked seat has answered, or after noon MT once the last round-1 ask has been up for at least 60 minutes, with the round-1 replies quoted. A seat that has since stopped is not asked in round 2:

> Aside from the replies we got, what are currently the biggest delays in the system and how can we close those gaps?

A rerun finishes asks a failed run left out, and does not post the same ask twice. Only an issue opened by an owner, member or collaborator counts as today's issue.

Cheap ask may add one lowest-tier answer when `OPENROUTER_API_KEY` is set. It never picks jobs or reviews. pause-all stops the run. The issue ends with a checklist: turn the best ideas into normal jobs, and compare the time map by hand the next day.

Tests:

```
python3 tools/daily-delay/test_delay_check.py
```
