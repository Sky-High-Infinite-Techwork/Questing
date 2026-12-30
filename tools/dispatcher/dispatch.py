#!/usr/bin/env python3
"""Hand out review and full-test jobs, and report stuck jobs. Plain Python, no AI, safe to run twice.

  python3 tools/dispatcher/dispatch.py

Without DISPATCHER_BOT_TOKEN this does nothing and says why. With the token it posts as the account
that made the token, through tools/post-result/wake.py. Usage numbers from private Questing-Ops
are read in memory and never printed. README.md here says how to switch it on and off, and what it costs.

A stuck job is only reported. This script never changes a label, an owner or a claim. Whoever picks
the job up follows "Taking over a stale job" in START-HERE.md.
"""
import argparse
import base64
import hashlib
import json
import os
import re
import sys
import urllib.parse
from datetime import datetime, timedelta, timezone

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
# A job with one of these labels is waiting on someone, so it is not reported as stuck.
HOLD_LABELS = ("who:human", "review", "blocked", "evaluation", "needs-skyy")
# Different company first. Same company only when no other company can take the job.
ORDER = ("duet", "dot", "grok")
CLAIM_WHY = "5-minute claim timeout"
FULL_TEST_WHY = "30-minute full-test backup"
SENDER = "dispatcher"
FULL_ROLES = ["critic", "shield", "probe"]
ROLE_RE = re.compile(r"for the (.+?) roles?, marked final", re.I)
ROUND_RE = re.compile(r"Round (\d+)\.")
STATUS_RE = re.compile(r"^\|\s*Grok\s*\|\s*([a-z]+)\s*\|", re.I | re.M)
BOARD_ROW = re.compile(r"^\|\s*(Claude|GPT|Grok)\s*\|\s*([a-z]+)\s*\|", re.I | re.M)
USAGE_RE = re.compile(r"Grok,\s*weekly[^|]*\|\s*([0-9]+(?:\.[0-9]+)?)\s*%", re.I)
STUCK_MARK = "<!-- questing-stuck -->"
# Posting a notice moves the job's own updated time. A move later than this is something else, so it is looked at.
NOTICE_SECONDS = 60
# Only these events are work. Anyone can cause the others, for example by naming the job, or by renaming one they opened.
WORK_EVENTS = ("assigned", "unassigned", "labeled", "unlabeled", "milestoned", "demilestoned", "merged",
               "ready_for_review", "convert_to_draft", "review_requested", "review_request_removed", "review_dismissed",
               "head_ref_force_pushed", "pushed", "base_ref_changed", "added_to_merge_queue", "removed_from_merge_queue")
# The token shares its hourly GitHub calls with everything else its account does, so the last ones are left alone.
CALLS_LEFT_FOR_OTHERS = 1000
# A refused ask costs up to about 50 reads. It waits this long, then twice as long each time, up to the longest wait.
FIRST_WAIT_MINUTES = 10
LONGEST_WAIT_MINUTES = 60
# In place of the review gate's answer, before it is read. Any check may then turn out to be the builder's own, so none
# counts. That way "nothing to ask" is certain, and only an ask that might be needed costs a read.
UNREAD = object()
# What Python raises when a GitHub answer doesn't have the shape the code expects. A lost connection is not one of these.
BAD_SHAPE = (AttributeError, IndexError, KeyError, TypeError, ValueError)
UNREADABLE = (pr.Refused,) + BAD_SHAPE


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


def builders(body, who=None):
    """Who built it, as the review gate says: (seats, providers, where, risky, models).

    who is the gate's answer. Without one, only the lines in the pull request's own text count.
    """
    if who is not None and who is not UNREAD:
        return who
    seats, providers, models = pr.builder_names(body or "")
    found = pr.RISKY_LINE.search(body or "")
    return seats, providers, "", bool(found and found.group(1).lower() == "yes"), models


def why_refused(err):
    """Why a call was refused, in fixed words. The error's own text can repeat a public comment, so no log prints it."""
    if isinstance(err, BAD_SHAPE):
        return "GitHub's answer had an unexpected shape, %s" % type(err).__name__
    status = getattr(err, "status", None)
    return "GitHub answered %d" % status if isinstance(status, int) else "the review tool refused, or a read failed"


def number_of(item):
    """The number of this job or pull request, or None when GitHub's answer has no usable one."""
    number = item.get("number") if isinstance(item, dict) else None
    return number if type(number) is int and number > 0 else None  # True is an int too, but it is no number


def name_of(item):
    """What a log calls this job or pull request. A number that can't be used is never repeated."""
    return "#%d" % number_of(item) if number_of(item) else "with an unreadable number"


def is_text(item, key):
    return isinstance(item.get(key), str)


def check_pull(pull):
    """Refuse a listed pull request with a piece missing or odd. A missing answer is no answer: a draft that is only not
    marked as one must not be asked for, and work that can't be read must not make a job look quiet."""
    if not number_of(pull):
        raise pr.Refused("a pull request was unreadable")
    head, base = pull.get("head"), pull.get("base")
    if not (isinstance(pull.get("draft"), bool) and is_text(pull, "state") and is_text(pull, "author_association")
            and "body" in pull and isinstance(pull["body"], (str, type(None)))
            and isinstance(head, dict) and is_text(head, "ref") and re.fullmatch(r"[0-9a-fA-F]{40}", str(head.get("sha")))
            and isinstance(base, dict) and is_text(base, "ref")):
        raise pr.Refused("PR %s was unreadable" % name_of(pull))


def check_job(job):
    """Refuse a job without a number, a state or a list of labels. A label that can't be read may be the one that holds it."""
    labels = job.get("labels") if number_of(job) else None
    if not (isinstance(labels, list) and all(isinstance(l, dict) and is_text(l, "name") for l in labels)
            and is_text(job, "state") and isinstance(job.get("pull_request", {}), dict)):
        raise pr.Refused("a job was unreadable")


def is_risky(body, who=None):
    return bool(builders(body, who)[3])


def gate_answer(repo, number, token):
    """The review gate's own answer. It also reads the claims, the parts, the changed files and the job's labels.

    None when it can't be read. The pull request's own text is no stand-in for it: a builder can be named only in the
    job's claim, and then a seat from the builder's own company would be asked. So the caller asks nobody.
    """
    try:
        return pr.builder_info(repo, number, token)
    except UNREADABLE as err:
        print("PR #%s was left out of this run, because the review gate's answer could not be read (%s). See why with: "
              "post_result.py gate --pr %s" % (number, why_refused(err), number))
        return None


def built_it_all(provider, body, who=None):
    """True when no other company built any of it. A company that built only a part may check the other parts."""
    return set(builders(body, who)[1]) == {provider}


def is_builder_seat(seat, body, who=None):
    return any(wake.is_seat(name, seat) or wake.is_seat(seat, name) for name in builders(body, who)[0])


def eligible(seat, body, status_text, who=None):
    """A seat may take this job. A seat never reviews a PR that it, or on a risky one its company, built alone."""
    if seat not in SEAT_PROVIDER or seat_capped(seat, status_text):
        return False
    if who is UNREAD:
        return True
    if len(builders(body, who)[1]) > 1:  # the wake tool gives it a name that built nothing, or refuses
        return True
    if is_builder_seat(seat, body, who):
        return False
    return not (is_risky(body, who) and built_it_all(SEAT_PROVIDER[seat], body, who))


def next_seat(body, status_text, skip=(), who=None):
    """Next eligible seat. A company that built none of it first. Any other only if no such company can."""
    ranked = []
    for seat in ORDER:
        if seat in skip or not eligible(seat, body, status_text, who):
            continue
        same = SEAT_PROVIDER[seat] in builders(body, who)[1]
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


def role_asks(comments, sha, role):
    """{seat: (when it was last asked for this role, True when that seat was only asked to stand in)}."""
    found = {}
    for seat in ORDER:
        for comment in wake.tool_asks(comments, seat, sha):
            at = pr.parse_time(comment.get("created_at"))
            if at and role in ask_roles(comment.get("body")) and (seat not in found or at > found[seat][0]):
                found[seat] = (at, stands_in(comment["body"]))
    return found


def stands_in(body):
    """True for the dispatcher's own ask to a seat that takes over from one that did not start."""
    return any(line.startswith((CLAIM_WHY, FULL_TEST_WHY)) for line in body.splitlines())


def role_takers(comments, sha, role, body, who=None):
    """Two things: {seat: provider} for each seat that has this role on this head, and True when a check failed it.

    A live lease or a result counts. A result the gate ignores does not, and neither does that seat's lease.
    """
    built, risky = builders(body, who), is_risky(body, who)
    results = pr.results_for(comments, role, sha)
    counted = [r for r in results if not pr.why_not_counted(role, r, built, risky)]
    failed = any(r["verdict"] == "fail" for r in counted)
    if who is UNREAD:
        return {}, failed
    spent = {r["seat"] for r in results} - {r["seat"] for r in counted}
    leases = [lease for lease in pr.live_leases(comments, role, sha) if lease["seat"] not in spent]
    return {i["seat"]: i["provider"] for i in leases + counted if i["seat"]}, failed


def open_role(comments, sha, role, body, now, who=None):
    """True when somebody still has to be asked for this role on this head.

    Each first ask is for one place. The place is open when the asked seat has not taken the role in time and nobody
    stands in for it. A stand-in is a seat this script asked, while its own 5 minutes run, or a seat that took the role
    without being asked. On a risky PR a seat from the builder's company can't stand in for one from another company, and
    never fills the first place, asked or not. It may have been asked before the PR turned out to be risky.
    """
    takers, failed = role_takers(comments, sha, role, body, who)
    if failed or (takers and not is_risky(body, who)):
        return False
    asks = role_asks(comments, sha, role)

    def took(seat):
        return any(wake.is_seat(name, seat) for name in takers)

    def late(seat):
        return not took(seat) and minutes_since(asks[seat][0], now) >= CLAIM_MINUTES

    unasked = [name for name, provider in takers.items()
               if not built_it_all(provider, body, who) and not any(wake.is_seat(name, seat) for seat in asks)]
    if not asks:
        return not unasked
    outside = any(not built_it_all(provider, body, who) for provider in takers.values()) or any(
        not built_it_all(SEAT_PROVIDER[seat], body, who) and not late(seat) for seat in asks)
    if is_risky(body, who) and not outside:
        return True
    waiting = [seat for seat in asks if not asks[seat][1] and late(seat)]
    helping = [seat for seat in asks if asks[seat][1] and not late(seat)]
    return len(waiting) > len(helping) + len(unasked)


def any_ask(comments, sha):
    return any(wake.tool_asks(comments, seat, sha) for seat in ORDER)


def left_open(comments, sha, role):
    """True when this role was never asked for, and leaving it out was not somebody's choice.

    A lease or a result shows that a seat had it. That seat can stop, or stop counting when the job turns out to be
    risky, and then the place is open. Without one, the first ask on this head decides. The dispatcher leaves a role out
    of its own first ask only when it had nobody to ask for it then. A person who asks for some roles leaves the others
    out on purpose, so those stay theirs to ask for, whatever the dispatcher asks for later.
    """
    if pr.leases_for(comments, role, sha) or pr.results_for(comments, role, sha):
        return True
    asks = [(pr.parse_time(c.get("created_at")), c.get("id") or 0, c["body"])
            for seat in ORDER for c in wake.tool_asks(comments, seat, sha)]
    first = min((ask for ask in asks if ask[0]), default=None)
    return bool(first and "Asked by seat %s." % SENDER in first[2] and not stands_in(first[2]))


def ask_details(body, seat, why, who=None):
    lines = [why]
    if SEAT_PROVIDER.get(seat) in builders(body, who)[1] and not is_builder_seat(seat, body, who):
        lines.append("Use a fresh session and the top model. This seat did not build the PR.")
    if is_risky(body, who):
        lines.append("This PR is risky. A checker from another company, or a person, is still needed.")
    return " ".join(lines)


def decide(pr_state, now, status_text):
    """Return the actions for one open PR. Each action is safe to compute twice."""
    actions = []
    body = pr_state.get("body") or ""
    sha = pr_state.get("sha") or ""
    comments = pr_state.get("comments") or []
    who = pr_state.get("who")
    if pr_state.get("draft") or pr_state.get("base") != "main" or pr_state.get("state") != "open":
        return actions
    if not pr_state.get("checks_green"):
        return actions
    if not trusted_pull(pr_state):
        return actions

    first = not any_ask(comments, sha)
    if first:
        rnd = next_round(comments)
    else:
        rnd = max(ask_round(c.get("body")) for seat in ORDER for c in wake.tool_asks(comments, seat, sha))
    if not rnd:
        return actions

    # Each role is looked at alone, so a seat that took one role never hides the others. The first ask carries every
    # open role. Later asks carry the roles that somebody was asked for, or that a seat had, and that are open now.
    for role in FULL_ROLES:
        asks = role_asks(comments, sha, role)
        if not (first or asks or left_open(comments, sha, role)) or not open_role(comments, sha, role, body, now, who):
            continue
        takers = role_takers(comments, sha, role, body, who)[0]
        skip = tuple(seat for seat in ORDER if seat in asks or any(wake.is_seat(name, seat) for name in takers))
        # Every asked seat may have done its check, and still not count for this place. Then nobody missed anything.
        missed = any(not any(wake.is_seat(name, seat) for name in takers) for seat in asks)
        seat, why = next_seat(body, status_text, skip=skip, who=who), CLAIM_WHY if missed else "final test"
        if (role == "probe" and "dot" in asks and minutes_since(asks["dot"][0], now) >= FULL_TEST_MINUTES
                and "grok" not in skip and eligible("grok", body, status_text, who)):
            seat, why = "grok", FULL_TEST_WHY
        if not seat:
            continue
        # A role that nobody missed goes out as its own ask, so it is never taken for a stand-in's.
        same = [a for a in actions if a["to"] == seat and (a["why"] == "final test") == (why == "final test")]
        if same:
            same[0]["roles"].append(role)
            same[0]["why"] = why
            same[0]["skip"] = tuple(sorted(set(same[0]["skip"] + skip)))
        else:
            actions.append({"kind": "ask", "to": seat, "roles": [role], "round": rnd, "why": why, "skip": skip})
    for action in actions:
        action["details"] = ask_details(body, action["to"], action["why"], who)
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


def newest(times):
    """The latest of these times. Missing times are left out."""
    known = [at for at in times if at]
    return max(known) if known else None


def is_notice(comment):
    """The dispatcher's own stuck notice. A quote of the mark does not count."""
    return pr.trusted(comment) and (comment.get("body") or "").startswith(STUCK_MARK)


def linked_pulls(number, comments, pulls):
    """Trusted pull requests for this job, into any branch.

    A pull request counts when its text names the job, or when a "Branch or PR:" line on the job
    names the pull request or its branch.
    """
    names_job = re.compile(r"(?:#|issues/)%d\b" % number)
    lines = [line for comment in comments if pr.trusted(comment) and not is_notice(comment)
             for line in pr.NOTE_PR_LINE.findall(comment.get("body") or "")]
    noted = {int(digits) for line in lines for name in pr.NOTE_PR_NAME.findall(line)
             for digits in re.findall(r"\d+", name)}
    words = {word for line in lines for word in re.split(r"[\s`*,;()<>]+", line)}
    found = []
    for pull in pulls:
        if (pull.get("author_association") or "").upper() not in pr.TRUSTED_ASSOCIATIONS:
            continue
        branch = (pull.get("head") or {}).get("ref")
        text = "%s\n%s" % (pull.get("title") or "", pull.get("body") or "")
        if pull.get("number") in noted or (branch and branch in words) or names_job.search(text):
            found.append(pull)
    return found


def last_notice(comments):
    """When the dispatcher last reported this job, or None."""
    return newest(pr.parse_time(c.get("created_at")) for c in comments if is_notice(c))


def work_times(items):
    """When the team did each of these things. Takes comments, reviews and events, and leaves out the rest.

    Every time here is set by GitHub once and stays the same on each read. Two others are never proof of work: the
    updated time of a job or a pull request, because anyone's comment moves it, and the date in a commit, because it
    comes from the clock of the machine that made it.
    """
    found = []
    for item in items:
        event = item.get("event", "commented")  # a plain comment list names no event
        if event == "commented" and pr.trusted(item) and not is_notice(item):
            found += [item.get("created_at"), item.get("updated_at")]
        elif event == "reviewed" and pr.trusted(item):
            found.append(item.get("submitted_at"))
        elif event == "line-commented":
            found += [c.get("created_at") for c in item.get("comments") or [] if pr.trusted(c)]
        elif event in WORK_EVENTS:
            found.append(item.get("created_at"))
    times = [pr.parse_time(at) for at in found]
    if None in times:
        raise pr.Refused("a time was unreadable")  # left out, the work would not show and the job would look stuck
    return times


def last_move(issue, comments, events, pulls, history):
    """When somebody on the team last did something on this job or its pull requests.

    history(pull) reads what happened on one pull request. Its updated time only says whether that read is worth it:
    nothing on a pull request is newer than its updated time. So one that has not changed since the last known work, or
    since the last notice, is not read.
    """
    last = newest([pr.parse_time(issue.get("created_at"))] + work_times(comments) + work_times(events))
    linked = [(pr.parse_time(pull.get("updated_at")), pull) for pull in linked_pulls(issue.get("number"), comments, pulls)]
    for changed, pull in sorted((pair for pair in linked if pair[0]), key=lambda pair: pair[0], reverse=True):
        if changed < newest([last, last_notice(comments)]):
            break
        # Only the author and the team can close a pull request, and a merge closes it too.
        last = newest([last] + [pr.parse_time(pull.get(key)) for key in ("created_at", "closed_at")]
                      + work_times(history(pull)))
    return last


def nothing_to_report(issue, comments, pulls, history, now):
    """True when the comments and pull requests alone show that no notice is due, so the full read can be skipped."""
    last, reported = last_move(issue, comments, [], pulls, history), last_notice(comments)
    if last and minutes_since(last, now) < STUCK_MINUTES:
        return True
    if not reported or (last and last >= reported):
        return False
    # Every event moves the job's updated time. If that has not moved since the notice, there was no event either.
    changed = pr.parse_time(issue.get("updated_at"))
    return bool(changed and (changed - reported).total_seconds() <= NOTICE_SECONDS)


def stuck_notice(issue, comments, events, pulls, history, now):
    """The notice to post for a claimed job nobody has moved for 2 hours, or None.

    Each quiet spell is reported once. New work after a notice starts a new spell.
    """
    labels = issue_labels(issue)
    if "pull_request" in issue or issue.get("state") != "open" or "claimed" not in labels or held(labels):
        return None
    last, reported = last_move(issue, comments, events, pulls, history), last_notice(comments)
    if not last or minutes_since(last, now) < STUCK_MINUTES or (reported and reported > last):
        return None
    return ("%s\nThis job looks stuck. Nothing has moved on it, or on its pull requests, since %s UTC. "
            "The claim is unchanged. If you hold it, post a check-in. If you are free, follow "
            "\"Taking over a stale job\" in START-HERE.md. This notice is not a check-in."
            % (STUCK_MARK, last.strftime("%Y-%m-%d %H:%M")))


def token_or_stop():
    token = os.environ.get("DISPATCHER_BOT_TOKEN", "").strip()
    if token:
        return token
    print("Dispatcher is off: DISPATCHER_BOT_TOKEN is not set. Nothing was posted. "
          "Skyy adds that secret when the dispatcher should hand out jobs.")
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
    """Read every page of a GitHub list. A missing list is a failed read, not an empty one."""
    found, page = [], 1
    while True:
        join = "&" if "?" in path else "?"
        batch = pr.api("GET", "%s%spage=%d" % (path, join, page), token)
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
    except UNREADABLE:
        return True


def issue_labels(issue):
    labels = []
    for label in issue.get("labels") or []:
        name = label if isinstance(label, str) else (label.get("name") if isinstance(label, dict) else None)
        if name:
            labels.append(name)
    return labels


def job_pulls(repo, token):
    """Every open pull request, into any branch, and the latest closed ones. A merge is work on the job too."""
    closed = pr.api("GET", "/repos/%s/pulls?state=closed&sort=updated&direction=desc&per_page=100" % repo, token)
    if not isinstance(closed, list):
        raise pr.Refused("GitHub list was unreadable")
    pulls = pages("/repos/%s/pulls?state=open&per_page=100" % repo, token) + closed
    for pull in pulls:
        check_pull(pull)
        if not pr.parse_time(pull.get("updated_at")):
            raise pr.Refused("PR %s was unreadable" % name_of(pull))
    return pulls


def events_of(repo, number, kind, token):
    """The events or the timeline of a job or pull request. One that can't be read could be the work that was done."""
    events = pages("/repos/%s/issues/%d/%s?per_page=100" % (repo, number, kind), token)
    if not all(isinstance(event, dict) and is_text(event, "event") for event in events):
        raise pr.Refused("the %s was unreadable" % kind)
    return events


def last_push(pull, token):
    """The last push to an open pull request, at the time GitHub received it. A list of one, or empty.

    A closed one is left out: its closing is later than its pushes, and its branch may be in use for something else.
    """
    head = pull.get("head") or {}
    repo = (head.get("repo") or {}).get("full_name")
    if pull.get("state") != "open" or not repo:
        return []
    ref = urllib.parse.quote("refs/heads/%s" % head.get("ref"), safe="")
    pushes = pr.api("GET", "/repos/%s/activity?ref=%s&per_page=1" % (repo, ref), token)
    if not isinstance(pushes, list) or not pushes or not pr.parse_time(pushes[0].get("timestamp")):
        raise pr.Refused("the pushes to PR %s were unreadable" % name_of(pull))
    return [{"event": "pushed", "created_at": pushes[0]["timestamp"]}]


def pull_histories(repo, token):
    """A reader for what happened on a pull request. It reads each one again only after its updated time moved."""
    known = {}

    def read(pull):
        key = (pull.get("number"), pull.get("updated_at"))
        if key not in known:
            known[key] = events_of(repo, key[0], "timeline", token)
            if not known[key]:  # every pull request has a commit, so an empty answer is a failed read
                raise pr.Refused("the history of PR #%d was unreadable" % key[0])
            known[key] = known[key] + last_push(pull, token)
        return known[key]

    return read


def report_stuck(repo, token):
    """Post one notice on each stuck job. Changes nothing else. Returns how many were posted."""
    try:
        jobs = pages("/repos/%s/issues?state=open&labels=claimed&per_page=100" % repo, token)
    except pr.Refused as err:
        print("Dispatcher could not read claimed jobs: %s" % why_refused(err))
        return 0
    posted, seen, history = 0, None, pull_histories(repo, token)
    for job in jobs:
        number = number_of(job)
        try:
            check_job(job)
            if "pull_request" in job or held(issue_labels(job)):
                continue
            comments = pr.list_comments(repo, number, token)
            if seen is None:
                seen = job_pulls(repo, token)
            if nothing_to_report(job, comments, seen, history, datetime.now(timezone.utc)):
                continue
            # The lists may be old by now, so everything is read again right before the notice.
            comments = pr.list_comments(repo, number, token)
            events = events_of(repo, number, "events", token)
            pulls = job_pulls(repo, token)
            issue = pr.api("GET", "/repos/%s/issues/%d" % (repo, number), token)
            check_job(issue)
            if issue["number"] != number:
                raise pr.Refused("the answer was not this job")
            note = stuck_notice(issue, comments, events, pulls, history, datetime.now(timezone.utc))
            if not note:
                continue
            if paused(repo, token):
                print("Dispatcher paused: pause-all is on. No more notices were posted.")
                return posted
            pr.post_comment(repo, number, token, note)
            posted += 1
        except UNREADABLE as err:
            print("Left issue %s unreported: %s" % (name_of(job), why_refused(err)))
    return posted


def calls_are_low(token):
    """True when the token's account has few GitHub calls left this hour. Asking this costs no call."""
    try:
        left = pr.api("GET", "/rate_limit", token)["resources"]["core"]["remaining"]
        return left < CALLS_LEFT_FOR_OTHERS
    except (pr.Refused, KeyError, TypeError):
        return False  # the pause check is next, and it stops the run when GitHub can't be read


class Waits:
    """Refused asks, and the gate's answers when no ask went out, that wait before the next try.

    They are kept in the file DISPATCHER_STATE, which the workflow caches.
    Without that file every run tries again, which only costs reads. A wait ends early when the pull request's commit,
    text or checks change, because that may be the fix. It never lasts longer than LONGEST_WAIT_MINUTES.
    """

    def __init__(self, now):
        self.path, self.now, self.items = os.environ.get("DISPATCHER_STATE", ""), now, {}
        self.told = False  # the workflow needs to hear once that the file changed
        try:
            with open(self.path, encoding="utf-8") as source:
                stored = json.load(source)
            for key, item in stored.items():
                at, tries = pr.parse_time(item["at"]), int(item["tries"])
                if at and at <= now and now - at < timedelta(days=1) and tries > 0:
                    good = {"at": item["at"], "tries": tries, "mark": str(item["mark"])}
                    if "who" in item:
                        unpacked(item["who"])  # raises when it is broken
                        good["who"] = item["who"]
                    self.items[key] = good
        except (OSError, ValueError, KeyError, TypeError, AttributeError, OverflowError, RecursionError):
            pass

    def active(self, key, mark):
        item = self.items.get(key)
        if not item or item["mark"] != mark:
            return False
        wait = min(LONGEST_WAIT_MINUTES, FIRST_WAIT_MINUTES * 2 ** min(item["tries"] - 1, 10))
        return minutes_since(pr.parse_time(item["at"]), self.now) < wait

    def answer(self, key, mark):
        """The gate's answer that was kept here, or None once it has to be read again."""
        return unpacked(self.items[key]["who"]) if self.active(key, mark) and "who" in self.items[key] else None

    def refused(self, key, mark, who=None):
        old = self.items.get(key)
        tries = old["tries"] + 1 if old and old["mark"] == mark else 1
        self.items[key] = {"at": self.now.strftime("%Y-%m-%dT%H:%M:%SZ"), "tries": tries, "mark": mark}
        if who is not None:
            self.items[key]["who"] = packed(who)
        self.save()

    def sent(self, key):
        if self.items.pop(key, None):
            self.save()

    def save(self):
        if not self.path:
            return
        with open(self.path, "w", encoding="utf-8") as target:
            json.dump(self.items, target)
        if os.environ.get("GITHUB_OUTPUT") and not self.told:
            self.told = True
            with open(os.environ["GITHUB_OUTPUT"], "a", encoding="utf-8") as target:
                target.write("changed=true\n")


def packed(who):
    """The gate's answer as plain lists, for the file that Waits keeps."""
    seats, providers, where, risky, models = who
    proven = getattr(who, "proven", None)
    return [sorted(seats), sorted(providers), where, bool(risky), sorted(models), None if proven is None else sorted(proven)]


def unpacked(kept):
    """The kept answer as the gate gave it. Raises when any piece is not exactly what packed() writes."""
    if not isinstance(kept, list) or len(kept) != 6:
        raise ValueError("not a kept answer")
    seats, providers, where, risky, models, proven = kept
    lists = [seats, providers, models] + ([] if proven is None else [proven])
    if not (isinstance(where, str) and isinstance(risky, bool) and all(
            isinstance(names, list) and all(isinstance(name, str) for name in names) for names in lists)):
        raise ValueError("not a kept answer")
    who = (set(seats), set(providers), where, risky, set(models))
    if proven is None:
        return who
    who = pr.Builders(who)
    who.proven = frozenset(proven)
    return who


def ask_key(number, action):
    return "%s %s" % (number, "+".join(action["roles"]))


def ask_mark(state, checks):
    """Changes when the commit, the text or a check of this pull request changes."""
    runs = sorted("%s %s" % (r.get("name"), r.get("conclusion")) for r in (checks or {}).get("check_runs") or []
                  if isinstance(r, dict) and r.get("name") != pr.GATE_JOB)
    return hashlib.sha256("\n".join([state["sha"], state["body"]] + runs).encode("utf-8")).hexdigest()


def ask_is_there(repo, number, sha, seat, before, token):
    """True when a new ask to this seat is on the pull request, False when it isn't, None when that can't be read.

    An ask can be refused halfway, with its comment posted and its label not. It counts as sent, so no second seat is
    asked for the same place. If the seat does not start, the 5-minute rule moves the job on.
    """
    try:
        comments = pr.list_comments(repo, number, token)
        return any(c.get("id") not in before for c in wake.tool_asks(comments, seat, sha))
    except UNREADABLE:
        return None


def send_ask(repo, number, state, action, status, token):
    """Ask the first seat that can be asked. Returns two answers: an ask went out or may have, and more may be asked.

    Only a refusal about one seat moves on to the next seat. When something could not be read, nobody else is asked for
    this pull request on this run: what is unread may say who built it. The next run reads it all again.
    """
    before = {c.get("id") for c in state["comments"]}
    tried = set(action["skip"])
    seat = action["to"]
    while seat and seat not in tried:
        tried.add(seat)
        args = argparse.Namespace(pr=number, sha=state["sha"], to=seat, sender=SENDER, round=action["round"],
                                  roles=action["roles"], details=ask_details(state["body"], seat, action["why"], state["who"]),
                                  repo=repo, dry_run=False, wait=False)
        try:
            wake.do_send(args, token)
            return True, True
        except UNREADABLE as err:
            this_seat_only = isinstance(err, wake.SeatRefused)
            print("PR #%s, seat %s was not asked: %s. See why with: wake.py send --dry-run"
                  % (number, seat, why_refused(err)))
        there = ask_is_there(repo, number, state["sha"], seat, before, token)
        if there is not False:
            print("The ask to %s on PR #%s may be out, so no other seat is asked now." % (seat, number))
            return True, this_seat_only and there is True
        if not this_seat_only:
            print("PR #%s: nobody else is asked on this run." % number)
            return False, False
        seat = next_seat(state["body"], status, skip=tuple(tried), who=state["who"])
    return False, True


def ask_for_reviews(repo, pull, now, status, waits, token):
    """Send the asks that one pull request into main needs now. Returns how many went out. Raises when a read fails."""
    check_pull(pull)
    if pull["draft"] or not trusted_pull(pull):
        return 0
    number = pull["number"]
    sha = ((pull.get("head") or {}).get("sha") or "").lower()
    state = {"body": pull.get("body") or "", "sha": sha, "comments": pr.list_comments(repo, number, token),
             "draft": pull.get("draft"), "base": ((pull.get("base") or {}).get("ref")),
             "state": pull.get("state"), "checks_green": True,
             "author_association": pull.get("author_association"),
             "head": pull.get("head")}
    # Only the gate knows who built it and whether it is risky. That takes many reads, so it is looked up last,
    # and an answer that left nothing to ask is used again for a while.
    look = "%s gate" % number
    told = hashlib.sha256((sha + state["body"]).encode("utf-8")).hexdigest()
    kept = waits.answer(look, told)
    state["who"] = UNREAD if kept is None else kept
    if not decide(state, now, status):
        return 0  # nothing to ask even with green checks, so they are not read
    if kept is None and waits.active(look, told):
        print("PR #%s: the review gate's answer could not be read, and the next try waits." % number)
        return 0
    checks = pr.api("GET", "/repos/%s/commits/%s/check-runs?per_page=100" % (repo, sha), token) or {}
    if not checks_green(checks):
        return 0  # nothing to ask for yet, so its history isn't read
    # Again, now with the reviews that still count on this head.
    state["comments"], unsure = pr.read_comments(repo, number, sha, token)
    if unsure:
        print("Left PR #%s for later: %s" % (number, "; ".join(why for why, _ in unsure)))
        return 0
    mark = ask_mark(state, checks)

    def to_do():
        """What to ask for, without the asks that still wait after a refusal."""
        return [action for action in decide(state, now, status) if not waits.active(ask_key(number, action), mark)]

    if not to_do():
        print("PR #%s: nothing to ask right now, or the last ask was refused and the next try waits." % number)
        return 0
    state["who"] = gate_answer(repo, number, token)
    if state["who"] is None:
        waits.refused(look, told)
        return 0
    asked = 0
    for action in to_do():
        out, more = send_ask(repo, number, state, action, status, token)
        if out:
            asked += 1
            waits.sent(ask_key(number, action))
        else:
            waits.refused(ask_key(number, action), mark)
        if not more:
            break
    if asked:
        waits.sent(look)
    else:
        waits.refused(look, told, state["who"])
    return asked


def main(argv=None):
    argparse.ArgumentParser(description="Hand out Questing jobs. Does nothing without DISPATCHER_BOT_TOKEN.").parse_args(argv)
    token = token_or_stop()
    if not token:
        return 0
    try:
        return run(token)
    except wake.LOST as err:
        print("Dispatcher stopped early: it lost the connection to GitHub (%s). A post it was sending may have gone "
              "through. The next run reads everything again and carries on." % type(err).__name__)
        return 0


def run(token):
    repo = os.environ.get("GITHUB_REPOSITORY", pr.DEFAULT_REPO)
    if calls_are_low(token):
        print("Dispatcher skipped this run: its account has few GitHub calls left this hour, and other tools need them.")
        return 0
    if paused(repo, token):
        print("Dispatcher paused: pause-all is on. Nothing was posted.")
        return 0
    status = read_status(token)
    now = datetime.now(timezone.utc)
    print("Dispatcher is on. Usage readings stay in memory.")
    try:
        pulls = pages("/repos/%s/pulls?state=open&base=main&per_page=100" % repo, token)
    except pr.Refused as err:
        print("Dispatcher could not read open pull requests: %s" % why_refused(err))
        return 0
    posted, waits = 0, Waits(now)
    for pull in pulls:
        try:
            posted += ask_for_reviews(repo, pull, now, status, waits, token)
        except UNREADABLE as err:
            print("PR %s was left out of this run: %s" % (name_of(pull), why_refused(err)))
    # A quiet job only needs a look now and then, so the runs that comments and checks start leave it out.
    timed = os.environ.get("GITHUB_EVENT_NAME", "schedule") == "schedule"
    reported = report_stuck(repo, token) if timed else 0
    print("Dispatcher finished. Asks posted: %d. Stuck jobs reported: %d." % (posted, reported))
    return 0


if __name__ == "__main__":
    sys.exit(main())
