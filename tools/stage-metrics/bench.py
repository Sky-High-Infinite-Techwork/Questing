#!/usr/bin/env python3
"""Before and after benchmark for speed-fix pull requests.

Skyy, Dec 25, 2026: every speed-fix PR posts a before and after benchmark, as a
median of several runs, and merges only if it is proven faster and all tests pass.
Zero model calls, Python 3 stdlib only.

Steps for a speed-fix PR:
  1. On the base commit (before the change):
       python3 tools/stage-metrics/bench.py run --label before --cmd "<command>" --runs 5 --out before.json
  2. On the PR head commit (after the change):
       python3 tools/stage-metrics/bench.py run --label after --cmd "<command>" --runs 5 --out after.json
  3. Build the proof comment:
       python3 tools/stage-metrics/bench.py compare --before before.json --after after.json --sha <head sha> > proof.md
  4. Post proof.md as a PR comment. The gate (post_result.py gate) reads it.

Use the same command, the same machine, and the same run count for before and after.
Each run gets one warm-up first, which is not counted.
Exit codes for compare: 0 proven faster, 1 not proven faster, 2 bad input.
"""

import argparse
import json
import math
import os
import platform
import re
import shlex
import statistics
import subprocess
import sys
import time
from datetime import datetime, timezone

MIN_RUNS = 3
SHA_RE = re.compile(r"^[0-9a-f]{40}$")


def run_once(cmd, cwd, timeout):
    start = time.perf_counter()
    proc = subprocess.run(cmd, shell=True, cwd=cwd, timeout=timeout,  # nosec B602 - the benchmark command is chosen by the seat, like a shell alias
                          stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    return time.perf_counter() - start, proc.returncode


def do_run(a):
    if a.runs < MIN_RUNS:
        print("Refused: --runs must be at least %d so the median means something." % MIN_RUNS, file=sys.stderr)
        return 2
    if a.warmup:
        run_once(a.cmd, a.cwd, a.timeout)
    times, codes = [], []
    for _ in range(a.runs):
        secs, code = run_once(a.cmd, a.cwd, a.timeout)
        times.append(round(secs, 4))
        codes.append(code)
    try:
        sha = subprocess.run(["git", "rev-parse", "HEAD"], cwd=a.cwd, capture_output=True,
                             text=True, timeout=20).stdout.strip()
        dirty = subprocess.run(["git", "status", "--porcelain", "--untracked-files=no"], cwd=a.cwd,
                               capture_output=True, text=True, timeout=20).stdout.strip()
    except (OSError, subprocess.SubprocessError):
        sha, dirty = "", ""
    if a.sha and a.sha.lower() != sha.lower():
        print("Refused: --sha %s is not the checked-out commit %s." % (a.sha[:12], sha[:12] or "unknown"), file=sys.stderr)
        return 2
    if dirty:
        print("Refused: the checkout has uncommitted changes, so the commit does not match what was measured.", file=sys.stderr)
        return 2
    result = {
        "label": a.label,
        "cmd": a.cmd,
        "sha": sha.lower(),
        "runs": a.runs,
        "warmup": bool(a.warmup),
        "times_s": times,
        "exit_codes": codes,
        "median_s": round(statistics.median(times), 4),
        "machine": platform.node(),
        "cpus": os.cpu_count(),
        "recorded_at": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
    }
    text = json.dumps(result, indent=2, sort_keys=True)
    if a.out:
        with open(a.out, "w", encoding="utf-8") as fh:
            fh.write(text + "\n")
    print(text)
    if any(c != 0 for c in codes):
        print("Warning: the command failed on %d of %d runs. Fix that before using this benchmark."
              % (sum(1 for c in codes if c != 0), len(codes)), file=sys.stderr)
        return 1
    return 0


def load(path):
    with open(path, encoding="utf-8") as fh:
        return json.load(fh)


def judge(before, after):
    """Return (ok, reasons). Proven faster only when every rule holds."""
    reasons = []
    for name, d in (("before", before), ("after", after)):
        runs = int(d.get("runs") or 0)
        times = d.get("times_s") or []
        if runs < MIN_RUNS or len(times) < MIN_RUNS:
            reasons.append("%s has %d runs; at least %d are needed for a median" % (name, min(runs, len(times)), MIN_RUNS))
        if any(c != 0 for c in d.get("exit_codes") or []):
            reasons.append("%s had a failed run" % name)
    if (before.get("cmd") or "") != (after.get("cmd") or ""):
        reasons.append("before and after ran different commands")
    for key, label in (("machine", "machine"), ("cpus", "CPU count"), ("warmup", "warm-up setting")):
        if before.get(key) != after.get(key):
            reasons.append("before and after used a different %s" % label)
    bsha = (before.get("sha") or "").lower()
    if not SHA_RE.match(bsha):
        reasons.append("before benchmark does not record the full commit it measured")
    elif bsha == (after.get("sha") or "").lower():
        reasons.append("before and after were measured on the same commit")
    if int(before.get("runs") or 0) != int(after.get("runs") or 0):
        reasons.append("before and after used different run counts")
    medians = {}
    for name, d in (("before", before), ("after", after)):
        times = d.get("times_s") or []
        codes = d.get("exit_codes") or []
        good = (len(times) == int(d.get("runs") or 0) and len(codes) == len(times)
                and all(isinstance(t, (int, float)) and math.isfinite(t) and t > 0 for t in times))
        if not good:
            reasons.append("%s samples are missing, mismatched, or not positive numbers" % name)
            medians[name] = 0.0
            continue
        computed = round(statistics.median(times), 4)
        stored = d.get("median_s")
        if not isinstance(stored, (int, float)) or abs(float(stored) - computed) > 0.0001:
            reasons.append("%s median does not match its own runs" % name)
        medians[name] = computed
    b = medians["before"]
    af = medians["after"]
    if b <= 0:
        reasons.append("before median is missing or zero")
    elif af >= b:
        reasons.append("after median %s s is not faster than before median %s s" % (af, b))
    return (not reasons), reasons


def proof_text(before, after, sha, ok, reasons):
    b = float(before.get("median_s") or 0)
    af = float(after.get("median_s") or 0)
    speedup = round(b / af, 2) if af > 0 else 0
    change = round((b - af) / b * 100, 1) if b > 0 else 0
    lines = [
        "<!-- questing-speed-proof sha=%s -->" % sha,
        "## Speed benchmark (median of several runs)",
        "",
        "- Command: `%s`" % (after.get("cmd") or before.get("cmd") or ""),
        "- Before: median %s s over %s runs (commit %s)" % (b, before.get("runs"), (before.get("sha") or "")[:12]),
        "- After: median %s s over %s runs (commit %s)" % (af, after.get("runs"), (after.get("sha") or "")[:12]),
        "- Change: %s%% faster, %sx speedup" % (change, speedup) if af < b else "- Change: not faster",
        "- Before runs (s): %s" % ", ".join(str(t) for t in before.get("times_s") or []),
        "- After runs (s): %s" % ", ".join(str(t) for t in after.get("times_s") or []),
        "- Proven faster: %s" % ("yes" if ok else "no"),
    ]
    for r in reasons:
        lines.append("- Problem: %s" % r)
    lines.append("")
    lines.append("Posted with tools/stage-metrics/bench.py. The gate checks this proof on the current head.")
    return "\n".join(lines)


def do_compare(a):
    try:
        before, after = load(a.before), load(a.after)
    except (OSError, ValueError) as err:
        print("Refused: cannot read benchmark files: %s" % err, file=sys.stderr)
        return 2
    measured = (after.get("sha") or "").lower()
    if not SHA_RE.match(measured):
        print("Refused: the after benchmark does not record the full commit it measured.", file=sys.stderr)
        return 2
    sha = (a.sha or measured).lower()
    if not SHA_RE.match(sha):
        print("Refused: --sha must be the full 40-character PR head SHA.", file=sys.stderr)
        return 2
    if sha != measured:
        print("Refused: the after benchmark was measured on %s, not on %s. Rerun it on the PR head." % (measured[:12], sha[:12]),
              file=sys.stderr)
        return 2
    ok, reasons = judge(before, after)
    print(proof_text(before, after, sha, ok, reasons))
    return 0 if ok else 1


def main(argv=None):
    p = argparse.ArgumentParser(description="Before and after benchmark for speed-fix PRs.")
    sub = p.add_subparsers(dest="action", required=True)
    r = sub.add_parser("run", help="time a command several times and record the median")
    r.add_argument("--cmd", required=True, help="the command to time, the same for before and after")
    r.add_argument("--label", choices=("before", "after"), required=True)
    r.add_argument("--runs", type=int, default=5)
    r.add_argument("--no-warmup", dest="warmup", action="store_false")
    r.add_argument("--timeout", type=int, default=1800, help="seconds per run")
    r.add_argument("--cwd", default=None)
    r.add_argument("--sha", help="commit measured (default: git rev-parse HEAD)")
    r.add_argument("--out", help="write the result JSON here")
    c = sub.add_parser("compare", help="compare before and after and print the proof comment")
    c.add_argument("--before", required=True)
    c.add_argument("--after", required=True)
    c.add_argument("--sha", help="full PR head SHA the proof is for (default: the after commit)")
    a = p.parse_args(argv)
    return do_run(a) if a.action == "run" else do_compare(a)


if __name__ == "__main__":
    sys.exit(main())
