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
import shutil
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
# How a question from `wake.py ask` and its answer start. They can talk about a claim or a check, and are neither.
TALK_RE = re.compile(r"\[wake \S+\] question:|Answer [0-9a-f]{16} from \S+:", re.I)

STAGE_HINTS = {
    "claim_wait_min": "Check orchestrator wakeups, ready-label hygiene, and blocked-by unblocking speed.",
    "build_min": "Check PR size (keep <=400 lines), handoff-note clarity, and worktree setup time.",
    "review_wait_min": "Check seat availability, and lease settlement on PRs into main.",
    "review_rounds": "Check pre-flight self-review discipline, lint/typecheck parity, and LESSONS.md guards.",
    "ci_min": "Check CI caching, test parallelism, flaky tests, and soft-checks vs full-checks split.",
    "queue_wait_min": "Check merge queue wait-minutes, batch size, and flaky test ejections.",
}


PROOF_CMD = "python3 tools/stage-metrics/bench.py"
TEN_X = "There's a 10x speedup in here, find it, prove it with the benchmark."


def _secs(start, end):
    s, e = parse_iso(start), parse_iso(end)
    if not s or not e:
        return None
    return round(max(0.0, (e - s).total_seconds()), 1)


def collect_ci_detail(repo, head_sha, token):
    """CI job and step times for a commit, plus test step times. Best effort, never raises."""
    jobs_out, steps_out, tests_out = [], [], []
    if not head_sha:
        return {"ci_jobs": jobs_out, "ci_steps": steps_out, "test_steps": tests_out}
    try:
        runs = api("GET", "/repos/%s/actions/runs?head_sha=%s&per_page=50" % (repo, head_sha), token) or {}
    except Exception:
        return {"ci_jobs": jobs_out, "ci_steps": steps_out, "test_steps": tests_out}
    for run in (runs.get("workflow_runs") or [])[:20]:
        try:
            jobs = api("GET", "/repos/%s/actions/runs/%s/jobs?per_page=100" % (repo, run.get("id")), token) or {}
        except Exception:
            continue
        for job in jobs.get("jobs") or []:
            jname = "%s / %s" % (run.get("name") or "workflow", job.get("name") or "job")
            d = _secs(job.get("started_at"), job.get("completed_at"))
            if d is not None:
                jobs_out.append({"name": jname, "seconds": d})
            for st in job.get("steps") or []:
                sd = _secs(st.get("started_at"), st.get("completed_at"))
                if sd is None:
                    continue
                sname = "%s / %s" % (jname, st.get("name") or "step")
                steps_out.append({"name": sname, "seconds": sd})
                if re.search(r"test|lint|typecheck|build", st.get("name") or "", re.I):
                    tests_out.append({"name": sname, "seconds": sd})
    return {"ci_jobs": jobs_out, "ci_steps": steps_out, "test_steps": tests_out}


def collect_resources(repo, token, path="."):
    """Disk use of the checkout and Actions cache use, where they can be read. Best effort."""
    out = {}
    try:
        du = shutil.disk_usage(path)
        out["disk_free_gb"] = round(du.free / 1e9, 2)
        out["disk_used_pct"] = round(du.used / du.total * 100, 1) if du.total else None
    except Exception:
        pass
    try:
        total = 0
        for root, _dirs, files in os.walk(path):
            if ".git" in root.split(os.sep):
                continue
            for f in files:
                try:
                    total += os.path.getsize(os.path.join(root, f))
                except OSError:
                    pass
        out["checkout_mb"] = round(total / 1e6, 2)
    except Exception:
        pass
    try:
        usage = api("GET", "/repos/%s/actions/cache/usage" % repo, token) or {}
        if "active_caches_size_in_bytes" in usage:
            out["actions_cache_mb"] = round(int(usage["active_caches_size_in_bytes"]) / 1e6, 2)
            out["actions_caches"] = usage.get("active_caches_count")
    except Exception:
        pass
    return out


def _rank(items):
    agg = {}
    for it in items:
        agg.setdefault(it["name"], []).append(float(it["seconds"]))
    ranked = [(round(statistics.median(v), 1), name, len(v)) for name, v in agg.items()]
    ranked.sort(reverse=True)
    return ranked


def over_flag(info, over):
    """Say when the median is over budget, or how many PRs were when the median hides them."""
    if over:
        return " [OVER BUDGET]"
    return " [%d of %d PRs over budget]" % (info["breaches"], info["samples"]) if info.get("breaches") else ""


def bottleneck_checklist(rows, analysis, window=10):
    """Ranked bottleneck checklist: stages, CI jobs, CI steps, test steps, disk and cache."""
    recent = rows[-window:] if window else rows
    lines = ["Ranked bottleneck checklist:"]
    n = 0
    stages = sorted(((info["ratio"], stage, info) for stage, info in analysis["stages"].items()), reverse=True)
    if stages:
        lines.append("Stages (median vs budget, slowest first):")
        for ratio, stage, info in stages:
            n += 1
            flag = over_flag(info, ratio > 1.0)
            lines.append("%d. %s: median %s vs budget %s (%.2fx)%s" % (n, stage, info["median"], info["budget"], ratio, flag))
    for key, title in (("ci_jobs", "CI jobs (median seconds, slowest first)"),
                       ("ci_steps", "CI steps (median seconds, slowest first)"),
                       ("test_steps", "Test, lint, typecheck and build steps (median seconds, slowest first)")):
        items = [it for r in recent for it in (r.get(key) or [])]
        ranked = _rank(items)[:5]
        if ranked:
            lines.append(title + ":")
            for med, name, count in ranked:
                n += 1
                lines.append("%d. %s: %s s (n=%d)" % (n, name, med, count))
    res = [r.get("resources") for r in recent if r.get("resources")]
    if res:
        last = res[-1]
        parts = []
        if last.get("checkout_mb") is not None:
            parts.append("checkout %s MB" % last["checkout_mb"])
        if last.get("disk_used_pct") is not None:
            parts.append("disk %s%% used, %s GB free" % (last["disk_used_pct"], last.get("disk_free_gb")))
        if last.get("actions_cache_mb") is not None:
            parts.append("Actions cache %s MB in %s caches" % (last["actions_cache_mb"], last.get("actions_caches")))
        if parts:
            lines.append("Disk and cache (latest): " + ", ".join(parts))
    if n == 0:
        lines.append("- No timing data yet.")
    return "\n".join(lines)


def parse_iso(value):
    if not value:
        return None
    try:
        return datetime.strptime(value, "%Y-%m-%dT%H:%M:%SZ").replace(tzinfo=timezone.utc)
    except (TypeError, ValueError):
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


TRUSTED_ASSOCIATIONS = ("OWNER", "MEMBER", "COLLABORATOR")


def trusted_only(comments):
    """Keep comments from trusted accounts, like post_result.py does, without the seats' questions and answers."""
    return [c for c in comments if (c.get("author_association") or "").upper() in TRUSTED_ASSOCIATIONS
            and not TALK_RE.match(c.get("body") or "")]


def all_comments(repo, num, token):
    out, page = [], 1
    while True:
        batch = api("GET", "/repos/%s/issues/%d/comments?per_page=100&page=%d" % (repo, num, page), token) or []
        out.extend(batch)
        if len(batch) < 100:
            return out
        page += 1


def all_check_runs(repo, sha, token):
    runs, page = [], 1
    while sha:
        data = api("GET", "/repos/%s/commits/%s/check-runs?per_page=100&page=%d" % (repo, sha, page), token) or {}
        batch = data.get("check_runs") or []
        runs.extend(batch)
        if len(batch) < 100:
            return runs
        page += 1
    return runs


def ready_time(repo, issue_num, issue_created, token, before=None):
    """When the issue became claimable for this claim: the latest 'ready' label before the claim, else issue creation.

    Uses the issue timeline. Falls back to issue creation if the timeline cannot be read.
    """
    latest = None
    try:
        page = 1
        while True:
            events = api("GET", "/repos/%s/issues/%d/timeline?per_page=100&page=%d" % (repo, issue_num, page), token) or []
            for ev in events:
                if ev.get("event") == "labeled" and ((ev.get("label") or {}).get("name") or "").lower() == "ready":
                    t = parse_iso(ev.get("created_at"))
                    if t and before and t > before:
                        continue
                    if t and (latest is None or t > latest):
                        latest = t
            if len(events) < 100:
                break
            page += 1
    except Exception:
        return issue_created
    if latest and issue_created and latest > issue_created:
        return latest
    return latest or issue_created


def measure_pr(repo, pr_num, token):
    pr = api("GET", "/repos/%s/pulls/%d" % (repo, pr_num), token)
    if not pr.get("merged_at"):
        raise ValueError("PR #%d is not merged, so it is not measured." % pr_num)
    comments = trusted_only(all_comments(repo, pr_num, token))
    head_sha = (pr.get("head") or {}).get("sha") or ""
    check_runs = all_check_runs(repo, head_sha, token)

    pr_created = parse_iso(pr.get("created_at"))
    pr_merged = parse_iso(pr.get("merged_at"))
    if not pr_merged:
        raise ValueError("PR #%d has a merge time that can't be read, so it is not measured." % pr_num)

    claim_wait_min = None
    build_min = None
    body = pr.get("body") or ""
    linked = [int(n) for n in ISSUE_LINK.findall(body)]
    if linked:
        issue_num = linked[0]
        try:
            issue = api("GET", "/repos/%s/issues/%d" % (repo, issue_num), token)
            issue_comments = trusted_only(all_comments(repo, issue_num, token))
            issue_created = parse_iso(issue.get("created_at"))
            # The claim that led to this PR is the latest claim posted before the PR was opened.
            claim_time = None
            for c in issue_comments:
                if CLAIM_RE.search(c.get("body") or ""):
                    ct = parse_iso(c.get("created_at"))
                    if ct and pr_created and ct > pr_created:
                        continue
                    if ct and (claim_time is None or ct > claim_time):
                        claim_time = ct
            ready_at = ready_time(repo, issue_num, issue_created, token, before=claim_time)
            if ready_at and claim_time:
                claim_wait_min = mins_between(ready_at, claim_time)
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

    ci_min, ci_idle_min = ci_times(check_runs, pr_merged)
    # Queue wait only exists for PRs merged into main through the merge queue.
    queued_at = None
    base_name = (pr.get("base") or {}).get("ref") or ""
    if base_name == "main":
        try:
            page = 1
            while True:
                events = api("GET", "/repos/%s/issues/%d/timeline?per_page=100&page=%d" % (repo, pr_num, page), token) or []
                for ev in events:
                    if ev.get("event") == "added_to_merge_queue":
                        t = parse_iso(ev.get("created_at"))
                        if t and (queued_at is None or t > queued_at):
                            queued_at = t
                if len(events) < 100:
                    break
                page += 1
        except Exception:
            queued_at = None
    queue_wait_min = mins_between(queued_at, pr_merged) if (queued_at and pr_merged) else None

    row = {
        "pr": pr_num,
        "base": (pr.get("base") or {}).get("ref") or "",
        "merged_at": pr.get("merged_at") or "",
        "changed_lines": int(pr.get("additions") or 0) + int(pr.get("deletions") or 0),
        "claim_wait_min": claim_wait_min,
        "build_min": build_min,
        "review_wait_min": review_wait_min,
        "review_rounds": review_rounds,
        "ci_min": ci_min,
        "ci_idle_min": ci_idle_min,
        "queue_wait_min": queue_wait_min,
    }
    row.update(collect_ci_detail(repo, head_sha, token))
    row["resources"] = collect_resources(repo, token)
    return row


def merge_order(row):
    """Sort key for the log: the merge time, or first when a row has none that is text."""
    merged_at = row.get("merged_at")
    return merged_at if isinstance(merged_at, str) else ""


def load_rows(log_path):
    """Every readable row, oldest merge first. A line that isn't a whole row is skipped and reported, never fatal.

    Only a log that isn't there counts as empty. One that can't be read raises, or the next save would replace it.
    """
    if not log_path:
        return []
    try:
        fh = open(log_path, encoding="utf-8", errors="replace")
    except FileNotFoundError:
        return []
    rows, unreadable = [], 0
    with fh:
        for line in fh:
            if not line.strip():
                continue
            try:
                row = json.loads(line)
            except ValueError:
                row = None
            if isinstance(row, dict):
                rows.append(row)
            else:
                unreadable += 1
    if unreadable:
        print("Skipped %d unreadable line(s) in %s." % (unreadable, log_path), file=sys.stderr)
    rows.sort(key=merge_order)
    return rows


def append_row_idempotent(log_path, row):
    """Add the row unless its PR is already there.

    The whole log is written to a second file that then takes its place, so a write that stops partway leaves the
    old log as it was. It also drops unreadable lines, which the workflow would take for a PR already measured,
    even when this PR is in the log already.
    """
    rows = load_rows(log_path)
    if not any(r.get("pr") == row.get("pr") for r in rows):
        rows.append(row)
    rows.sort(key=merge_order)
    os.makedirs(os.path.dirname(log_path) or ".", exist_ok=True)
    partial = log_path + ".partial"
    with open(partial, "w", encoding="utf-8") as fh:
        fh.write("".join(json.dumps(r, sort_keys=True) + "\n" for r in rows))
    os.replace(partial, log_path)
    return rows


def ci_times(check_runs, merged_at=None):
    """Minutes at least one check was running before the merge, and minutes from first to last with none running.

    Side-by-side checks count once and checks that run one after another add up. Checks that start after the merge,
    like the measure job, are left out: nobody waited for them to merge the PR.
    """
    spans = []
    for cr in check_runs:
        start, end = parse_iso(cr.get("started_at")), parse_iso(cr.get("completed_at"))
        if not start or not end or (merged_at and start >= merged_at):
            continue
        end = min(end, merged_at) if merged_at else end
        if end >= start:
            spans.append((start, end))
    if not spans:
        return None, None
    spans.sort()
    first, reach = spans[0]
    idle = 0.0
    for start, end in spans[1:]:
        if start > reach:
            idle += (start - reach).total_seconds()
        reach = max(reach, end)
    busy = (reach - first).total_seconds() - idle
    return round(busy / 60.0, 2), round(idle / 60.0, 2)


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
        ratio = (med / budget) if budget else 0.0
        breaches = sum(1 for v in vals if v > budget)
        summary[stage] = {"median": med, "budget": budget, "ratio": round(ratio, 2), "samples": len(vals), "breaches": breaches}
        scored.append((ratio, stage, med, budget, breaches))
        over_exact = ratio > 1.0
    scored.sort(reverse=True)
    slowest = scored[0] if scored else None
    # Open an issue only after the configured number of breaches in a row, counting back from the newest PR.
    need = int(baseline.get("open_issue_after_consecutive_breaches") or 1)
    over_budget = []
    for s in scored:
        if not (s[3] and s[2] > s[3]):
            continue
        stage, budget = s[1], s[3]
        streak = 0
        for r in reversed(recent):
            v = r.get(stage)
            if v is None:
                continue
            if v > budget:
                streak += 1
            else:
                break
        summary[stage]["consecutive_breaches"] = streak
        if streak >= need:
            over_budget.append(s)
    return {"window": len(recent), "stages": summary, "slowest": slowest, "over_budget": over_budget}


def format_report(analysis):
    lines = ["Stage metrics (last %d merged PRs):" % analysis["window"]]
    for stage, info in sorted(analysis["stages"].items()):
        flag = over_flag(info, info["ratio"] > 1.0)
        lines.append("- %s: median %s vs budget %s (%.2fx, n=%d)%s" % (
            stage, info["median"], info["budget"], info["ratio"], info["samples"], flag))
    if analysis.get("checklist"):
        lines.append("")
        lines.append(analysis["checklist"])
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
    checklist = analysis.get("checklist") or ""
    body = (
        "## %s\n\n"
        "## Finished result\n\n"
        "Bring %s back under its speed budget (%s) without loosening any test, review, or gate.\n\n"
        "## Data (last %d merged PRs)\n\n"
        "- Stage: %s\n"
        "- Median: %s (budget: %s, ratio: %.2fx, breaches: %d)\n"
        "- Suggested place to look: %s\n\n"
        "%s\n\n"
        "## Proof required before merge\n\n"
        "Post a before and after benchmark on the PR, as a median of at least 3 runs, with %s. "
        "The gate lets a speed-fix PR merge only when the proof is on the current head, the after median is faster, "
        "and every CI check on that head passed. Only claim_wait_min uses a live proof instead: "
        "see Speed proof in tools/post-result/README.md.\n\n"
        "Opened automatically by tools/stage-metrics/stage_metrics.py (no model calls).\n"
    ) % (TEN_X, stage, budget, analysis["window"], stage, med, budget, ratio, breaches,
         STAGE_HINTS.get(stage, ""), checklist, PROOF_CMD)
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
        try:
            row = measure_pr(a.repo, a.pr, token)
        except ValueError as err:
            print("Skipped: %s" % err)
            return 0
        print(json.dumps(row, sort_keys=True))
        rows = load_rows(a.log) if a.dry_run else append_row_idempotent(a.log, row)
        if a.dry_run and not any(r.get("pr") == row.get("pr") for r in rows):
            rows = rows + [row]
        rows.sort(key=merge_order)
        if a.report or a.open_issue:
            analysis = analyze(rows, baseline, a.window)
            analysis["checklist"] = bottleneck_checklist(rows, analysis, a.window)
            print(format_report(analysis))
            if a.open_issue:
                res = maybe_open_speed_issue(a.repo, token, analysis, dry_run=a.dry_run)
                if res:
                    print("Speed issue:", json.dumps(res, sort_keys=True))
        return 0

    rows = load_rows(a.log)
    analysis = analyze(rows, baseline, a.window)
    analysis["checklist"] = bottleneck_checklist(rows, analysis, a.window)
    print(format_report(analysis))
    if a.open_issue:
        res = maybe_open_speed_issue(a.repo, token, analysis, dry_run=a.dry_run)
        if res:
            print("Speed issue:", json.dumps(res, sort_keys=True))
    return 0


if __name__ == "__main__":
    sys.exit(main())
