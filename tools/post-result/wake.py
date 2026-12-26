#!/usr/bin/env python3
"""Ask another seat to review a pull request into main, in the shape that seat's listener starts on.

  python3 tools/post-result/wake.py send --pr 28 --sha <40-char head> --to dot --from duet --round 1
  python3 tools/post-result/wake.py status --pr 28 --to dot

`send` refuses when the ask would not start a review: a missing field, an old head, checks that are not green, a
draft, or an ask that is still waiting. `status` says whether the seat really took the job. Needs only Python 3 and
a GitHub login, like post_result.py.
"""
import argparse
import http.client
import os
import re
import sys
from datetime import datetime, timezone
from urllib.parse import quote

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import post_result as pr  # noqa: E402

# How each seat starts. dot: a new comment on a PR that has the label. duet: the label going on. grok: the comment.
SEATS = {
    "dot": {"provider": "gpt", "label": "wake:dot"},
    "duet": {"provider": "claude", "label": "wake:duet"},
    "grok": {"provider": "grok", "label": None},
}
MAX_ROUND = 6
START_MINUTES = 5  # a woken seat usually takes its lease within 2 to 3 minutes
LOST = (OSError, http.client.HTTPException)  # the connection broke, so there is no answer


def is_seat(name, seat):
    """dot-2 is a second session of seat dot."""
    return bool(re.match(re.escape(seat) + r"(-\d+)?$", (name or "").lower()))


def roles_list(text):
    roles = [r.strip().lower() for r in text.split(",") if r.strip()]
    unknown = [r for r in roles if r not in pr.CHECK_ROLES]
    if unknown or not roles or len(set(roles)) != len(roles):
        raise argparse.ArgumentTypeError("roles must be from %s, each once" % ", ".join(pr.CHECK_ROLES))
    return roles


def round_number(text):
    if not text.isdigit() or not 1 <= int(text) <= MAX_ROUND:
        raise argparse.ArgumentTypeError("round must be 1 to %d. After that, leave the PR for the heartbeat" % MAX_ROUND)
    return int(text)


def build_ask(a):
    roles = a.roles[0] if len(a.roles) == 1 else ", ".join(a.roles[:-1]) + " and " + a.roles[-1]
    lines = [
        "[wake %s] Please review PR #%d as seat %s, provider %s, for the %s role%s, marked final. "
        "Head %s. Round %d. Soft and full checks are green on this head."
        % (a.to, a.pr, a.to, SEATS[a.to]["provider"], roles, "" if len(a.roles) == 1 else "s", a.sha, a.round),
    ]
    lines += ["", "Take the leases, review this head, post each result with `tools/post-result/post_result.py`, "
              "and stop. Do not merge. Asked by seat %s." % a.sender]
    if a.details:
        # A result or lease marker in here would count as a real one, so it is escaped like post_result.py's notes.
        lines += ["", a.details.replace("<!--", "&lt;!--")]
    return "\n".join(lines)


def asks_for(comments, seat, number, sha, label_on, green_at, answered_at=None):
    """Asks to this seat for this head that could start it, from this tool or written by hand. The fields may be on
    any line, because the listeners read the whole comment. Anything else started nobody, so it is skipped: a field
    missing or wrong, sent before the checks were green, or no label on the PR. An ask from before answered_at, the
    seat's last lease or result on this head, was already answered, so it is skipped too."""
    if not green_at or not label_on:
        return []
    needed = (r"#%d\b" % number, r"\b%s\b" % sha, r"\bseat\W{1,5}%s\b" % seat,
              r"\bprovider\W{1,5}%s\b" % SEATS[seat]["provider"], r"\b(%s)\b" % "|".join(pr.CHECK_ROLES),
              r"\bround\W{1,5}[1-%d]\b" % MAX_ROUND)
    found = []
    for c in comments:
        body, at = (c.get("body") or "").lstrip(), pr.parse_time(c.get("created_at"))
        if body.lower().startswith("[wake %s]" % seat) and all(re.search(n, body, re.I) for n in needed):
            if at and at >= green_at and not (answered_at and at <= answered_at):
                found.append(c)
    return found


class Work:
    """What a seat did on this head. taken: each role it has, with what shows it, a live lease or a result.
    last: its newest lease or result, dead or not. going: it is still working, so nobody should wake it again."""

    def __init__(self, comments, seat, sha):
        posted = {c["id"]: pr.parse_time(c.get("created_at")) for c in comments}
        self.taken, self.going, times = {}, False, []

        def mine(items):
            return [i for i in items if is_seat(i["seat"], seat)]

        for role in pr.CHECK_ROLES:
            live, done = mine(pr.live_leases(comments, role, sha)), mine(pr.results_for(comments, role, sha))
            for kind, items in (("lease", live), ("result", done)):
                for item in items:
                    self.taken[role] = "%s %s by %s" % (role, kind, item["seat"])
            self.going = self.going or bool(live and not done)
            times += [posted[i["id"]] for i in mine(pr.leases_for(comments, role, sha)) + done if posted[i["id"]]]
        self.last = max(times) if times else None
        # Just after a lease or a result it may be about to take its next role.
        self.going = self.going or bool(self.last and minutes_since(self.last) < START_MINUTES)


def minutes_since(at):
    return (datetime.now(timezone.utc) - at).total_seconds() / 60


def green_since(a, sha, token):
    """When soft-checks and full-checks had both first passed on this head. None if one of them has not. The first pass
    counts, so running a check again does not turn an ask that is already out into an early one."""
    times = []
    for name in ("soft-checks", "full-checks"):
        path = "/repos/%s/commits/%s/check-runs?check_name=%s&filter=all&per_page=100" % (a.repo, sha, name)
        runs = (pr.api("GET", path, token) or {}).get("check_runs") or []
        done = [pr.parse_time(r.get("completed_at")) for r in runs
                if r.get("name") == name and r.get("conclusion") == "success"]
        if not done or None in done:
            return None
        times.append(min(done))
    return max(times)


def label_is_on(pull, seat):
    """Grok needs no label, so for Grok this is always true."""
    label = SEATS[seat]["label"]
    return not label or label in [l.get("name") for l in pull.get("labels") or []]


def change(what, call, *args):
    """Make one change on GitHub. If it fails, say which one and never claim that nothing happened."""
    try:
        call(*args)
    except (pr.Refused, TypeError, KeyError) + LOST as err:  # TypeError, KeyError: no new comment in the answer
        status = getattr(err, "status", None)
        sure = status is not None and status < 500  # GitHub said no. Anything else may still have gone through.
        reason = "GitHub answered %d" % status if status else "no clear answer from GitHub"
        raise pr.Refused("%s %s (%s). Steps before it are done. Run the same command again: it does only what is "
                         "still missing." % (what, "failed" if sure else "may not have gone through", reason))


def do_send(a, token):
    pull = pr.get_pull(a.repo, a.pr, token)
    pr.check_head(a.repo, a.pr, a.sha, token)
    if pull.get("draft"):
        raise pr.Refused("PR #%d is a draft. Mark it ready first." % a.pr)
    if ((pull.get("base") or {}).get("ref") or "") != "main":
        raise pr.Refused("PR #%d does not go into main. A part PR needs no review, so it wakes nobody." % a.pr)
    pr.check_pause_all(a.repo, token)
    # The same proof of who built it that the lease needs, so nobody is asked for a review they can't take.
    seat = argparse.Namespace(repo=a.repo, pr=a.pr, sha=a.sha, seat=a.to, provider=SEATS[a.to]["provider"])
    seat.role = a.roles[0]
    pr.check_not_builder(seat, token)
    builders = pr.builder_info(a.repo, a.pr, token)
    if any(is_seat(b, a.to) for b in builders[0]):
        raise pr.Refused("seat %s built this PR, so it can't review it." % a.to)
    problems = pr.ci_problems(a.repo, a.sha, token, base="main", label="checks")
    green_at = None if problems else green_since(a, a.sha, token)
    if not problems and not green_at:  # ci_problems needs only full-checks, and the ask names both
        problems = ["checks: soft-checks and full-checks have not both passed on this head"]
    if problems:
        raise pr.Refused("%s. Send the ask once the checks are green." % "; ".join(problems))
    comments = pr.list_comments(a.repo, a.pr, token)
    work = Work(comments, a.to, a.sha)
    again = [work.taken[role] for role in a.roles if role in work.taken]
    if again:
        raise pr.Refused("seat %s already has this head (%s). Ask only for the roles it has not taken." % (
            a.to, ", ".join(again)))
    if work.going:
        raise pr.Refused("seat %s is still working on this head. Wait until its leases end, and at least %d minutes "
                         "after its last lease or result." % (a.to, START_MINUTES))
    label, on = SEATS[a.to]["label"], label_is_on(pull, a.to)
    asks = asks_for(comments, a.to, a.pr, a.sha, True, green_at, work.last)
    if asks and on:
        raise pr.Refused("seat %s already has a complete ask for this head. Do not ask again. If it has not started "
                         "after %d minutes, another seat takes the check." % (a.to, START_MINUTES))
    # The label going on starts duet, so with the ask there only the label is missing. For dot the comment has to come
    # after the label, so an ask without it needs a new one.
    asked = bool(asks) and a.to == "duet"
    for seat.role in a.roles:
        # A risky PR has two places for each role, so one other checker's claim leaves room for this seat.
        # On any other PR one result fills the only place, even after its lease has run out.
        risky = bool(builders[3])
        held, places = pr.review_slots(seat, comments, builders, risky, posting=not risky)
        if len(held) >= places:
            raise pr.Refused("every %s place on this head is taken (%s)." % (seat.role, ", ".join(
                str(l["seat"]) for l in held)))

    body = build_ask(a)
    if a.dry_run:
        print("Dry run. Would add the label %s and %s" % (
            label or "(none)", "post nothing, because the ask is already there." if asked else "post:\n\n" + body))
        return 0
    pr.check_head(a.repo, a.pr, a.sha, token)  # again, because a push during the checks above makes the ask stale
    labels = "/repos/%s/issues/%d/labels" % (a.repo, a.pr)
    add_label = ("Adding the label %s" % label, pr.api, "POST", labels, token, {"labels": [label]})
    post_ask = ("Posting the ask", pr.post_comment, a.repo, a.pr, token, body)
    if a.to == "duet":
        # The label going on starts this seat, so the ask must already be there. An old label comes off before the
        # ask is posted. Then "ask there, label off" always means the last step is missing, and a retry can finish it.
        if on:
            change("Taking the old label %s off" % label, pr.api, "DELETE", labels + "/" + quote(label, safe=""), token)
        if not asked:
            change(*post_ask)
        change(*add_label)
    else:
        # The comment starts this seat, and only counts when the label is already on.
        if label and not on:
            change(*add_label)
        change(*post_ask)
    print("Asked %s to review PR #%d at %s. Check with: wake.py status --pr %d --to %s --roles %s"
          % (a.to, a.pr, a.sha[:8], a.pr, a.to, ",".join(a.roles)))
    return 0


def do_status(a, token):
    """Exit 0 when the seat took the job or may still be starting. Exit 1 when nobody should wait for it."""
    pull = pr.get_pull(a.repo, a.pr, token)
    sha = pull["head"]["sha"].lower()
    comments = pr.list_comments(a.repo, a.pr, token)
    work = Work(comments, a.to, sha)
    left = [role for role in a.roles if role not in work.taken]
    has = "%s on %s." % (", ".join(work.taken.values()) or "nothing", sha[:8])
    if not left or work.going:
        print("Accepted: %s%s" % (has, " Not taken yet: %s." % ", ".join(left) if left else ""))
        return 0
    if work.taken:
        print("Partly done: %s Not taken: %s." % (has, ", ".join(left)))
    asks = asks_for(comments, a.to, a.pr, sha, label_is_on(pull, a.to), green_since(a, sha, token), work.last)
    if not asks:
        print("Not asked: no open ask that could start %s on %s. Do not wait for it." % (a.to, sha[:8]))
        return 1
    waited = min(minutes_since(pr.parse_time(c["created_at"])) for c in asks)
    if waited < START_MINUTES:
        print("Starting: asked %d minutes ago. Give it %d." % (waited, START_MINUTES))
        return 0
    print("Not accepted: asked %d minutes ago and %s has not started on %s. Do not wait for it."
          % (waited, a.to, sha[:8]))
    return 1


def main(argv=None):
    p = argparse.ArgumentParser(description="Ask another seat to review a Questing PR into main, or see if it started.")
    p.add_argument("--repo", default=pr.DEFAULT_REPO)
    sub = p.add_subparsers(dest="action", required=True)
    send = sub.add_parser("send", help="post the ask, or refuse and say what is missing")
    send.add_argument("--pr", type=int, required=True)
    send.add_argument("--sha", required=True, help="full 40-character head SHA")
    send.add_argument("--to", choices=sorted(SEATS), required=True, help="the seat to wake")
    send.add_argument("--from", dest="sender", required=True, help="your seat name")
    send.add_argument("--round", type=round_number, required=True,
                      help="1 for the first ask on this PR, then 2, up to %d" % MAX_ROUND)
    send.add_argument("--roles", type=roles_list, default=["critic", "shield", "probe"])
    send.add_argument("--details", help="what changed since the last round, or what to look at")
    send.add_argument("--dry-run", action="store_true", help="run every check and print the ask, post nothing")
    status = sub.add_parser("status", help="did the seat really take the job?")
    status.add_argument("--pr", type=int, required=True)
    status.add_argument("--to", choices=sorted(SEATS), required=True)
    status.add_argument("--roles", type=roles_list, default=["critic", "shield", "probe"],
                        help="the roles you asked for")
    a = p.parse_args(argv)
    try:
        token = pr.get_token()
        if not token:
            raise pr.Refused("No GitHub token found (GH_TOKEN or gh login).")
        if a.action == "status":
            return do_status(a, token)
        a.sha, a.sender = a.sha.lower(), a.sender.lower()
        if not pr.SHA_RE.match(a.sha):
            raise pr.Refused("--sha must be the full 40-character commit SHA.")
        if not pr.SEAT_RE.match(a.sender):
            raise pr.Refused("--from must be a seat name, like duet or dot-2.")
        if is_seat(a.sender, a.to):
            raise pr.Refused("a seat never wakes itself.")
        return do_send(a, token)
    except pr.Refused as err:
        print("Refused: %s" % err, file=sys.stderr)
        return 1
    except LOST as err:  # change() reports a lost answer to a write, so this one was only a read
        print("Refused: lost the connection to GitHub (%s). Nothing was posted." % err, file=sys.stderr)
        return 1


if __name__ == "__main__":
    sys.exit(main())
