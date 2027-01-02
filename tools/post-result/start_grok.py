#!/usr/bin/env python3
"""Start Grok when a comment asks it for a review. The "Start Grok" workflow runs this on each new ask.

It reads the comment from the event GitHub saved, then checks on GitHub that the ask is one wake.py wrote and that Grok
could still take it now. It marks the comment with a rocket, so one ask never starts Grok twice, and sends the job to the
web address of Grok's routine. The address and the key are Actions secrets, and nothing that could show them is printed.
"""
import argparse
import json
import os
import re
import sys
import urllib.error
import urllib.request

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import post_result as pr  # noqa: E402
import seats as seat_list  # noqa: E402
import wake  # noqa: E402

ASK = re.compile(r"\[wake grok\] .* as seat (\S+), provider .* Head ([0-9a-f]{40})\. Round ([1-%d])\. " % wake.MAX_ROUND)
# The one address that a Grok Bot routine has, and the key goes nowhere else. Grok's own page doesn't name it. These do:
# https://forum.cursor.com/t/grok-bot-webhooks-are-failing-with-internal-server-error/169323 (its staff answered there) and
# https://hookdeck.com/webhooks/platforms/using-hookdeck-with-grok-bot-reliable-webhook-triggers. The id is a UUID in
# https://forum.cursor.com/t/webhook-trigger-endpoint-returns-401/155752, which is about the same address.
ADDRESS = re.compile(r"https://api2\.cursor\.sh/automations/webhook/[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}")
SEND_SECONDS = 30
UNCLEAR = "Grok may have started. Look for its lease on the pull request before you ask again."
# The answers that surely mean that nothing started. Any other one, a redirect too, can come after the ask was taken.
REFUSALS = {400: "its routine is switched off, or didn't accept the ask", 401: "the key is wrong",
            403: "the key may not start it", 404: "there is no routine at this address",
            429: "it had too many asks this hour"}


class NotStarted(pr.Refused):
    """Grok's address gave a clear no."""


class Skip(Exception):
    """There is nothing to send. The message says why."""


class NoRedirects(urllib.request.HTTPRedirectHandler):
    """A redirect would carry the key to another address, so it is never followed."""

    def redirect_request(self, *args, **kwargs):
        return None


def say(kind, text):
    """One line in the run's log. A check's name or a pull request's words can be in the text, so a line break in them must
    not start a line of its own, which GitHub could read as a command."""
    print("::%s::%s" % (kind, " ".join(str(text).split()).replace("%", "%25")))


def read_ask(event, repo):
    """What the comment asks for, or Skip. It must be the exact ask that wake.py writes for this pull request."""
    comment, issue = event["comment"], event["issue"]
    body = comment.get("body") or ""
    first_line = body.split("\n")[0]
    if not first_line.startswith("[wake grok]"):
        raise Skip("The comment doesn't start with [wake grok].")
    if not pr.trusted(comment):
        raise Skip("The comment is not from an owner, member or collaborator.")
    if not issue.get("pull_request"):
        raise Skip("The comment is on an issue, not on a pull request.")
    not_an_ask = Skip("This is not an ask that tools/post-result/wake.py wrote for this pull request. Use it to ask.")
    found = ASK.match(first_line)
    if not found:
        raise not_an_ask
    seat, head, round_ = found.groups()
    try:
        roles = wake.roles_list(",".join(wake.asked_for(first_line)))
    except argparse.ArgumentTypeError:
        raise not_an_ask from None
    a = argparse.Namespace(repo=repo, pr=issue["number"], sha=head, to="grok", sender="", roles=roles, round=int(round_),
                           details=None, seat=seat, provider="grok", comment=comment["id"], body=body)
    # Writing the ask again must give the same line, so the number, the company and every other word are checked too.
    if (first_line != wake.build_ask(a, sign_as=seat).split("\n")[0]
            or wake.ask_marker("grok", head) not in body.splitlines()):
        raise not_an_ask
    return a


def check_pull(a, token):
    pull = wake.read_pull(a, token)
    if pull["state"] != "open" or pull["draft"] or pull["base"]["ref"] != "main":
        raise Skip("The pull request is closed, a draft, or doesn't go into main.")
    if pull["head"]["sha"] != a.sha:
        raise Skip("The ask is for an older head. Ask again for the head it has now.")
    return pull


def open_roles(a, token):
    """The roles of this ask that Grok can still take, or Skip. The same rules as wake.py's, read again now, because a
    run can start late or be started again by hand."""
    pull = check_pull(a, token)
    pr.check_pause_all(a.repo, token)
    builders = pr.builder_info(a.repo, a.pr, token)
    risky = bool(builders[3])
    off = wake.switched_off(a)
    if off or not seat_list.may_review(wake.SEATS["grok"], risky):
        raise Skip("Grok may not take this now: %s." % (off or "seats.json keeps it off risky work"))
    if a.seat != wake.seat_to_ask("grok", builders, pr.brings_parts(a.repo, pull, token)):
        raise Skip("The ask names a seat that can't review this pull request.")
    a.role = a.roles[0]
    pr.check_not_builder(a, token)
    waits, _ = wake.unfinished_checks(a, token)
    if waits:
        raise Skip("These checks haven't passed on this head: %s." % ", ".join(waits))

    comments, _ = pr.read_comments(a.repo, a.pr, a.sha, token)
    asks = wake.tool_asks(comments, "grok", a.sha)
    mine = next((c for c in asks if c["id"] == a.comment and c["body"] == a.body), None)
    if not mine:
        raise Skip("The ask was changed or deleted.")
    if wake.minutes_since(pr.parse_time(mine["created_at"])) >= seat_list.HAND_ON_MINUTES:
        raise Skip("The ask is over %d minutes old, so the review has moved to the next seat." % seat_list.HAND_ON_MINUTES)
    if wake.asked_round(comments, "grok", a.sha) != a.round:
        raise Skip("The ask names another round than the first ask for this head.")
    work = wake.Work(comments, "grok", a.sha)
    if wake.Asks(comments, "grok", a.sha, pull, work).count > wake.MAX_ASKS:
        raise Skip("Grok was already asked %d times for this head and took nothing." % wake.MAX_ASKS)
    left = []
    for a.role in a.roles:
        newest = max(c["id"] for c in asks if a.role in wake.asked_for(c["body"]))
        try:
            held, places = pr.review_slots(a, comments, builders, risky, posting=True)
        except pr.Refused:  # every place is filled, or a failed review means that a fix comes first
            continue
        if newest == a.comment and a.role not in work.taken and len(held) < places:
            left.append(a.role)
    if not left:
        raise Skip("Every role in the ask is taken, blocked by a failed review, or in a newer ask.")
    check_pull(a, token)  # again, because a push during the checks above makes the ask stale
    return left


def claim(a, token):
    """Put a rocket on the ask, and return its id. GitHub adds one only once and says so, even to two runs at the same
    moment, so it is what keeps one ask from starting Grok twice."""
    request = urllib.request.Request(
        "%s/repos/%s/issues/comments/%d/reactions" % (pr.API, a.repo, a.comment), data=b'{"content":"rocket"}',
        method="POST", headers={"Authorization": "Bearer " + token, "Accept": "application/vnd.github+json",
                                "Content-Type": "application/json", "User-Agent": "questing-start-grok"})
    try:
        with urllib.request.urlopen(request, timeout=SEND_SECONDS) as answer:
            status, rocket = answer.status, int(json.load(answer)["id"])
    except urllib.error.HTTPError as err:
        raise pr.Refused("GitHub answered %d when the ask was marked as sent." % err.code) from None
    except (ValueError, KeyError, TypeError) + wake.LOST:
        raise pr.Refused("GitHub gave no clear answer when the ask was marked as sent.") from None
    if status != 201:
        raise Skip("This ask was already sent once.")
    return rocket


def check_address(url):
    """The key may only go to a Grok Bot routine. The whole text must match, so nothing has to be parsed first."""
    if not ADDRESS.fullmatch(url):
        raise pr.Refused("GROK_WAKE_URL is not the address of a Grok Bot routine, which is "
                         "https://api2.cursor.sh/automations/webhook/ and then the routine's id.")


def send(ask, url, key):
    """Start Grok's routine once. Never tried again here, because a lost answer doesn't mean it didn't start.

    Only a 200 means the routine took it: https://docs.grok.com/grok-bot/routine-triggers. The answer's own
    words stay out of every message, because they can hold a part of the address.
    """
    try:
        request = urllib.request.Request(url, data=json.dumps(ask).encode(), method="POST", headers={
            "Authorization": "Bearer " + key, "Content-Type": "application/json", "User-Agent": "questing-start-grok"})
        with urllib.request.build_opener(NoRedirects).open(request, timeout=SEND_SECONDS) as answer:
            status = answer.status
    except urllib.error.HTTPError as err:
        if err.code not in REFUSALS:
            raise pr.Refused("Grok's address answered %d. %s" % (err.code, UNCLEAR)) from None
        raise NotStarted("Grok's address answered %d: %s." % (err.code, REFUSALS[err.code])) from None
    except ValueError:
        raise NotStarted("GROK_WAKE_KEY is not written right.") from None
    except wake.LOST as err:
        raise pr.Refused("No answer came from Grok's address (%s). %s" % (type(err).__name__, UNCLEAR)) from None
    if status != 200:
        raise pr.Refused("Grok's address answered %d, which doesn't say that Grok started. %s" % (status, UNCLEAR))


def release(a, rocket, token):
    """Nothing started, so the mark comes off and this run can be started again."""
    try:
        pr.api("DELETE", "/repos/%s/issues/comments/%d/reactions/%d" % (a.repo, a.comment, rocket), token)
    except (pr.Refused,) + wake.LOST:
        say("error", "The rocket is still on the ask, so running this again sends nothing. Ask again with wake.py.")


def main():
    url, key = (os.environ.get(name, "").strip() for name in ("GROK_WAKE_URL", "GROK_WAKE_KEY"))
    if not url or not key:
        print("Nothing was sent. GROK_WAKE_URL and GROK_WAKE_KEY are not both set.")
        return 0
    try:
        check_address(url)
        with open(os.environ["GITHUB_EVENT_PATH"], encoding="utf-8") as saved:
            a = read_ask(json.load(saved), os.environ["GITHUB_REPOSITORY"])
        token = pr.get_token()
        open_roles(a, token)
        rocket = claim(a, token)
    except Skip as why:
        say("notice", "Nothing was sent. %s" % why)
        return 0
    except (pr.Refused,) + wake.LOST as err:
        say("error", "%s Grok was not started." % err)
        return 1
    try:
        roles = open_roles(a, token)  # again, because a push or a lease can come in while the mark is being made
    except Skip as why:
        say("notice", "Nothing was sent. %s" % why)
        release(a, rocket, token)
        return 0
    except (pr.Refused,) + wake.LOST as err:
        say("error", "%s Grok was not started." % err)
        release(a, rocket, token)
        return 1
    try:
        send({"event": "review_asked", "repo": a.repo, "pr": a.pr, "head": a.sha, "seat": a.seat, "round": a.round,
              "roles": roles, "ask": "https://github.com/%s/pull/%d#issuecomment-%d" % (a.repo, a.pr, a.comment)}, url, key)
    except NotStarted as err:
        say("error", "%s Grok was not started. Fix that, then run this again." % err)
        release(a, rocket, token)
        return 1
    except pr.Refused as err:
        say("error", err)
        return 1
    print("Grok's routine took the ask on PR #%d for %s. Its lease on the pull request shows when a review starts." % (
        a.pr, ", ".join(roles)))
    return 0


if __name__ == "__main__":
    sys.exit(main())
