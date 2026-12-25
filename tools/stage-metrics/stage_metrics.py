#!/usr/bin/env python3
"""Measure Questing build stage times and auto-open a speed-fix issue for the top bottleneck.

Built into the Questing build engine (Skyy, Dec 25, 2026):
- Zero model calls, zero Grok dependency, Python 3 stdlib only.
- Reads GitHub PR/issue/check-run timestamps for merged PRs.
- Appends one idempotent JSONL row per PR to metrics/stage-times.jsonl.
- Compares rolling medians against metrics/speed-baseline.json budgets.
- Flags the slowest stage and (with --open-issue) opens ONE deduplicated ready
  speed-fix issue when a stage breaches budget.
- Never loosens a test, review, or gate.
"""

import argparse
import json
import os
import re
import statistics
import subprocess
import sys
import urllib.error
import urllib.request
from datetime import datetime, timezone

DEFAULT_REPO = "Sky-High-Infinite-Techwork/Questing"
API = "https://api.github.com"
ISSUE_LINK = re.compile(r"(?:#|/(?:issues)/)(\d+)")
RESULT_SHA_RE = re.compile(r"<!-- questing-result role=\S+ sha=([0-9a-f]{40}) ")
LEASE_MARKER_RE = re.compile(r"<!-- questing-lease role=")
CLAIM_RE = re.compile(r"\bClaim\s+\d{4}-\d{2}-\d{2}|Claimed by me", re.I)

STAGE_HINTS = {
    "claim_wait_min": "Check orchestrator wakeups, ready-label hygiene, and blocked-by unblocking speed.",
    "build_min": "Check PR size (keep <=400 lines), handoff-note clarity, and worktree setup time.",
    "review_wait_min": "Check seat availability, lease settlement, and part-PR critic routing (cheaper model).",
    "review_rounds": "Check pre-flight self-review discipline, lint/typecheck parity, and LESSONS.md guards.",
    "ci_min": "Check CI caching, test parallelism, flaky tests, and soft-checks vs full-checks split.",
    "queue_wait_min": "Check merge queue wait-minutes, batch size, and flaky test ejections.",
}


def parse_iso(value):
    if not value:
        return None
    try:
        return datetime.strptime(value, "%Y-%m-%dT%H:%M:%SZ").replace(tzinfo=timezone.utc)
    except ValueError:
        return None


def mins_between(start, end):
    if not start or not end:
        return None
    delta = (end - start).total_seconds() / 60.0
    return round(max(0.0, delta), 2)


def get_token():
    for name in ("GH_TOKEN", "GITHUB_TOKEN"):
        val = os.environ.get(name)
        if val:
            return val
    try:
        out = subprocess.run(["gh", "auth", "token"], capture_output=True, text=True, timeout=20)
        if out.returncode == 0 and out.stdout.strip():
            return out.stdout.strip()
    except (OSError, subprocess.SubprocessError):
        pass
    return None


def api(method, path, token, body=None):
    data = json.dumps(body).encode() if body is not None else None
    req = urllib.request.Request(API + path, data=data, method=method)
    req.add_header("Accept", "application/vnd.github+json")
    req.add_header("X-GitHub-Api-Version", "2022-11-28")
    req.add_header("User-Agent", "questing-stage-metrics")
    if token:
        req.add_header("Authorization", "Bearer " + token)
    if data is not None:
        req.add_header("Content-Type", "application/json")
    with urllib.request.urlopen(req, timeout=30) as resp:
        raw = resp.read().decode("utf-8")
        return json.loads(raw) if raw else {}


def measure_pr(repo, pr_num, token):
    pr = api("GET", "/repos/%s/pulls/%d" % (repo, pr_num), token)
    comments = api("GET", "/repos/%s/issues/%d/comments?per_page=100" % (repo, pr_num), token) or []
    head_sha = (pr.get("head") or {}).get("sha") or ""
    checks = api("GET", "/repos/%s/commits/%s/check-runs?per_page=100" % (repo, head_sha), token) if head_sha else {}
    check_runs = checks.get("check_runs") or []

    pr_created = parse_iso(pr.get("created_at"))
    pr_merged = parse_iso(pr.get("merged_at"))

    claim_wait_min = None
    build_min = None
    body = pr.get("body") or ""
    linked = [int(n) for n in ISSUE_LINK.findall(body)]
    if linked:
        issue_num = linked[0]
        try:
            issue = api("GET", "/repos/%s/issues/%d" % (repo, issue_num), token)
            issue_comments = api("GET", "/repos/%s/issues/%d/comments?per_page=100" % (repo, issue_num), token) or []
            issue_created = parse_iso(issue.get("created_at"))
            claim_time = None
            for c in issue_comments:
                if CLAIM_RE.search(c.get("body") or ""):
                    claim_time = parse_iso(c.get("created_at"))
                    break
            if issue_created and claim_time:
                claim_wait_min = mins_between(issue_created, claim_time)
            if claim_time and pr_created:
                build_min = mins_between(claim_time, pr_created)
        except Exception:
            pass

    first_review_at = None
    last_pass_at = None
    reviewed_shas = set()
    for c in comments:
        cbody = c.get("body") or ""
        ct = parse_iso(c.get("created_at"))
        if LEASE_MARKER_RE.search(cbody) or RESULT_SHA_RE.search(cbody):
            if ct and (first_review_at is None or ct < first_review_at):
                first_review_at = ct
        m = RESULT_SHA_RE.search(cbody)
        if m:
            reviewed_shas.add(m.group(1))
            if "Verdict: pass" in cbody and ct:
                if last_pass_at is None or ct > last_pass_at:
                    last_pass_at = ct

    review_wait_min = mins_between(pr_created, first_review_at)
    review_rounds = max(1, len(reviewed_shas)) if reviewed_shas else 0

    ci_durations = []
    for cr in check_runs:
        s = parse_iso(cr.get("started_at"))
        e = parse_iso(cr.get("completed_at"))
        d = mins_between(s, e)
        if d is not None:
            ci_durations.append(d)
    ci_min = round(max(ci_durations), 2) if ci_durations else None
    queue_wait_min = mins_between(last_pass_at, pr_merged) if (last_pass_at and pr_merged) else None

    return {
        "pr": pr_num,
        "base": (pr.get("base") or {}).get("ref") or "",
        "merged_at": pr.get("merged_at") or "",
        "changed_lines": int(pr.get("additions") or 0) + int(pr.get("deletions") or 0),
        "claim_wait_min": claim_wait_min,
        "build_min": build_min,
        "review_wait_min": review_wait_min,
        "review_rounds": review_rounds,
        "ci_min": ci_min,
        "queue_wait_min": queue_wait_min,
    }


def load_rows(log_path):
    if not log_path or not os.path.exists(log_path):
        return []
    rows = []
    with open(log_path, encoding="utf-8") as fh:
        for line in fh:
            line = line.strip()
            if line:
                rows.append(json.loads(line))
    return rows


def append_row_idempotent(log_path, row):
    rows = load_rows(log_path)
    if any(r.get("pr") == row.get("pr") for r in rows):
        return rows
    os.makedirs(os.path.dirname(log_path) or ".", exist_ok=True)
    with open(log_path, "a", encoding="utf-8") as fh:
        fh.write(json.dumps(row, sort_keys=True) + "\n")
    rows.append(row)
    return rows


def load_baseline(path):
    with open(path, encoding="utf-8") as fh:
        return json.load(fh)


def analyze(rows, baseline, window=10):
    budgets = baseline.get("budgets") or {}
    recent = rows[-window:] if window else rows
    summary = {}
    scored = []
    for stage, budget in budgets.items():
        vals = [r[stage] for r in recent if r.get(stage) is not None]
        if not vals:
            continue
        med = round(statistics.median(vals), 2)
        ratio = round(med / budget, 2) if budget else 0.0
        breaches = sum(1 for v in vals if v > budget)
        summary[stage] = {"median": med, "budget": budget, "ratio": ratio, "samples": len(vals), "breaches": breaches}
        scored.append((ratio, stage, med, budget, breaches))
    scored.sort(reverse=True)
    slowest = scored[0] if scored else None
    over_budget = [s for s in scored if s[0] > 1.0]
    return {"window": len(recent), "stages": summary, "slowest": slowest, "over_budget": over_budget}


def format_report(analysis):
    lines = ["Stage metrics (last %d merged PRs):" % analysis["window"]]
    for stage, info in sorted(analysis["stages"].items()):
        flag = " [OVER BUDGET]" if info["ratio"] > 1.0 else ""
        lines.append("- %s: median %s vs budget %s (%.2fx, n=%d)%s" % (
            stage, info["median"], info["budget"], info["ratio"], info["samples"], flag))
    if analysis["slowest"]:
        ratio, stage, med, budget, _ = analysis["slowest"]
        lines.append("Slowest stage: %s (median %s vs budget %s, %.2fx). Next look: %s" % (
            stage, med, budget, ratio, STAGE_HINTS.get(stage, "")))
    return "\n".join(lines)


def maybe_open_speed_issue(repo, token, analysis, dry_run=False):
    if not analysis["over_budget"]:
        return None
    ratio, stage, med, budget, breaches = analysis["over_budget"][0]
    title = "Speed fix: %s is over budget (median %s vs %s)" % (stage, med, budget)
    existing = api("GET", "/repos/%s/issues?state=open&labels=speed-fix&per_page=50" % repo, token) or []
    for iss in existing:
        if stage in (iss.get("title") or ""):
            return {"skipped": "already open #%d" % iss["number"]}
    body = (
        "## Finished result\n\n"
        "Bring %s back under its speed budget (%s) without loosening any test, review, or gate.\n\n"
        "## Data (last %d merged PRs)\n\n"
        "- Stage: %s\n"
        "- Median: %s (budget: %s, ratio: %.2fx, breaches: %d)\n"
        "- Suggested place to look: %s\n\n"
        "Opened automatically by tools/stage-metrics/stage_metrics.py (no model calls).\n"
    ) % (stage, budget, analysis["window"], stage, med, budget, ratio, breaches, STAGE_HINTS.get(stage, ""))
    if dry_run:
        return {"dry_run": True, "title": title, "body": body}
    created = api("POST", "/repos/%s/issues" % repo, token, {
        "title": title,
        "body": body,
        "labels": ["enhancement", "speed-fix", "ready"],
    })
    return {"opened": created.get("number"), "url": created.get("html_url")}


def main(argv=None):
    p = argparse.ArgumentParser(description="Measure Questing build stage times and flag the slowest stage.")
    p.add_argument("action", choices=("measure", "report"))
    p.add_argument("--pr", type=int, help="merged PR number to measure")
    p.add_argument("--repo", default=DEFAULT_REPO)
    p.add_argument("--log", default="metrics/stage-times.jsonl")
    p.add_argument("--baseline", default="metrics/speed-baseline.json")
    p.add_argument("--window", type=int, default=10)
    p.add_argument("--report", action="store_true")
    p.add_argument("--open-issue", action="store_true")
    p.add_argument("--dry-run", action="store_true")
    a = p.parse_args(argv)

    baseline = load_baseline(a.baseline)
    token = get_token()
    if a.action == "measure":
        if not a.pr:
            print("--pr is required for measure", file=sys.stderr)
            return 1
        row = measure_pr(a.repo, a.pr, token)
        print(json.dumps(row, sort_keys=True))
        rows = load_rows(a.log) if a.dry_run else append_row_idempotent(a.log, row)
        if a.dry_run and not any(r.get("pr") == row.get("pr") for r in rows):
            rows = rows + [row]
        if a.report or a.open_issue:
            analysis = analyze(rows, baseline, a.window)
            print(format_report(analysis))
            if a.open_issue:
                res = maybe_open_speed_issue(a.repo, token, analysis, dry_run=a.dry_run)
                if res:
                    print("Speed issue:", json.dumps(res, sort_keys=True))
        return 0

    rows = load_rows(a.log)
    analysis = analyze(rows, baseline, a.window)
    print(format_report(analysis))
    if a.open_issue:
        res = maybe_open_speed_issue(a.repo, token, analysis, dry_run=a.dry_run)
        if res:
            print("Speed issue:", json.dumps(res, sort_keys=True))
    return 0


if __name__ == "__main__":
    sys.exit(main())
