#!/usr/bin/env python3
"""Run the review gate for a GitHub event and post the answer as the `review-gate` status on the exact commit.

.github/workflows/review-gate.yml runs this from main's copy. It never runs anything from the pull request.
It only reads the event, the PR, its issues and comments, and writes commit statuses.

What it posts, and where:
- On the PR's head: success when the gate is ready, failure when it is not, error when it could not tell.
- On the merge queue's commit: pending while the full checks run, then the same answer, read again after they finish.
- A PR that stops being ready while it is queued gets a failure on the queue's commit too.

Two runs can overlap, and the slower one could post an old answer. So after every post the gate is read again, and the
answer is corrected until it holds. Whoever posts last has then also looked last. The same goes for the full checks:
the event that started this may be old by now, and GitHub's record of the run can lag behind. So every status on the
queue's commit also notes, at the end of its link, how far the full checks were. What one run saw, the next ones know.
"""

import argparse
import json
import os
import re
import sys
import time

import post_result as pr

CONTEXT = "review-gate"
# GitHub names the queue's branch after the PR it tests and the commit it builds on.
QUEUE_PREFIX = "gh-readonly-queue/main/"
QUEUE_BRANCH = re.compile(re.escape(QUEUE_PREFIX) + r"pr-(\d+)-[0-9a-f]{40}$")
DESCRIPTION_LIMIT = 140  # GitHub refuses a longer one
TRIES = 3
WAIT_SECONDS = 5
ROUNDS = 5


def call(method, path, token, body=None):
    """pr.api, tried again when GitHub fails for a moment. Posting the same status twice does no harm."""
    for attempt in range(TRIES):
        if attempt:
            time.sleep(WAIT_SECONDS * attempt)
        try:
            return pr.api(method, path, token, body)
        except Exception as err:
            print("Try %d of %d failed: %s" % (attempt + 1, TRIES, err))
            if attempt == TRIES - 1:
                raise


class Queued:
    """The merge queue's commit for one PR, and the full checks run on it that the event told about."""

    def __init__(self, sha, run_id, attempt, completed):
        self.sha, self.run_id, self.attempt, self.completed = sha, run_id, attempt, completed

    def checks_done(self, repo, token):
        """(done, note): whether the newest known attempt of the full checks has finished, so this answer decides."""
        seen = [(self.attempt, self.completed)]
        try:
            run = call("GET", "/repos/%s/actions/runs/%d" % (repo, self.run_id), token)
            seen.append((run["run_attempt"], run["status"] == "completed"))
        except Exception:  # the event and the notes still tell enough
            print("The full checks run could not be looked up. Going by the event and the earlier notes.")
        note = re.compile(r"/%s/actions/runs/\d+#full-checks-(\d{1,18})-(\d{1,9})-(started|done)$" % re.escape(repo))
        for status in statuses(repo, self.sha, token):
            match = note.search(status.get("target_url") or "")
            if match and int(match.group(1)) == self.run_id:
                seen.append((int(match.group(2)), match.group(3) == "done"))
        attempt, done = max(seen)  # the newest attempt, and done when anything saw it finish
        return done, "#full-checks-%d-%d-%s" % (self.run_id, attempt, "done" if done else "started")


def open_pulls(repo, token):
    numbers, page = [], 1
    while True:
        batch = call("GET", "/repos/%s/pulls?state=open&base=main&per_page=100&page=%d" % (repo, page), token)
        numbers.extend(p["number"] for p in batch)
        if len(batch) < 100:
            return numbers
        page += 1


def targets(name, event, repo, token):
    """(PR numbers, Queued or None) this event may change the answer for."""
    if name == "pull_request_target":
        if (event.get("label") or {}).get("name") != "pause-all":
            return [event["pull_request"]["number"]], None
    elif name == "issue_comment":
        return [event["issue"]["number"]] if event["issue"].get("pull_request") else [], None
    elif name == "workflow_run":
        run = event["workflow_run"]
        if run["event"] != "merge_group":
            return [p["number"] for p in run.get("pull_requests") or []], None
        if not run["head_branch"].startswith(QUEUE_PREFIX):
            return [], None  # a queue into another branch
        match = QUEUE_BRANCH.match(run["head_branch"])
        if not match:
            raise pr.Refused("the queue branch %s does not name its PR in the usual way" % run["head_branch"])
        return [int(match.group(1))], Queued(run["head_sha"], run["id"], run["run_attempt"], event["action"] == "completed")
    elif name not in ("issues", "push"):
        raise pr.Refused("the gate does not know the event %s" % name)
    # pause-all went on or off, or the gate itself changed on main: every open PR may have a new answer.
    return open_pulls(repo, token), None


def shorten(text):
    text = " ".join(text.split())
    return text if len(text) <= DESCRIPTION_LIMIT else text[:DESCRIPTION_LIMIT - 3] + "..."


def read_answer(repo, number, token):
    """(head, state, description) from the gate. Anything it can't read is an error, never a pass."""
    problem = head = None
    for attempt in range(TRIES):
        if attempt:
            time.sleep(WAIT_SECONDS * attempt)
        try:
            head = pr.get_pull(repo, number, token)["head"]["sha"].lower()
            head, _, problems = pr.read_gate(argparse.Namespace(repo=repo, pr=number), token)
            if problems:
                return head, "failure", shorten("Not ready. " + "; ".join(problems))
            return head, "success", "The reviews are in on this commit."
        except Exception as err:  # whatever broke, the commit must not keep an old pass
            problem = "%s" % err if isinstance(err, pr.Refused) else type(err).__name__
            print("Try %d of %d could not read the gate: %s" % (attempt + 1, TRIES, problem))
    if head is None:
        raise pr.Refused("PR #%d could not be read (%s)" % (number, problem))
    return head, "error", shorten("Could not tell. " + problem.replace(" Nothing was posted.", ""))


def queue_commits(repo, number, token):
    """The queue's commits for this PR right now. Empty when it is not queued."""
    refs = call("GET", "/repos/%s/git/matching-refs/heads/%spr-%d-" % (repo, QUEUE_PREFIX, number), token)
    return [ref["object"]["sha"] for ref in refs]


def queue_answer(repo, queued, head, state, description, token):
    """(state, description, note) for the queue's commit. It must hold the exact head the gate looked at."""
    if state == "success":
        parents = [p["sha"] for p in call("GET", "/repos/%s/commits/%s" % (repo, queued.sha), token)["parents"]]
        if len(parents) != 2 or parents[1] != head:
            state, description = "failure", "The queue's commit is not a merge of the PR's current commit."
    done, note = queued.checks_done(repo, token)
    if state != "failure" and not done:
        return "pending", "Waiting for the full checks, then the reviews are read once more.", note
    return state, description, note


def wanted(repo, number, queued, is_open, token):
    """Yield every status that should be there now, as (commit, state, description, note).

    The head comes first, so that trouble with the queue can't leave an old pass on it.
    """
    head, state, description = read_answer(repo, number, token)
    if is_open:
        yield head, state, description, ""
    if queued:
        yield (queued.sha,) + queue_answer(repo, queued, head, state, description, token)
    elif state == "failure":
        for sha in queue_commits(repo, number, token):
            yield sha, state, description, ""


def statuses(repo, sha, token):
    """Yield every status of this check on the commit, newest first."""
    page = 1
    while True:
        batch = call("GET", "/repos/%s/commits/%s/statuses?per_page=100&page=%d" % (repo, sha, page), token)
        yield from (status for status in batch if status["context"] == CONTEXT)
        if len(batch) < 100:
            return
        page += 1


def is_there(repo, sha, state, description, note, token):
    """True when the newest status on the commit already says this."""
    newest = next(statuses(repo, sha, token), None)
    return (newest is not None and (newest["state"], newest["description"]) == (state, description)
            and (newest.get("target_url") or "").endswith(note))


def settle(repo, number, queued, token, url):
    """Post the answer, and read the gate again after every post, until nothing changes."""
    pull = call("GET", "/repos/%s/pulls/%d" % (repo, number), token)
    is_open = pull["state"] == "open"
    # The queue may merge the PR before this runs. Its commit still gets the last answer.
    if pull["base"]["ref"] != "main" or not (is_open or queued):
        print("PR #%d is not an open PR into main. Nothing to post." % number)
        return
    for _ in range(ROUNDS):
        posted = False
        for sha, state, description, note in wanted(repo, number, queued, is_open, token):
            if is_there(repo, sha, state, description, note, token):
                continue
            call("POST", "/repos/%s/statuses/%s" % (repo, sha), token,
                   {"state": state, "context": CONTEXT, "description": description, "target_url": url + note})
            print("Posted %s on %s: %s" % (state, sha, description))
            posted = True
        if not posted:
            return
    raise pr.Refused("the answer for PR #%d kept changing" % number)


def print_calls_left(token):
    """GitHub gives the whole repo's workflows one hourly budget. Asking how much is left costs nothing."""
    try:
        core = pr.api("GET", "/rate_limit", token)["resources"]["core"]
        print("Calls to GitHub left this hour: %d of %d" % (core["remaining"], core["limit"]))
    except Exception as err:  # only a note in the log
        print("Could not read how many calls are left: %r" % err)


def main():
    repo, token = os.environ["GITHUB_REPOSITORY"], pr.get_token()
    url = "%s/%s/actions/runs/%s" % (os.environ["GITHUB_SERVER_URL"], repo, os.environ["GITHUB_RUN_ID"])
    with open(os.environ["GITHUB_EVENT_PATH"], encoding="utf-8") as f:
        event = json.load(f)
    numbers, queued = targets(os.environ["GITHUB_EVENT_NAME"], event, repo, token)
    failed = False
    for number in numbers:
        try:
            settle(repo, number, queued, token, url)
        except Exception as err:  # one PR's trouble must not leave the others without an answer
            print("::error::PR #%d: %s" % (number, err if isinstance(err, pr.Refused) else repr(err)))
            failed = True
    if numbers:
        print_calls_left(token)
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
