# Check for new copies

From the repo root, with the latest main included in your commit, run

```sh
npm ci --prefix tools/duplication --ignore-scripts --no-audit --no-fund
node --test tools/duplication/check.test.mjs
node tools/duplication/check.mjs "$(git rev-parse origin/main)"
```

The check reads commits, including the baseline in each commit. It ignores uncommitted changes.
Full checks use the pull request or merge group base and the checked-out merge result.
Daily main checks verify the stored count against main itself.

jscpd scans tracked JS and TS sources (including JSX and TSX) in app, server and shared,
excluding test and spec files. A copy needs at least 10 lines and 60 tokens in weak mode
(comments ignored). Temporary fingerprints count repeated copies and tolerate line shifts.
The allowed number of new copies is zero, even if another copy disappears.

If the total drops, set `duplication` in `metrics/speed-baseline.json` to the printed count
and commit that change in the same PR. Loosening the rule requires Skyy's written approval.
