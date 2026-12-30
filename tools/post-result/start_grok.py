#!/usr/bin/env python3
"""Start Grok when a comment asks it for a review. The "Start Grok" workflow runs this on each new ask.

It reads the comment from the event GitHub saved, checks that it is a real ask for the pull request as it is now, and
sends the number, the head and the roles to the web address of Grok's routine. It posts nothing on GitHub. The address
and the key are Actions secrets, and nothing that could show them is printed.
"""
import http.client
import json
import os
import re
import sys
import urllib.error
import urllib.request

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import post_result as pr  # noqa: E402
import wake  # noqa: E402

HEAD = re.compile(r" Head ([0-9a-f]{40})\. ")
SEND_SECONDS = 30
UNCLEAR = "Grok may have started. Look for its lease on the pull request before you ask again."
REFUSALS = {400: "its routine is switched off, or didn't accept the ask", 401: "the key is wrong",
            429: "it had too many asks this hour"}


class Skip(Exception):
    """There is nothing to send. The message says why."""


class NoRedirects(urllib.request.HTTPRedirectHandler):
    """A redirect would carry the key to another address, so it counts as a refusal."""

    def redirect_request(self, *args, **kwargs):
        return None


def read_ask(event, repo, token):
    """What to tell Grok, or Skip. Only checked values leave here, never the comment's own words."""
    comment, issue = event["comment"], event["issue"]
    first_line = (comment.get("body") or "").split("\n")[0]
    if not first_line.startswith("[wake grok]"):
        raise Skip("The comment doesn't start with [wake grok].")
    if not pr.trusted(comment):
        raise Skip("The comment is not from an owner, member or collaborator.")
    if not issue.get("pull_request"):
        raise Skip("The comment is on an issue, not on a pull request.")
    head, roles = HEAD.search(first_line), wake.asked_for(first_line)
    if not head or not roles or not set(roles) <= set(pr.CHECK_ROLES):
        raise Skip("The first line names no full head or no known roles. tools/post-result/wake.py writes it right.")
    pull = pr.get_pull(repo, issue["number"], token)
    if pull["state"] != "open" or pull["draft"] or pull["base"]["ref"] != "main":
        raise Skip("The pull request is closed, a draft, or doesn't go into main.")
    if pull["head"]["sha"] != head.group(1):
        raise Skip("The ask is for an older head. Ask again for the head it has now.")
    return {"event": "review_asked", "repo": repo, "pr": issue["number"], "head": head.group(1), "roles": roles,
            "ask": "https://github.com/%s/pull/%d#issuecomment-%d" % (repo, issue["number"], comment["id"])}


def send(ask, url, key):
    """Start Grok's routine once. Never tried again here, because a lost answer doesn't mean it didn't start.

    Only a 200 means the routine took it: https://docs.grok.com/grok-bot/routine-triggers. The answer's own
    words stay out of every message, because they can hold a part of the address.
    """
    if not url.startswith("https://"):
        raise pr.Refused("GROK_WAKE_URL is not an https address. Grok was not started.")
    try:
        request = urllib.request.Request(url, data=json.dumps(ask).encode(), method="POST", headers={
            "Authorization": "Bearer " + key, "Content-Type": "application/json", "User-Agent": "questing-start-grok"})
        with urllib.request.build_opener(NoRedirects).open(request, timeout=SEND_SECONDS) as answer:
            status = answer.status
    except urllib.error.HTTPError as err:
        if err.code >= 500:
            raise pr.Refused("Grok's address answered %d. %s" % (err.code, UNCLEAR)) from None
        raise pr.Refused("Grok's address answered %d: %s. Grok was not started." % (
            err.code, REFUSALS.get(err.code, "it refused the ask"))) from None
    except (ValueError, http.client.InvalidURL):
        raise pr.Refused("GROK_WAKE_URL or GROK_WAKE_KEY is not written right. Grok was not started.") from None
    except wake.LOST as err:
        raise pr.Refused("No answer came from Grok's address (%s). %s" % (type(err).__name__, UNCLEAR)) from None
    if status != 200:
        raise pr.Refused("Grok's address answered %d, which doesn't say that Grok started. %s" % (status, UNCLEAR))


def main():
    url, key = (os.environ.get(name, "").strip() for name in ("GROK_WAKE_URL", "GROK_WAKE_KEY"))
    if not url or not key:
        print("Nothing was sent. GROK_WAKE_URL and GROK_WAKE_KEY are not both set.")
        return 0
    try:
        with open(os.environ["GITHUB_EVENT_PATH"], encoding="utf-8") as saved:
            event = json.load(saved)
        ask = read_ask(event, os.environ["GITHUB_REPOSITORY"], pr.get_token())
        send(ask, url, key)
    except Skip as why:
        print("::notice::Nothing was sent. %s" % why)
        return 0
    except pr.Refused as err:
        print("::error::%s" % err)
        return 1
    print("Grok started on PR #%d for %s." % (ask["pr"], ", ".join(ask["roles"])))
    return 0


if __name__ == "__main__":
    sys.exit(main())
