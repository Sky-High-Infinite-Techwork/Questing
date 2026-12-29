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
BOARD_SIDE = {"dot": "GPT", "duet": "Claude", "grok": "Grok"}
LABEL_OWNER = {"orch:grok": "grok", "orch:duet": "duet", "orch:dot": "dot"}
# A job with one of these labels is not a stuck claim the dispatcher may release.
HOLD_LABELS = ("who:human", "review", "blocked", "evaluation", "needs-skyy")
# Different company first. Same company only when no other company can take the job.
ORDER = ("duet", "dot", "grok")
SENDER = "dispatcher"
FULL_ROLES = ["critic", "shield", "probe"]
ROLE_RE = re.compile(r"for the (.+?) roles?, marked final", re.I)
ROUND_RE = re.compile(r"Round (\d+)\.")
STATUS_RE = re.compile(r"^\|\s*Grok\s*\|\s*([a-z]+)\s*\|", re.I | re.M)
BOARD_ROW = re.compile(r"^\|\s*(Claude|GPT|Grok)\s*\|\s*([a-z]+)\s*\|", re.I | re.M)
USAGE_RE = re.compile(r"Grok,\s*weekly[^|]*\|\s*([0-9]+(?:\.[0-9]+)?)\s*%", re.I)
def minutes_since(at, now):
    if not at:
        return None
    return (now - at).total_seconds() / 60.0


def grok_capped(status_text):
    """True when the board says capped, the percent is 95 or more, or the reading is missing."""
    if not status_text:
        return True
    row = STATUS_RE.search(status_text)
    if row and row.group(1).lower() == "capped":
        return True
    found = USAGE_RE.search(status_text)
    if not found:
        return True
    return float(found.group(1)) >= GROK_CAP


def board_status(status_text, side):
    """The status word on that side's board row, or empty when the row is missing."""
    for match in BOARD_ROW.finditer(status_text or ""):
        if match.group(1).lower() == side.lower():
            return match.group(2).lower()
    return ""


def seat_capped(seat, status_text):
    """True when this seat must not be asked. Grok stays off when usage cannot be read."""
    if seat == "grok":
        return grok_capped(status_text)
    side = BOARD_SIDE.get(seat)
    return bool(side) and board_status(status_text, side) == "capped"


def held(labels):
    """True when the job is waiting on a person, a check, a block, evaluation, or Skyy."""
    return any(name in labels for name in HOLD_LABELS)


def builder_providers(body):
    return sorted(pr.builder_names(body or "")[1])


def builder_seats(body):
    return sorted(pr.builder_names(body or "")[0])


def is_risky(body):
    found = pr.RISKY_LINE.search(body or "")
    return bool(found and found.group(1).lower() == "yes")


def is_builder_seat(seat, body):
    return any(wake.is_seat(name, seat) or wake.is_seat(seat, name) for name in builder_seats(body))


def eligible(seat, body, status_text, for_review=True):
    """A seat may take this job. The builder seat never reviews its own PR."""
    if seat not in SEAT_PROVIDER:
        return False
    if for_review and is_builder_seat(seat, body):
        return False
    if for_review and is_risky(body) and SEAT_PROVIDER[seat] in set(builder_providers(body)):
        return False
    if seat_capped(seat, status_text):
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


def ask_roles(body):
    """Roles named on the ask's first line. Words elsewhere in the comment do not count."""
    first = (body or "").splitlines()[0] if body else ""
    found = ROLE_RE.search(first)
    if not found:
        return ["critic"]
    text = found.group(1).lower()
    roles = [role for role in FULL_ROLES if re.search(r"\b%s\b" % role, text)]
    return roles or ["critic"]


def next_round(comments):
    """The round for a new head: one more than the highest round already asked on this PR. None after round 6."""
    highest = 0
    for comment in comments or []:
        body = comment.get("body") or ""
        if "questing-wake" not in body:
            continue
        highest = max(highest, ask_round(body))
    if highest >= wake.MAX_ROUND:
        return None
    return highest + 1


def ask_round(body):
    first = (body or "").splitlines()[0] if body else ""
    found = ROUND_RE.search(first)
    if not found:
        return 1
    number = int(found.group(1))
    return number if 1 <= number <= wake.MAX_ROUND else wake.MAX_ROUND


def ask_age(comments, seat, sha, now):
    times = [pr.parse_time(c.get("created_at")) for c in wake.tool_asks(comments, seat, sha)]
    times = [t for t in times if t]
    if not times:
        return None
    return minutes_since(max(times), now)


def has_start(comments, seat, sha):
    return bool(wake.Work(comments, seat, sha).taken)


def any_ask(comments, sha):
    return any(wake.tool_asks(comments, seat, sha) for seat in ORDER)


def ask_details(body, seat, why):
    lines = [why]
    if SEAT_PROVIDER.get(seat) in set(builder_providers(body)):
        lines.append("Use a fresh session and the top model. This seat did not build the PR.")
    if is_risky(body):
        lines.append("This PR is risky. A checker from another company, or a person, is still needed.")
    return " ".join(lines)


def decide(pr_state, now, status_text):
    """Return the actions for one open PR. Each action is safe to compute twice."""
    actions = []
    body = pr_state.get("body") or ""
    sha = pr_state.get("sha") or ""
    comments = pr_state.get("comments") or []
    if pr_state.get("draft") or pr_state.get("base") != "main" or pr_state.get("state") != "open":
        return actions
    if not pr_state.get("checks_green"):
        return actions
    if not trusted_pull(pr_state):
        return actions

    # First ask carries every review role, so a later full ask is not blocked by a probe-only ask.
    if not any_ask(comments, sha):
        rnd = next_round(comments)
        seat = next_seat(body, status_text)
        if seat and rnd:
            actions.append({"kind": "ask", "to": seat, "roles": list(FULL_ROLES), "round": rnd,
                            "why": "final test", "details": ask_details(body, seat, "final test")})
        return actions

    asked = set()
    for seat in ORDER:
        if wake.tool_asks(comments, seat, sha):
            asked.add(seat)
    for seat in ORDER:
        age = ask_age(comments, seat, sha, now)
        if age is None or has_start(comments, seat, sha):
            continue
        latest = wake.tool_asks(comments, seat, sha)[-1]
        roles = ask_roles(latest.get("body"))
        rnd = ask_round(latest.get("body"))
        if seat == "dot" and "probe" in roles and age >= FULL_TEST_MINUTES:
            if eligible("grok", body, status_text) and not has_start(comments, "grok", sha) and "grok" not in asked:
                why = "30-minute full-test backup"
                actions.append({"kind": "ask", "to": "grok", "roles": roles, "round": rnd,
                                "why": why, "details": ask_details(body, "grok", why)})
                asked.add("grok")
                continue
        if age >= CLAIM_MINUTES:
            nxt = next_seat(body, status_text, skip=tuple(asked | {seat}))
            if nxt and not has_start(comments, nxt, sha):
                why = "5-minute claim timeout"
                actions.append({"kind": "ask", "to": nxt, "roles": roles, "round": rnd,
                                "why": why, "details": ask_details(body, nxt, why)})
                asked.add(nxt)
    return actions


def trusted_pull(pull):
    """Only a trusted author, and only a head in this repository."""
    assoc = (pull.get("author_association") or "").upper()
    if assoc not in pr.TRUSTED_ASSOCIATIONS:
        return False
    head = pull.get("head") if isinstance(pull.get("head"), dict) else {}
    repo = ((head.get("repo") or {}).get("full_name") or "")
    base = pull.get("base") if isinstance(pull.get("base"), dict) else {}
    base_repo = ((base.get("repo") or {}).get("full_name") or pr.DEFAULT_REPO)
    if not repo or repo != base_repo:
        return False
    return True


def claim_owners(labels):
    """Every owner label on the job, sorted. More than one is ambiguous."""
    return tuple(sorted(label for label in labels if label in LABEL_OWNER))


def claim_owner(labels):
    owners = claim_owners(labels)
    if len(owners) != 1:
        return None
    return LABEL_OWNER[owners[0]]


def stuck_claim(issue, now):
    """Release a bot claim idle for 2 hours. Never a person's claim, and never a job waiting on a check."""
    labels = set(issue.get("labels") or [])
    if "claimed" not in labels or held(labels):
        return None
    updated = issue.get("updated_at") or ""
    age = minutes_since(pr.parse_time(updated), now)
    if age is None or age < STUCK_MINUTES:
        return None
    if len(claim_owners(labels)) > 1:
        return None
    owner = claim_owner(labels)
    nxt = next_seat(issue.get("body") or "", issue.get("status_text") or "",
                    skip=((owner,) if owner else ()), for_review=False)
    if owner and nxt == owner:
        nxt = None
    return {"kind": "release", "issue": issue.get("number"), "next": nxt, "owner": owner,
            "claim": updated, "why": "2-hour stuck job"}


def release_mark(owner):
    return "<!-- questing-release owner=%s -->" % (owner or "none")


def job_pr_active(pulls, comments_by_pr, issue_number, now):
    """True when an open PR names this job and that PR moved inside the stuck limit."""
    needle = re.compile(r"(?:#|issues/)%d\b" % issue_number)
    for pull in pulls or []:
        if not needle.search(pull.get("body") or ""):
            continue
        times = [pr.parse_time(pull.get("updated_at"))]
        for comment in comments_by_pr.get(pull.get("number"), []):
            times.append(pr.parse_time(comment.get("created_at")))
        times = [t for t in times if t]
        if times and minutes_since(max(times), now) < STUCK_MINUTES:
            return True
    return False


def release_comment(comments):
    """The dispatcher's own release comment. A quote of the mark does not count."""
    found = None
    for comment in comments or []:
        if not pr.trusted(comment):
            continue
        if (comment.get("body") or "").startswith("<!-- questing-release"):
            found = comment
    return found


def comment_follows(comment, release):
    """True when comment is after release. Comment ids break a same-second tie. None means the order is unknown."""
    at = pr.parse_time((comment or {}).get("created_at"))
    released_at = pr.parse_time((release or {}).get("created_at"))
    if at and released_at and at != released_at:
        return at > released_at
    cid, rid = (comment or {}).get("id"), (release or {}).get("id")
    if isinstance(cid, int) and isinstance(rid, int):
        return cid > rid
    return None


def claimed_after(comments, release):
    """True when a trusted claim was posted after this release, or the order cannot be told."""
    for comment in comments or []:
        if not pr.trusted(comment):
            continue
        follows = comment_follows(comment, release)
        if follows is False:
            continue
        body = comment.get("body") or ""
        first = body.splitlines()[0] if body else ""
        if follows is None or "Builder seat:" in body or "claim" in first.lower():
            return True
    return False


def release_owner(release):
    found = re.search(r"owner=([a-z0-9-]+)", (release or {}).get("body") or "")
    return found.group(1) if found else None


def claimed_label_after(events, release):
    """True when the claimed label was added after this release, or the timing is too close to tell.

    Labels can land before the claim comment. GitHub times are whole seconds, so a claimed
    event in the same second as the release is ambiguous and counts as a new claim.
    """
    released_at = pr.parse_time((release or {}).get("created_at"))
    for event in events or []:
        if not isinstance(event, dict) or event.get("event") != "labeled":
            continue
        label = ((event.get("label") or {}).get("name") or "")
        if label != "claimed":
            continue
        at = pr.parse_time(event.get("created_at"))
        if not at or not released_at or at >= released_at:
            return True
    return False


def claim_changed_after(comments, events, release):
    """True when this claim started after the release, by comment or by the claimed label."""
    return claimed_after(comments, release) or claimed_label_after(events, release)


def unfinished_release(labels, comments, events=()):
    """Finish only a release this dispatcher started for the current claim and did not finish."""
    if held(labels) or len(claim_owners(labels)) > 1:
        return False
    release = release_comment(comments)
    if not release or claim_changed_after(comments, events, release):
        return False
    owner = release_owner(release)
    current = claim_owner(labels)
    if owner and current and owner != current and owner != "none":
        return False
    return "claimed" in labels or any(label in LABEL_OWNER for label in labels) or "ready" not in labels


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


def pages(path, token):
    """Read every page of a GitHub list. A missing list is empty."""
    found, page = [], 1
    while True:
        join = "&" if "?" in path else "?"
        batch = pr.api("GET", "%s%spage=%d" % (path, join, page), token)
        if batch is None:
            batch = []
        if not isinstance(batch, list):
            raise pr.Refused("GitHub list was unreadable")
        found.extend(batch)
        if len(batch) < 100:
            return found
        page += 1


def checks_green(checks):
    if not isinstance(checks, dict) or not isinstance(checks.get("check_runs"), list):
        return False
    names = {r.get("name") for r in checks["check_runs"]
             if isinstance(r, dict) and r.get("conclusion") == "success"}
    return {"soft-checks", "full-checks"} <= names


def paused(repo, token):
    try:
        return bool(pr.pause_all_issues(repo, token))
    except pr.Refused:
        return True


def issue_labels(issue):
    labels = []
    for label in issue.get("labels") or []:
        name = label if isinstance(label, str) else (label.get("name") if isinstance(label, dict) else None)
        if name:
            labels.append(name)
    return labels


def recent_seat_activity(comments, now):
    """True when a trusted comment other than our own release is newer than the stuck limit."""
    for comment in comments or []:
        if not pr.trusted(comment):
            continue
        body = comment.get("body") or ""
        if body.startswith("<!-- questing-release"):
            continue
        at = pr.parse_time(comment.get("created_at"))
        if at and minutes_since(at, now) < STUCK_MINUTES:
            return True
    return False


def release_still_current(repo, token, number, seen_labels, action, now, started=False):
    """Re-read pause, the issue, comments and label events. False means do not write."""
    if paused(repo, token):
        return False
    try:
        issue = pr.api("GET", "/repos/%s/issues/%d" % (repo, number), token)
        comments = pr.list_comments(repo, number, token)
        events = pages("/repos/%s/issues/%d/events?per_page=100" % (repo, number), token)
    except pr.Refused:
        return False
    if not isinstance(issue, dict) or not isinstance(events, list):
        return False
    if issue.get("state") != "open":
        return False
    labels = issue_labels(issue)
    if "claimed" not in labels or held(labels):
        return False
    owners = claim_owners(labels)
    seen_owners = claim_owners(seen_labels)
    if len(owners) > 1 or len(seen_owners) > 1:
        return False
    current = claim_owner(labels)
    seen = claim_owner(seen_labels)
    release = release_comment(comments)
    # After this release has started, our own owner-label delete is allowed. A new owner is not.
    in_progress = started or bool(action.get("retry")) or bool(
        release and not claim_changed_after(comments, events, release))
    if in_progress:
        if owners and owners != seen_owners:
            return False
        if not release:
            return False
        later = []
        for comment in comments:
            if comment is release or (comment.get("body") or "").startswith("<!-- questing-release"):
                continue
            follows = comment_follows(comment, release)
            if follows is None and pr.trusted(comment):
                return False
            if follows:
                later.append(comment)
        # A comment after this release is new activity, even when the clock says it is old.
        spoke = any(pr.trusted(comment) for comment in later)
        return not claim_changed_after(comments, events, release) and not spoke
    if owners != seen_owners:
        return False
    age = minutes_since(pr.parse_time(issue.get("updated_at")), now)
    if age is None or age < STUCK_MINUTES:
        return False
    return not recent_seat_activity(comments, now)


def fresh_labels(repo, token, number):
    """Current labels, or None when the issue cannot be read."""
    try:
        issue = pr.api("GET", "/repos/%s/issues/%d" % (repo, number), token)
    except pr.Refused:
        return None
    if not isinstance(issue, dict):
        return None
    return issue_labels(issue)


def finish_release(repo, token, number, labels, action):
    """Clear the stuck claim. Safe to call again if an earlier try stopped halfway."""
    def guard(started):
        if not release_still_current(repo, token, number, labels, action, datetime.now(timezone.utc), started):
            raise pr.Refused("the claim changed before the release. Nothing more was written.")

    guard(False)
    try:
        comments = pr.list_comments(repo, number, token)
        events = pages("/repos/%s/issues/%d/events?per_page=100" % (repo, number), token)
    except pr.Refused:
        raise pr.Refused("the claim could not be read again. Nothing more was written.")
    latest = release_comment(comments)
    started = bool(action.get("retry"))
    if not latest or claim_changed_after(comments, events, latest):
        guard(False)
        owner = action.get("owner") or claim_owner(labels)
        note = ("%s\nReleased: no update from the seat for 2 hours. Offered to %s."
                % (release_mark(owner), action.get("next") or "the next eligible seat"))
        pr.post_comment(repo, number, token, note)
        started = True
    else:
        started = True
    # Add ready before dropping claimed, so a failed write leaves a state the next run still lists.
    guard(started)
    now_labels = fresh_labels(repo, token, number)
    if now_labels is None:
        raise pr.Refused("the claim could not be read again. Nothing more was written.")
    if "ready" not in now_labels:
        guard(started)
        pr.api("POST", "/repos/%s/issues/%d/labels" % (repo, number), token, {"labels": ["ready"]})
    now_labels = fresh_labels(repo, token, number)
    if now_labels is None:
        raise pr.Refused("the claim could not be read again. Nothing more was written.")
    expected = set(claim_owners(labels))
    for label in list(now_labels):
        if label in expected:
            guard(started)
            pr.api("DELETE", "/repos/%s/issues/%d/labels/%s" % (repo, number, label), token)
    now_labels = fresh_labels(repo, token, number)
    if now_labels is None:
        raise pr.Refused("the claim could not be read again. Nothing more was written.")
    if "claimed" in now_labels:
        guard(started)
        pr.api("DELETE", "/repos/%s/issues/%d/labels/claimed" % (repo, number), token)


def main(argv=None):
    argparse.ArgumentParser(description="Hand out Questing jobs. Does nothing without DISPATCHER_BOT_TOKEN.").parse_args(argv)
    token = token_or_stop()
    if not token:
        return 0
    repo = os.environ.get("GITHUB_REPOSITORY", pr.DEFAULT_REPO)
    if paused(repo, token):
        print("Dispatcher paused: pause-all is on. Nothing was posted.")
        return 0
    status = read_status(token)
    now = datetime.now(timezone.utc)
    print("Dispatcher is on. Usage readings stay in memory.")
    try:
        pulls = pages("/repos/%s/pulls?state=open&base=main&per_page=100" % repo, token)
    except pr.Refused as err:
        print("Dispatcher could not read open pull requests: %s" % err)
        return 0
    posted = 0
    for pull in pulls:
        if not trusted_pull(pull):
            continue
        number = pull.get("number")
        sha = ((pull.get("head") or {}).get("sha") or "").lower()
        try:
            comments = pr.list_comments(repo, number, token)
            checks = pr.api("GET", "/repos/%s/commits/%s/check-runs?per_page=100" % (repo, sha), token) or {}
        except pr.Refused:
            continue
        state = {"body": pull.get("body") or "", "sha": sha, "comments": comments,
                 "draft": pull.get("draft"), "base": ((pull.get("base") or {}).get("ref")),
                 "state": pull.get("state"), "checks_green": checks_green(checks),
                 "author_association": pull.get("author_association"),
                 "head": pull.get("head")}
        for action in decide(state, now, status):
            if action["kind"] != "ask":
                continue
            tried = set()
            seat = action["to"]
            while seat and seat not in tried:
                tried.add(seat)
                args = argparse.Namespace(pr=number, sha=sha, to=seat, sender=SENDER,
                                          round=action["round"], roles=action["roles"],
                                          details=ask_details(state["body"], seat, action["why"]),
                                          repo=repo, dry_run=False, wait=False)
                try:
                    wake.do_send(args, token)
                    posted += 1
                    break
                except pr.Refused as err:
                    print("Left PR #%s for later: %s" % (number, err))
                    seat = next_seat(state["body"], status, skip=tuple(tried))
    try:
        issues = pages("/repos/%s/issues?state=open&labels=claimed&per_page=100" % repo, token)
    except pr.Refused:
        issues = []
    released = 0
    for issue in issues:
        if issue.get("pull_request"):
            continue
        labels = [lb.get("name") for lb in issue.get("labels") or [] if isinstance(lb, dict) or isinstance(lb, str)]
        labels = [lb if isinstance(lb, str) else lb.get("name") for lb in labels]
        try:
            comments = pr.list_comments(repo, issue.get("number"), token)
        except pr.Refused:
            continue
        action = stuck_claim({"number": issue.get("number"), "labels": labels,
                              "updated_at": issue.get("updated_at"), "body": issue.get("body") or "",
                              "status_text": status}, now)
        if action and job_pr_active(pulls, {}, issue.get("number"), now):
            # Pull updated_at moves on a push, an ask, a lease or a result.
            action = None
        if not action:
            try:
                events = pages("/repos/%s/issues/%d/events?per_page=100" % (repo, issue.get("number")), token)
            except pr.Refused:
                # Without the label history, a new claim can look like an unfinished release.
                continue
            if unfinished_release(labels, comments, events) and not job_pr_active(pulls, {}, issue.get("number"), now):
                action = {"next": None, "retry": True}
            else:
                continue
        try:
            finish_release(repo, token, issue.get("number"), labels, action)
            released += 1
        except pr.Refused as err:
            print("Left issue #%s claimed: %s" % (issue.get("number"), err))
    print("Dispatcher finished. Asks posted: %d. Stuck claims released: %d." % (posted, released))
    return 0


if __name__ == "__main__":
    sys.exit(main())
