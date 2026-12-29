#!/usr/bin/env python3
"""Open the daily delay check, ask the seats, and post round 2. No AI in this tool.

  python3 tools/daily-delay/delay_check.py

Without DELAY_CHECK_BOT_TOKEN this does nothing and says why. Cheap ask may join
at the lowest tier when OPENROUTER_API_KEY is set. Usage readings stay in memory.

Seat start path: a new issue is a documented wake event. The pull-request
listeners (`wake:dot`, `[wake seat]`) do not start from an issue, and the
Questing-Ops heartbeat steps do not yet tell a seat to answer this daily issue.
Seats answer only after that Ops change lands, or after Skyy points a listener
at this issue. This tool does not add wake:dot or wake:duet.
"""
import argparse
import os
import re
import sys
from datetime import datetime, timezone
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
CHEAP_OUT = "<!-- questing-delay-check cheap-out round=%d -->"
ASKED = "<!-- questing-delay-check asked=%s -->"
ASK = "<!-- questing-delay-ask seat=%s round=%d -->"
QUOTE_LIMIT = 800
ANSWER_MINUTES = 60  # one full hourly cycle before a clock-based round 2
LATE_SKIP = ("Skipped today: round 1 would start with less than %d minutes before noon MT, "
             "so the seats would have no time to answer." % ANSWER_MINUTES)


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


def tool_comment(comment, mark):
    return (comment.get("body") or "").startswith(mark)


def mark_in(comments, mark):
    return any(tool_comment(c, mark) for c in comments)


def trusted_issue(issue):
    assoc = (issue.get("author_association") or "").upper()
    return assoc in pr.TRUSTED_ASSOCIATIONS


def seat_stopped(seat, status_text, now=None):
    """True when that seat is at its stop. Grok also sits out on a missing reading."""
    if seat == "grok":
        return usage.grok_capped(status_text, now)
    if seat == "duet":
        return usage.near_limit(status_text, "Claude", now)
    if seat == "dot":
        return usage.near_limit(status_text, "GPT", now)
    raise ValueError("unknown seat")


def woken_seats(status_text, now=None):
    seats = []
    for seat in wake.SEATS:
        if seat == "grok" and usage.grok_capped(status_text, now):
            continue
        seats.append(seat)
    return seats


def asked_seats(comments):
    """Seats named on the round-1 asked line. Round 2 asks only those seats."""
    for comment in comments:
        body = comment.get("body") or ""
        if not body.startswith(ROUND1):
            continue
        found = re.search(r"Asked: ([^.]+)\.", body)
        if not found or found.group(1).strip() == "nobody":
            return []
        return [s.strip() for s in found.group(1).split(",") if s.strip() in SEAT_TAG]
    return []


def ask_mark(seat, rnd):
    return ASK % (seat, rnd)


def seat_asked(comments, seat, rnd):
    mark = ask_mark(seat, rnd)
    return any((c.get("body") or "").startswith("Ask for %s." % SEAT_TAG[seat])
               and mark in (c.get("body") or "") for c in comments)


def ask_seen(comments, seat, rnd):
    return seat_asked(comments, seat, rnd)


def seat_answered(comments, seat, rnd):
    """A short reply from that seat after its ask for this round. Ask lines do not count."""
    seen_ask = False
    tag = re.compile(r"^\[%s\]" % re.escape(SEAT_TAG[seat]), re.I)
    for comment in comments:
        body = comment.get("body") or ""
        if body.startswith("Ask for %s." % SEAT_TAG[seat]) and ask_mark(seat, rnd) in body:
            seen_ask = True
            continue
        if seen_ask and tag.match(body) and "questing-delay-ask" not in body:
            return True
    return False


def cheap_done(comments, rnd):
    cheap, sat = CHEAP % rnd, CHEAP_OUT % rnd
    return any(cheap in (c.get("body") or "") or (c.get("body") or "").startswith(sat) for c in comments)


def all_answered(comments, seats):
    if not seats or not all(ask_seen(comments, seat, 1) for seat in seats):
        return False
    if not all(seat_answered(comments, seat, 1) for seat in seats):
        return False
    if os.environ.get("OPENROUTER_API_KEY", "").strip():
        return cheap_done(comments, 1)
    return True


def clean_quote(text):
    text = text.replace("<!--", "&lt;!--").replace("@", "(at)")
    if len(text) > QUOTE_LIMIT:
        text = text[:QUOTE_LIMIT].rstrip() + "\n…"
    return text


def round1_replies(comments, seats):
    """Quote each round-1 reply. The workflow does the quoting, never a paid seat."""
    quotes = []
    tags = {SEAT_TAG[s]: s for s in seats}
    tags["cheap-ask"] = "cheap-ask"
    seen_ask = False
    for comment in comments:
        body = comment.get("body") or ""
        if body.startswith(ROUND2):
            break
        if body.startswith("Ask for ") and "round=1" in body:
            seen_ask = True
            continue
        if not seen_ask or body.startswith("Ask for ") or body.startswith(ROUND1):
            continue
        first = body.splitlines()[0] if body else ""
        name = None
        for tag in tags:
            if first.lower().startswith("[%s]" % tag.lower()):
                name = tag
                break
        if not name:
            continue
        quoted = "\n".join("> " + line if line else ">" for line in clean_quote(body.strip()).splitlines())
        quotes.append("**%s**\n%s" % (name, quoted))
    return quotes


def issue_body(day):
    return (
        "Short daily discussion of what is slow. Each model answers on its own first.\n\n"
        "Keep answers short. A new issue is the wake event. Seats answer only after "
        "the Questing-Ops heartbeat steps tell them to, or after Skyy points a listener "
        "at this issue.\n\n"
        "Round 2 goes out when every asked seat has answered, or after noon MT once "
        "round 1 has been up for at least %d minutes.\n\n"
        "Time map, for comparing by hand tomorrow: `tools/stage-metrics` "
        "(`python3 tools/stage-metrics/stage_metrics.py report`).\n\n"
        "<!-- questing-delay-check date=%s -->" % (ANSWER_MINUTES, day)
    )


def ask_body(seat, day, rnd, question, quotes=()):
    lines = [
        "Ask for %s. Daily delay check %s. Round %d." % (SEAT_TAG[seat], day, rnd),
        "",
        question,
        "",
        "Reply on this issue in a short comment that starts with [%s]. "
        "%s Do not claim a job, review, or merge."
        % (SEAT_TAG[seat],
           "The round 1 replies are on the round 2 comment above." if quotes
           else "Answer before reading the others' replies."),
    ]
    lines += ["", ask_mark(seat, rnd)]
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
    facts = ("Questing is a phone app for local paid work. The job board is GitHub issues. "
             "Build speed is measured by tools/stage-metrics. Answer from the question and "
             "any quoted replies only.")
    try:
        out = cheap_ask_mcp.run_ask(
            "Answer in a few short sentences. " + question,
            (facts + "\n\n" + context).strip(), 0.02, "low", dry_run=False)
    except Exception:  # cheap-ask Refused or a network miss: skip, do not fail the day
        print("Cheap ask skipped.")
        return None
    text = (out or {}).get("text") if isinstance(out, dict) else None
    text = clean_quote((text or "").strip())
    return text or None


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
            if item.get("title") == title and trusted_issue(item):
                return item
    return None


def minutes_until_noon(local):
    noon = local.replace(hour=12, minute=0, second=0, microsecond=0)
    return (noon - local).total_seconds() / 60.0


def round1_age_minutes(comments, local):
    times = []
    for comment in comments:
        body = comment.get("body") or ""
        if body.startswith(ROUND1) or (body.startswith("Ask for ") and "round=1" in body):
            at = pr.parse_time(comment.get("created_at"))
            if at:
                times.append(at)
    if not times:
        return 0
    start = max(times)
    return (local.astimezone(timezone.utc) - start).total_seconds() / 60.0


def pause_state(repo, token):
    """'on', 'off', or 'unknown' when the pause check itself failed."""
    try:
        return "on" if pr.pause_all_issues(repo, token) else "off"
    except pr.Refused:
        return "unknown"


def post_cheap(repo, token, number, comments, rnd, question, context=""):
    if cheap_done(comments, rnd):
        return
    if not os.environ.get("OPENROUTER_API_KEY", "").strip():
        return
    text = ask_cheap(question, context)
    if text is None:
        body = "%s\nCheap ask sat out: no OpenRouter answer this round." % (CHEAP_OUT % rnd)
        pr.post_comment(repo, number, token, body)
        comments.append({"body": body, "author_association": "MEMBER"})
        return
    body = "[cheap-ask] %s\n\n%s" % (text, CHEAP % rnd)
    pr.post_comment(repo, number, token, body)
    comments.append({"body": body, "author_association": "MEMBER"})


def send_asks(repo, token, number, comments, seats, day, rnd, question, quotes=()):
    for seat in seats:
        if seat_asked(comments, seat, rnd):
            continue
        body = ask_body(seat, day, rnd, question, quotes)
        pr.post_comment(repo, number, token, body)
        comments.append({"body": body, "author_association": "MEMBER"})


def finish_round1(repo, token, number, comments, seats, day):
    if "grok" not in seats and not any((c.get("body") or "").startswith("One asked seat sat out.")
                                       for c in comments):
        note = "One asked seat sat out."
        pr.post_comment(repo, number, token, note)
        comments.append({"body": note, "author_association": "MEMBER"})
    send_asks(repo, token, number, comments, seats, day, 1, Q1)
    post_cheap(repo, token, number, comments, 1, Q1)
    if not mark_in(comments, ROUND1):
        intro = "%s\nRound 1. %s\nAsked: %s." % (ROUND1, Q1, ", ".join(seats) or "nobody")
        pr.post_comment(repo, number, token, intro)
        comments.append({"body": intro, "author_association": "MEMBER"})
        return True
    return False


def finish_round2(repo, token, number, comments, seats, day, quote_seats=None):
    quotes = round1_replies(comments, quote_seats or seats)
    if not mark_in(comments, ROUND2):
        body = "%s\nRound 2. %s" % (ROUND2, Q2)
        if quotes:
            body += "\n\n" + "\n\n".join(quotes)
        pr.post_comment(repo, number, token, body)
        comments.append({"body": body, "author_association": "MEMBER"})
    send_asks(repo, token, number, comments, seats, day, 2, Q2, quotes)
    post_cheap(repo, token, number, comments, 2, Q2, "\n\n".join(quotes))
    if not mark_in(comments, CHECKLIST):
        pr.post_comment(repo, number, token, checklist_body())
        comments.append({"body": checklist_body(), "author_association": "MEMBER"})


def run(now=None, repo=None, token=None):
    token = token if token is not None else token_or_stop()
    if not token:
        return 0
    repo = repo or os.environ.get("GITHUB_REPOSITORY", pr.DEFAULT_REPO)
    pause = pause_state(repo, token)
    if pause == "on":
        print("Daily delay check paused: pause-all is on. Nothing was posted.")
        return 0
    if pause == "unknown":
        print("Daily delay check could not check pause-all. Nothing was posted.")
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
        issue.setdefault("author_association", "MEMBER")
        print("Opened issue #%s." % issue["number"])
    number = issue["number"]
    comments = pr.list_comments(repo, number, token)
    if mark_in(comments, SKIP):
        return 0
    round1_started = mark_in(comments, ROUND1) or any(seat_asked(comments, seat, 1) for seat in wake.SEATS)
    if not round1_started and minutes_until_noon(local) < ANSWER_MINUTES:
        pr.post_comment(repo, number, token, "%s\n%s" % (SKIP, LATE_SKIP))
        print(LATE_SKIP)
        return 0
    if usage.both_near_limit(status, local) and not mark_in(comments, ROUND1) and not any(
            seat_asked(comments, seat, 1) for seat in wake.SEATS):
        pr.post_comment(repo, number, token, "%s\nSkipped today." % SKIP)
        print("Skipped today.")
        return 0
    seats = asked_seats(comments) or woken_seats(status, local)
    posted_round1 = False
    if not mark_in(comments, ROUND1) or any(not seat_asked(comments, seat, 1) for seat in seats) or (
            os.environ.get("OPENROUTER_API_KEY", "").strip() and not cheap_done(comments, 1)):
        posted_round1 = finish_round1(repo, token, number, comments, seats, day) or posted_round1
        comments = pr.list_comments(repo, number, token)
        seats = asked_seats(comments) or seats
    if posted_round1:
        return 0
    clock_ready = local.hour >= 12 and round1_age_minutes(comments, local) >= ANSWER_MINUTES
    quote_seats = [seat for seat in wake.SEATS if seat_asked(comments, seat, 1)] or list(seats)
    live = [seat for seat in seats if not seat_stopped(seat, status, local)]
    if (mark_in(comments, ROUND1) or any(seat_asked(comments, seat, 1) for seat in seats)) and (
            not mark_in(comments, ROUND2)
            or any(not seat_asked(comments, seat, 2) for seat in live)
            or not mark_in(comments, CHECKLIST)):
        if all_answered(comments, seats) or clock_ready or mark_in(comments, ROUND2):
            finish_round2(repo, token, number, comments, live, day, quote_seats)
            print("Posted round 2 on issue #%s." % number)
    return 0


def main(argv=None):
    argparse.ArgumentParser(description="Daily delay check. Off without DELAY_CHECK_BOT_TOKEN.").parse_args(argv)
    try:
        return run()
    except pr.Refused as err:
        print("Daily delay check stopped: %s" % err)
        return 1


if __name__ == "__main__":
    sys.exit(main())
