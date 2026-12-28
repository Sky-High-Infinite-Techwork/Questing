#!/usr/bin/env python3
"""Open the daily delay check, wake the seats, and post round 2. No AI in this tool.

  python3 tools/daily-delay/delay_check.py

Without DELAY_CHECK_BOT_TOKEN this does nothing and says why. Cheap ask may join
at the lowest tier when OPENROUTER_API_KEY is set. Usage readings stay in memory.
"""
import argparse
import os
import re
import sys
from datetime import datetime, timezone
from urllib.parse import quote
from zoneinfo import ZoneInfo

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, "..", "post-result"))
sys.path.insert(0, HERE)
import post_result as pr  # noqa: E402
import usage  # noqa: E402
import wake  # noqa: E402

MT = ZoneInfo("America/Denver")
Q1 = "What are currently the biggest delays in the system and how can we close those gaps?"
Q2 = "Aside from the replies we got, what are currently the biggest delays in the system and how can we close those gaps?"
TITLE = "Daily delay check %s"
SEAT_TAG = {"duet": "Duet", "dot": "Dot", "grok": "Grok"}
ROUND1 = "<!-- questing-delay-check round=1 -->"
ROUND2 = "<!-- questing-delay-check round=2 -->"
SKIP = "<!-- questing-delay-check skip -->"
CHECKLIST = "<!-- questing-delay-check checklist -->"
CHEAP = "<!-- questing-delay-check cheap round=%d -->"
QUOTE_LIMIT = 800


def token_or_stop():
    token = os.environ.get("DELAY_CHECK_BOT_TOKEN", "").strip()
    if token:
        return token
    print("Daily delay check is off: DELAY_CHECK_BOT_TOKEN is not set. Nothing was posted. "
          "Skyy adds that secret when the daily discussion should run.")
    return None


def mt_now(now=None):
    now = now or datetime.now(timezone.utc)
    if now.tzinfo is None:
        now = now.replace(tzinfo=timezone.utc)
    return now.astimezone(MT)


def issue_title(day):
    return TITLE % day


def mark_in(comments, mark):
    return any(mark in (c.get("body") or "") for c in comments)


def woken_seats(status_text):
    seats = []
    for seat in wake.SEATS:
        if seat == "grok" and usage.grok_capped(status_text):
            continue
        seats.append(seat)
    return seats


def seat_answered(comments, seat, after_mark):
    """A short reply from that seat after the named round mark. Wake lines do not count."""
    seen_round = False
    tag = re.compile(r"^\[%s\]" % re.escape(SEAT_TAG[seat]), re.I)
    for comment in comments:
        body = comment.get("body") or ""
        if after_mark in body:
            seen_round = True
            continue
        if seen_round and tag.match(body) and not body.startswith("[wake "):
            return True
    return False


def cheap_answered(comments, rnd):
    return mark_in(comments, CHEAP % rnd)


def all_answered(comments, seats, cheap):
    if not mark_in(comments, ROUND1):
        return False
    if not all(seat_answered(comments, seat, ROUND1) for seat in seats):
        return False
    return (not cheap) or cheap_answered(comments, 1)


def round1_replies(comments, seats):
    """Quote each round-1 reply. The workflow does the quoting, never a paid seat."""
    quotes = []
    tags = {SEAT_TAG[s]: s for s in seats}
    tags["cheap-ask"] = "cheap-ask"
    seen_round = False
    for comment in comments:
        body = comment.get("body") or ""
        if ROUND1 in body:
            seen_round = True
            continue
        if not seen_round or ROUND2 in body:
            if ROUND2 in body:
                break
            continue
        first = body.splitlines()[0] if body else ""
        name = None
        for tag in tags:
            if first.lower().startswith("[%s]" % tag.lower()):
                name = tag
                break
        if not name:
            continue
        text = body.strip()
        if len(text) > QUOTE_LIMIT:
            text = text[:QUOTE_LIMIT].rstrip() + "\n…"
        quoted = "\n".join("> " + line if line else ">" for line in text.splitlines())
        quotes.append("**%s**\n%s" % (name, quoted))
    return quotes


def issue_body(day):
    return (
        "Short daily discussion of what is slow. Each model answers on its own first.\n\n"
        "Keep answers short. Round 2 goes out when every woken seat has answered, or at noon MT.\n\n"
        "Time map, for comparing by hand tomorrow: `tools/stage-metrics` "
        "(`python3 tools/stage-metrics/stage_metrics.py report`).\n\n"
        "<!-- questing-delay-check date=%s -->" % day
    )


def wake_body(seat, day, rnd, question, quotes=()):
    lines = [
        "[wake %s] Daily delay check %s. Round %d. Seat %s." % (seat, day, rnd, seat),
        "",
        question,
        "",
        "Reply on this issue in a short comment that starts with [%s]. "
        "Answer before reading the others' replies. Do not claim a job, review, or merge."
        % SEAT_TAG[seat],
    ]
    if quotes:
        lines += ["", "Round 1 replies:"] + [""] + list(quotes)
    lines += ["", "<!-- questing-delay-wake seat=%s round=%d -->" % (seat, rnd)]
    return "\n".join(lines)


def checklist_body():
    return (
        "%s\n"
        "Next:\n"
        "- [ ] Turn the best ideas into normal ready job issues. Normal gates apply. "
        "Review rules stay as they are.\n"
        "- [ ] Tomorrow, compare by hand against the time map: "
        "`python3 tools/stage-metrics/stage_metrics.py report`."
        % CHECKLIST
    )


def ask_cheap(question, context=""):
    """One lowest-tier Cheap ask call. Returns text, or None when it cannot run."""
    if not os.environ.get("OPENROUTER_API_KEY", "").strip():
        return None
    sys.path.insert(0, os.path.join(HERE, "..", "cheap-ask"))
    import cheap_ask_mcp  # noqa: E402
    try:
        out = cheap_ask_mcp.run_ask(
            "Answer in a few short sentences. " + question,
            context, 0.02, "low", dry_run=False)
    except Exception as err:  # cheap-ask Refused or a network miss: skip, do not fail the day
        print("Cheap ask skipped: %s" % err)
        return None
    text = (out or {}).get("text") if isinstance(out, dict) else None
    return (text or "").strip() or None


def pages(path, token):
    found, page = [], 1
    while True:
        join = "&" if "?" in path else "?"
        batch = pr.api("GET", "%s%spage=%d" % (path, join, page), token) or []
        if not isinstance(batch, list):
            return found
        found.extend(batch)
        if len(batch) < 100:
            return found
        page += 1


def find_issue(repo, token, day):
    title = issue_title(day)
    for state in ("open", "closed"):
        for item in pages("/repos/%s/issues?state=%s&per_page=100" % (repo, state), token):
            if item.get("pull_request"):
                continue
            if item.get("title") == title:
                return item
    return None


def paused(repo, token):
    try:
        return bool(pr.pause_all_issues(repo, token))
    except pr.Refused:
        return True


def add_label(repo, token, number, label):
    pr.api("POST", "/repos/%s/issues/%d/labels" % (repo, number), token, {"labels": [label]})


def drop_label(repo, token, number, label):
    try:
        pr.api("DELETE", "/repos/%s/issues/%d/labels/%s" % (repo, number, quote(label, safe="")), token)
    except pr.Refused:
        pass


def wake_seat(repo, token, number, seat, body, labels):
    """Same start order as wake.py: duet starts on the label going on, the others on the comment."""
    label = wake.SEATS[seat]["label"]
    on = bool(label and label in labels)
    if seat == "duet":
        if on:
            drop_label(repo, token, number, label)
        pr.post_comment(repo, number, token, body)
        add_label(repo, token, number, label)
        labels.append(label)
    else:
        if label and not on:
            add_label(repo, token, number, label)
            labels.append(label)
        pr.post_comment(repo, number, token, body)


def post_cheap(repo, token, number, comments, rnd, question, context=""):
    if cheap_answered(comments, rnd):
        return
    text = ask_cheap(question, context)
    if text is None:
        if (rnd == 1 and os.environ.get("OPENROUTER_API_KEY", "").strip()
                and not mark_in(comments, "Cheap ask sat out")):
            pr.post_comment(repo, number, token,
                            "Cheap ask sat out: no OpenRouter answer this round.")
        return
    body = "[cheap-ask] %s\n\n%s" % (text, CHEAP % rnd)
    pr.post_comment(repo, number, token, body)
    comments.append({"body": body, "author_association": "MEMBER"})


def issue_labels(issue):
    names = []
    for label in issue.get("labels") or []:
        names.append(label if isinstance(label, str) else label.get("name"))
    return [n for n in names if n]


def run(now=None, repo=None, token=None):
    token = token if token is not None else token_or_stop()
    if not token:
        return 0
    repo = repo or os.environ.get("GITHUB_REPOSITORY", pr.DEFAULT_REPO)
    if paused(repo, token):
        print("Daily delay check paused: pause-all is on. Nothing was posted.")
        return 0
    local = mt_now(now)
    day = local.strftime("%Y-%m-%d")
    status = usage.read_status(token)
    print("Daily delay check is on. Usage readings stay in memory.")
    issue = find_issue(repo, token, day)
    if issue is None:
        if local.hour < 6:
            print("Daily delay check waits until 6 AM MT.")
            return 0
        created = pr.api("POST", "/repos/%s/issues" % repo, token,
                         {"title": issue_title(day), "body": issue_body(day)})
        issue = created if isinstance(created, dict) else None
        if not issue or not issue.get("number"):
            print("Daily delay check could not open today's issue.")
            return 0
        print("Opened issue #%s." % issue["number"])
    number = issue["number"]
    comments = pr.list_comments(repo, number, token)
    labels = issue_labels(issue)
    if mark_in(comments, SKIP) or mark_in(comments, CHECKLIST):
        return 0
    if usage.both_near_limit(status) and not mark_in(comments, ROUND1):
        pr.post_comment(repo, number, token,
                        "%s\nSkipped today: Claude and GPT are both near their limits." % SKIP)
        print("Skipped the day: Claude and GPT are both near their limits.")
        return 0
    seats = woken_seats(status)
    cheap = bool(os.environ.get("OPENROUTER_API_KEY", "").strip())
    if not mark_in(comments, ROUND1):
        if "grok" not in seats:
            pr.post_comment(repo, number, token, "Grok sat out: usage is at or over 95%, or unread.")
        intro = "%s\nRound 1. %s\nAsked: %s." % (ROUND1, Q1, ", ".join(seats) or "nobody")
        pr.post_comment(repo, number, token, intro)
        comments.append({"body": intro})
        for seat in seats:
            wake_seat(repo, token, number, seat, wake_body(seat, day, 1, Q1), labels)
        post_cheap(repo, token, number, comments, 1, Q1)
        comments = pr.list_comments(repo, number, token)
    noon = local.hour >= 12
    if mark_in(comments, ROUND1) and not mark_in(comments, ROUND2):
        if all_answered(comments, seats, cheap) or noon:
            quotes = round1_replies(comments, seats)
            body = "%s\nRound 2. %s" % (ROUND2, Q2)
            if quotes:
                body += "\n\n" + "\n\n".join(quotes)
            pr.post_comment(repo, number, token, body)
            comments.append({"body": body})
            for seat in seats:
                wake_seat(repo, token, number, seat, wake_body(seat, day, 2, Q2, quotes), labels)
            post_cheap(repo, token, number, comments, 2, Q2, "\n\n".join(quotes))
            if not mark_in(pr.list_comments(repo, number, token), CHECKLIST):
                pr.post_comment(repo, number, token, checklist_body())
            print("Posted round 2 on issue #%s." % number)
    return 0


def main(argv=None):
    argparse.ArgumentParser(description="Daily delay check. Off without DELAY_CHECK_BOT_TOKEN.").parse_args(argv)
    return run()


if __name__ == "__main__":
    sys.exit(main())
