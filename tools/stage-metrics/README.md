# stage-metrics

Automatic build-speed measurement built into the Questing engine (Skyy, Dec 25, 2026).

- Zero model calls, zero Grok dependency, Python 3 stdlib only.
- Measures per-PR stage times from GitHub timestamps: claim_wait_min, build_min, review_wait_min, review_rounds, ci_min, queue_wait_min.
- Compares rolling medians against metrics/speed-baseline.json.
- Flags the slowest stage and opens one deduplicated ready issue labeled speed-fix when a stage breaches budget.
- Never loosens a test, review, or gate.

Usage:
  python3 tools/stage-metrics/stage_metrics.py measure --pr 24 --report
  python3 tools/stage-metrics/stage_metrics.py report
