#!/usr/bin/env python3
"""Hand out review, full-test and stuck jobs. Plain Python, no AI, safe to run twice.

  python3 tools/dispatcher/dispatch.py

Without DISPATCHER_BOT_TOKEN this does nothing and says why. With the token it posts as
SkyHigh-Mythos-Bot through tools/post-result/wake.py. Usage numbers from private Questing-Ops
are read in memory and never printed.
"""
import argparse
import base64
import os
import re
import sys
from datetime import datetime, timezone

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, "..", "post-result"))
import post_result as pr  # noqa: E402
import wake  # noqa: E402

CLAIM_MINUTES = 5
FULL_TEST_MINUTES = 30
STUCK_MINUTES = 120
GROK_CAP = 95  # Grok stops at 95% used
SEAT_PROVIDER = {"dot": "gpt", "duet": "claude", "grok": "grok"}
PROVIDER_SEAT = {"gpt": "dot", "claude": "duet", "grok": "grok"}
# Different company first. Same company only when no other company can take the job.
ORDER = ("duet", "dot", "grok")
RELEASE_MARK = "<!-- questing-release -->"
USAGE_RE = re.compile(r"Grok,\s*weekly[^|]*\|\s*([0-9]+(?:\.[0-9]+)?)\s*%", re.I)
STATUS_RE = re.compile(r"^\|\s*Grok\s*\|\s*([a-z]+)\s*\|", re.I | re.M)


def minutes_since(at, now):
    if not at:
        return None
    return (now - at).total_seconds() / 60.0


def grok_used(status_text):
    """Percent of Grok's weekly limit used, or None when the reading is missing. Never logs the text."""
    if not status_text:
        return None
    found = USAGE_RE.search(status_text)
    if found:
        return float(found.group(1))
    row = STATUS_RE.search(status_text)
    if row and row.group(1).lower() == "capped":
        return float(GROK_CAP)
    return None


def grok_capped(status_text):
    """True when Grok is at or over 95% used, or the reading cannot be trusted. Unknown usage stays off Grok."""
    used = grok_used(status_text)
    return used is None or used >= GROK_CAP


def builder_providers(body):
    found = []
    for match in pr.PROVIDER_LINE.finditer(body or ""):
        found.append(match.group(1).lower())
    return found


def builder_seats(body):
    found = []
    for match in pr.SEAT_LINE.finditer(body or ""):
        found.append(match.group(1).lower())
    return found


def is_builder_seat(seat, body):
    seats = builder_seats(body)
    return any(wake.is_seat(name, seat) or wake.is_seat(seat, name) for name in seats)


def eligible(seat, body, status_text, for_review=True):
    """A seat may take this job. The builder seat never reviews its own PR."""
    if seat not in SEAT_PROVIDER:
        return False
    if for_review and is_builder_seat(seat, body):
        return False
    if seat == "grok" and grok_capped(status_text):
        return False
    return True


def next_seat(body, status_text, skip=(), for_review=True):
    """Next eligible seat. Different company from the builder first. Same company only if no other can."""
    builders = set(builder_providers(body))
    ranked = []
    for seat in ORDER:
        if seat in skip or not eligible(seat, body, status_text, for_review=for_review):
            continue
        same = for_review and SEAT_PROVIDER[seat] in builders
        ranked.append((1 if same else 0, ORDER.index(seat), seat))
    ranked.sort()
    return ranked[0][2] if ranked else None


def ask_age(comments, seat, sha, now):
    times = [pr.parse_time(c.get("created_at")) for c in wake.tool_asks(comments, seat, sha)]
    times = [t for t in times if t]
    if not times:
        return None
    return minutes_since(max(times), now)


def has_start(comments, seat, sha):
    work = wake.Work(comments, seat, sha)
    return bool(work.taken)


def decide(pr_state, now, status_text):
    """Return the actions for one open PR. Each action is a dict the runner can apply twice with no extra effect."""
    actions = []
    body = pr_state.get("body") or ""
    sha = pr_state.get("sha") or ""
    comments = pr_state.get("comments") or []
    if pr_state.get("draft") or pr_state.get("base") != "main" or pr_state.get("state") != "open":
        return actions
    if not pr_state.get("checks_green"):
        return actions

    # Final tests go to the cloud runner: if nobody has been asked for a probe, ask the eligible seat.
    probe_asked = any(wake.tool_asks(comments, seat, sha) and "probe" in (c.get("body") or "")
                      for seat in ORDER for c in comments)
    probe_held = any(pr.live_leases(comments, "probe", sha) or pr.results_for(comments, "probe", sha))
    if not probe_asked and not probe_held:
        seat = next_seat(body, status_text)
        if seat:
            actions.append({"kind": "ask", "to": seat, "roles": ["probe"], "why": "final test"})

    for seat in ORDER:
        age = ask_age(comments, seat, sha, now)
        if age is None or has_start(comments, seat, sha):
            continue
        asks = wake.tool_asks(comments, seat, sha)
        roles = ["critic"]
        if asks and "probe" in (asks[-1].get("body") or ""):
            roles = ["probe"]
        # 30-minute Grok backup for a full test GPT has not started.
        if seat == "dot" and roles == ["probe"] and age >= FULL_TEST_MINUTES:
            if eligible("grok", body, status_text) and not has_start(comments, "grok", sha):
                actions.append({"kind": "ask", "to": "grok", "roles": ["probe"], "why": "30-minute full-test backup"})
            continue
        # 5-minute claim timeout: the ask goes to the next eligible reviewer.
        if age >= CLAIM_MINUTES:
            nxt = next_seat(body, status_text, skip=(seat,))
            if nxt and not has_start(comments, nxt, sha):
                actions.append({"kind": "ask", "to": nxt, "roles": roles, "why": "5-minute claim timeout"})
    return actions


def stuck_claim(issue, now):
    """Release a claimed job with no update from its seat for 2 hours, and offer it on."""
    labels = set(issue.get("labels") or [])
    if "claimed" not in labels:
        return None
    updated = pr.parse_time(issue.get("updated_at"))
    age = minutes_since(updated, now)
    if age is None or age < STUCK_MINUTES:
        return None
    owner = None
    for label in labels:
        if label.startswith("who:"):
            owner = label.split(":", 1)[1]
    body = issue.get("body") or ""
    nxt = next_seat(body, issue.get("status_text") or "", skip=((owner,) if owner in ORDER else ()),
                    for_review=False)
    return {"kind": "release", "issue": issue.get("number"), "next": nxt, "why": "2-hour stuck job"}


def token_or_stop():
    token = os.environ.get("DISPATCHER_BOT_TOKEN", "").strip()
    if token:
        return token
    print("Dispatcher is off: DISPATCHER_BOT_TOKEN is not set. Nothing was posted. "
          "Skyy adds that secret when SkyHigh-Mythos-Bot should hand out jobs.")
    return None


def read_status(token):
    """Read STATUS.md from private Questing-Ops. On any failure, return empty so Grok stays off."""
    try:
        data = pr.api("GET", "/repos/SkyyPlayz/Questing-Ops/contents/STATUS.md", token)
    except pr.Refused:
        return ""
    if not isinstance(data, dict) or not data.get("content"):
        return ""
    try:
        return base64.b64decode(data["content"]).decode("utf-8")
    except (ValueError, UnicodeError):
        return ""


def main(argv=None):
    argparse.ArgumentParser(description="Hand out Questing jobs. Does nothing without DISPATCHER_BOT_TOKEN.").parse_args(argv)
    token = token_or_stop()
    if not token:
        return 0
    # Live reconcile stays behind the token. Tests call decide() and stuck_claim() with fake state.
    status = read_status(token)
    now = datetime.now(timezone.utc)
    print("Dispatcher is on. Usage readings stay in memory. Grok is %s."
          % ("capped" if grok_capped(status) else "under the cap"))
    repo = os.environ.get("GITHUB_REPOSITORY", pr.DEFAULT_REPO)
    try:
        pulls = pr.api("GET", "/repos/%s/pulls?state=open&base=main&per_page=50" % repo, token) or []
    except pr.Refused as err:
        print("Dispatcher could not read open pull requests: %s" % err)
        return 0
    posted = 0
    for pull in pulls:
        number = pull.get("number")
        sha = ((pull.get("head") or {}).get("sha") or "").lower()
        try:
            comments = pr.list_comments(repo, number, token)
            checks = pr.api("GET", "/repos/%s/commits/%s/check-runs?per_page=100" % (repo, sha), token) or {}
        except pr.Refused:
            continue
        runs = checks.get("check_runs") if isinstance(checks, dict) else []
        green = {"soft-checks", "full-checks"} <= {
            r.get("name") for r in runs if r.get("conclusion") == "success"}
        state = {"body": pull.get("body") or "", "sha": sha, "comments": comments,
                 "draft": pull.get("draft"), "base": ((pull.get("base") or {}).get("ref")),
                 "state": pull.get("state"), "checks_green": green}
        for action in decide(state, now, status):
            if action["kind"] != "ask":
                continue
            args = argparse.Namespace(pr=number, sha=sha, to=action["to"], sender="grok", round=1,
                                      roles=action["roles"], details=action["why"], repo=repo,
                                      dry_run=False, wait=False)
            try:
                wake.do_send(args, token)
                posted += 1
            except pr.Refused as err:
                print("Left PR #%s for later: %s" % (number, err))
    try:
        issues = pr.api("GET", "/repos/%s/issues?state=open&labels=claimed&per_page=50" % repo, token) or []
    except pr.Refused:
        issues = []
    released = 0
    for issue in issues:
        if issue.get("pull_request"):
            continue
        labels = [lb.get("name") for lb in issue.get("labels") or []]
        action = stuck_claim({"number": issue.get("number"), "labels": labels,
                              "updated_at": issue.get("updated_at"), "body": issue.get("body") or "",
                              "status_text": status}, now)
        if not action:
            continue
        number = action["issue"]
        try:
            comments = pr.list_comments(repo, number, token)
        except pr.Refused:
            continue
        if any(RELEASE_MARK in (c.get("body") or "") for c in comments):
            continue
        note = ("%s\nReleased: no update from the seat for 2 hours. Offered to %s."
                % (RELEASE_MARK, action["next"] or "the next eligible seat"))
        try:
            pr.post_comment(repo, number, token, note)
            for label in labels:
                if label == "claimed" or label.startswith("who:"):
                    pr.api("DELETE", "/repos/%s/issues/%d/labels/%s" % (repo, number, label), token)
            pr.api("POST", "/repos/%s/issues/%d/labels" % (repo, number), token, {"labels": ["ready"]})
            released += 1
        except pr.Refused as err:
            print("Left issue #%s claimed: %s" % (number, err))
    print("Dispatcher finished. Asks posted: %d. Stuck claims released: %d." % (posted, released))
    return 0


if __name__ == "__main__":
    sys.exit(main())
