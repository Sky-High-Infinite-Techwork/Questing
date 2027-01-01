# stage-metrics

Automatic build-speed measurement built into the Questing engine (Skyy, Dec 25, 2026).

- Zero model calls, zero Grok dependency, Python 3 stdlib only.
- Measures per-PR stage times from GitHub timestamps: claim_wait_min, build_min, review_wait_min, review_rounds, ci_min, queue_wait_min.
- ci_min is the time at least one check was running on the PR's last commit before it merged. Checks that run side by side count once. Waits with no check running are recorded apart as ci_idle_min, which has no budget. Checks that start after the merge, such as the measure job, don't count. Rows measured before this change keep their old number until they leave the last ten.
- A line in the history that can't be read is skipped and reported, and the next save drops it. A save that stops partway leaves the old history as it was.
- Compares rolling medians against metrics/speed-baseline.json.
- Flags the slowest stage and opens one deduplicated ready issue labeled speed-fix when a stage breaches budget.
- Prints a ranked bottleneck checklist: stages, CI job and step times, test step times, and disk and Actions cache use where it can read them.
- Speed-fix issues open with: "There's a 10x speedup in here, find it, prove it with the benchmark."
- bench.py times a command several times and writes a before and after proof comment (median of at least 3 runs). The gate (tools/post-result/post_result.py gate) lets a speed-fix PR merge only when that proof is on the current head, the after median is faster, and every CI check on the head passed.
- The claim wait (claim_wait_min) can't be timed locally, so it uses a live proof instead, and its issue stays open until the live number is under budget. See "Speed proof" in tools/post-result/README.md.
- lessons.py prints every lesson and says which ones happened often enough to need a guard. The rules are in [LESSONS.md](../../LESSONS.md).
- Never loosens a test, review, or gate.

Usage:
  python3 tools/stage-metrics/lessons.py
  python3 tools/stage-metrics/stage_metrics.py measure --pr 24 --report
  python3 tools/stage-metrics/stage_metrics.py report
  python3 tools/stage-metrics/bench.py run --label before --cmd "<command>" --runs 5 --out before.json
  python3 tools/stage-metrics/bench.py run --label after --cmd "<command>" --runs 5 --out after.json
  python3 tools/stage-metrics/bench.py compare --before before.json --after after.json --sha <head sha>
