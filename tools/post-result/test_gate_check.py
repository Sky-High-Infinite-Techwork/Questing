"""Offline tests for gate_check.py. Run: python3 tools/post-result/test_gate_check.py"""
import contextlib
import io
import json
import os
import re
import sys
import tempfile
import unittest
from unittest import mock

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import gate_check as gc  # noqa: E402
import test_post_result as t  # noqa: E402

pr = gc.pr
HEAD, OLD, MAIN, GROUP = t.HEAD, t.OLD, "c" * 40, "d" * 40
BRANCH = "gh-readonly-queue/main/pr-24-" + MAIN
WORKFLOWS = os.path.join(HERE, "../../.github/workflows")


def workflow(name):
    with open(os.path.join(WORKFLOWS, name), encoding="utf-8") as f:
        return f.read()


WORKFLOW = workflow("review-gate.yml")


def reviews(sha=HEAD, first=1):
    return [t.result_comment(first + i, role, sha, "dot", "gpt", "pass")
            for i, role in enumerate(("critic", "shield", "probe"))]


FAIL = t.result_comment(50, "critic", HEAD, "grok", "grok", "fail")


class Repo(t.FakeGitHub):
    """PR 24 into main, plus commit statuses and the merge queue. before: run just before a call, to change things."""

    def __init__(self, before=None, queue=(), **kw):
        super().__init__(**kw)
        self.statuses, self.queue, self.before = [], list(queue), before
        self.parents, self.pulls, self.calls = [MAIN, HEAD], [24], 0
        self.run = {"id": 70, "status": "in_progress", "run_attempt": 1}  # the full checks on the queue's commit

    def __call__(self, method, path, token, body=None):
        self.calls += 1
        if self.before:
            self.before(self, method, path)
        if method == "POST" and "/statuses/" in path:
            self.statuses.insert(0, dict(body, sha=path.rsplit("/", 1)[1]))
            return {}
        if path == "/rate_limit":
            return {"resources": {"core": {"remaining": 900, "limit": 1000}}}
        if "/statuses?" in path:
            sha = path.split("/commits/")[1].split("/")[0]
            return [s for s in self.statuses if s["sha"] == sha]
        if "/pulls?" in path and "&head=" not in path:
            return [{"number": n} for n in self.pulls]
        if "/matching-refs/" in path:
            wanted = path.split("matching-refs/heads/")[1]
            return [{"object": {"sha": sha}} for name, sha in self.queue if name.startswith(wanted)]
        if path.endswith("/actions/runs/%d" % self.run["id"]):
            return dict(self.run)
        if re.search(r"/commits/[0-9a-f]{40}$", path):
            return {"parents": [{"sha": p} for p in self.parents]}
        return super().__call__(method, path, token, body)

    def on(self, sha):
        """(state, description) of the newest review-gate status on a commit."""
        found = [s for s in self.statuses if s["sha"] == sha]
        return (found[0]["state"], found[0]["description"]) if found else (None, None)


def fire(repo, name, event):
    out = io.StringIO()
    with tempfile.NamedTemporaryFile("w", suffix=".json") as f:
        json.dump(event, f)
        f.flush()
        env = {"GITHUB_REPOSITORY": pr.DEFAULT_REPO, "GITHUB_SERVER_URL": "https://github.com", "GITHUB_RUN_ID": "7",
               "GITHUB_EVENT_NAME": name, "GITHUB_EVENT_PATH": f.name}
        with mock.patch.dict(os.environ, env), mock.patch("time.sleep"), contextlib.redirect_stdout(out), \
                mock.patch.multiple(pr, api=repo, get_token=lambda: "test-token"):
            code = gc.main()
    return code, out.getvalue()


def push(repo):
    """A new pull request or a push reaches the gate when one of the checks it starts ends."""
    return fire(repo, "workflow_run", {"action": "completed", "workflow_run": {
        "id": 71, "run_attempt": 1, "event": "pull_request", "head_branch": "work", "head_sha": HEAD,
        "pull_requests": [{"number": 24}]}})


def comment(repo, number=24, is_pull=True):
    issue = {"number": number}
    if is_pull:
        issue["pull_request"] = {"url": "https://api.github.com/x"}
    return fire(repo, "issue_comment", {"action": "created", "issue": issue})


def full_checks(repo, action, branch=BRANCH, attempt=1, now=None):
    """The event for one attempt. now: how the run really stands when the event is handled, if that is something else."""
    repo.run.update(now or {"status": "completed" if action == "completed" else "queued", "run_attempt": attempt})
    return fire(repo, "workflow_run", {"action": action, "workflow_run": {
        "id": 70, "run_attempt": attempt, "event": "merge_group", "head_branch": branch, "head_sha": GROUP}})


class OnThePullRequest(unittest.TestCase):
    def test_red_without_reviews_then_green_once_they_are_posted(self):
        repo = Repo()
        self.assertEqual(push(repo)[0], 0)
        state, said = repo.on(HEAD)
        self.assertEqual(state, "failure")
        self.assertIn("critic: needs 1 pass, has 0", said)
        repo.comments = reviews()
        comment(repo)
        self.assertEqual(repo.on(HEAD)[0], "success")

    def test_a_late_fail_or_a_deleted_result_turns_it_red(self):
        for after in (reviews() + [FAIL], reviews()[:2]):
            repo = Repo(comments=reviews())
            comment(repo)
            self.assertEqual(repo.on(HEAD)[0], "success")
            repo.comments = after
            comment(repo)
            self.assertEqual(repo.on(HEAD)[0], "failure")

    def test_a_new_push_starts_red_and_the_old_commit_keeps_its_own_answer(self):
        repo = Repo(head=OLD, comments=reviews(OLD))
        comment(repo)
        repo.head = HEAD
        push(repo)
        self.assertEqual(repo.on(HEAD)[0], "failure")
        self.assertEqual(repo.on(OLD)[0], "success")

    def test_an_answer_that_did_not_change_is_not_posted_again(self):
        repo = Repo(comments=reviews())
        comment(repo)
        comment(repo)
        self.assertEqual(len(repo.statuses), 1)

    def test_a_slower_run_corrects_its_own_old_answer(self):
        """A fail lands, and a faster run posts it, while this run is about to post the pass it read before."""
        def late(repo, method, path):
            if method == "POST" and "/statuses/" in path:
                repo.before = None
                repo.comments = reviews() + [FAIL]
                push(repo)
        repo = Repo(comments=reviews(), before=late)
        comment(repo)
        self.assertEqual([s["state"] for s in repo.statuses], ["failure", "success", "failure"])

    def test_only_open_pull_requests_into_main(self):
        for kw in ({"base": "section/x"}, {"state": "closed", "merged": True}):
            repo = Repo(**kw)
            self.assertEqual(push(repo)[0], 0)
            self.assertEqual(repo.statuses, [])
        repo = Repo()
        comment(repo, is_pull=False)
        self.assertEqual(repo.calls, 0)

    def test_a_description_fits_what_github_accepts(self):
        repo = Repo(body=t.BODY.replace("Risky: no", "Risky: yes"))
        push(repo)
        self.assertLessEqual(len(repo.on(HEAD)[1]), 140)

    def test_the_log_says_how_many_calls_are_left(self):
        self.assertIn("900 of 1000", push(Repo())[1])


class WhenGitHubFails(unittest.TestCase):
    def broken(self, times, error):
        def before(repo, method, path):
            if "/issues/24/comments" in path and self.left:
                self.left -= 1
                raise error
        self.left = times
        return before

    def test_a_short_failure_is_retried(self):
        repo = Repo(comments=reviews(), before=self.broken(2, pr.Refused("GitHub answered 502", status=502)))
        comment(repo)
        self.assertEqual([s["state"] for s in repo.statuses], ["success"])

    def test_a_long_failure_takes_the_pass_away(self):
        for error in (pr.Refused("GitHub answered 502", status=502), TimeoutError(), KeyError("body")):
            repo = Repo(comments=reviews())
            comment(repo)
            repo.before = self.broken(999, error)
            self.assertEqual(comment(repo)[0], 0)
            self.assertEqual(repo.on(HEAD)[0], "error")

    def test_no_claim_on_the_job_is_an_error_not_a_pass(self):
        repo = Repo(comments=reviews(), body="No builder here.")
        comment(repo)
        self.assertEqual(repo.on(HEAD)[0], "error")
        self.assertIn("no linked job issue", repo.on(HEAD)[1])

    def test_a_short_failure_anywhere_else_is_retried_too(self):
        for part in ("/pulls/24", "/statuses?", "/statuses/", "/matching-refs/"):
            left = [2]

            def before(repo, method, path):
                if part in path and left[0]:
                    left[0] -= 1
                    raise pr.Refused("GitHub answered 502", status=502)
            repo = Repo(comments=reviews() + [FAIL], queue=[(BRANCH, GROUP)], before=before)
            self.assertEqual(comment(repo)[0], 0, part)
            self.assertEqual((repo.on(HEAD)[0], repo.on(GROUP)[0]), ("failure", "failure"), part)

    def test_trouble_with_the_queue_does_not_leave_an_old_pass_on_the_head(self):
        def before(repo, method, path):
            if "/matching-refs/" in path:
                raise pr.Refused("GitHub answered 502", status=502)
        repo = Repo(comments=reviews())
        comment(repo)
        repo.comments.append(FAIL)
        repo.before = before
        self.assertEqual(comment(repo)[0], 1)
        self.assertEqual(repo.on(HEAD)[0], "failure")

    def test_the_run_fails_when_nothing_could_be_posted(self):
        def before(repo, method, path):
            if method == "POST" and "/statuses/" in path:
                raise pr.Refused("GitHub answered 403", status=403)
        self.assertEqual(push(Repo(before=before))[0], 1)

    def test_one_broken_pull_request_does_not_stop_the_others(self):
        def before(repo, method, path):
            if path.endswith("/pulls/23"):
                raise pr.Refused("GitHub answered 502", status=502)
        repo = Repo(before=before)
        repo.pulls = [23, 24]
        self.assertEqual(fire(repo, "push", {})[0], 1)
        self.assertEqual(repo.on(HEAD)[0], "failure")


class InTheMergeQueue(unittest.TestCase):
    def test_waits_for_the_full_checks_then_answers(self):
        repo = Repo(comments=reviews())
        full_checks(repo, "requested")
        self.assertEqual(repo.on(GROUP)[0], "pending")
        self.assertEqual(repo.on(HEAD)[0], "success")
        full_checks(repo, "completed")
        self.assertEqual(repo.on(GROUP)[0], "success")

    def test_a_slow_start_does_not_undo_the_last_answer(self):
        done = {"status": "completed", "run_attempt": 1}
        repo = Repo(comments=reviews())
        full_checks(repo, "completed")
        full_checks(repo, "requested", now=done)
        self.assertEqual([s["state"] for s in repo.statuses if s["sha"] == GROUP], ["success"])

    def test_checks_that_finish_while_a_slow_start_posts_are_seen(self):
        def finish(repo, method, path):
            if method == "POST" and path.endswith("/statuses/" + GROUP):
                repo.before = None
                full_checks(repo, "completed")
        repo = Repo(comments=reviews(), before=finish)
        full_checks(repo, "requested")
        self.assertEqual([s["state"] for s in repo.statuses if s["sha"] == GROUP], ["success", "pending", "success"])

    def test_a_new_run_of_the_full_checks_waits_again(self):
        again = {"status": "in_progress", "run_attempt": 2}
        repo = Repo(comments=reviews())
        full_checks(repo, "completed")
        full_checks(repo, "in_progress", attempt=2)
        self.assertEqual(repo.on(GROUP)[0], "pending")
        full_checks(repo, "completed", attempt=1, now=again)  # the first run's end, handled late
        self.assertEqual(repo.on(GROUP)[0], "pending")
        full_checks(repo, "completed", attempt=2)
        self.assertEqual(repo.on(GROUP)[0], "success")

    def test_the_end_counts_even_if_github_still_shows_it_running(self):
        repo = Repo(comments=reviews())
        full_checks(repo, "completed", now={"status": "in_progress", "run_attempt": 1})
        self.assertEqual(repo.on(GROUP)[0], "success")

    def test_the_end_is_remembered_while_github_still_shows_it_running(self):
        lag = {"status": "in_progress", "run_attempt": 1}
        repo = Repo(comments=reviews(), queue=[(BRANCH, GROUP)])
        full_checks(repo, "completed", now=lag)
        full_checks(repo, "requested", now=lag)
        repo.run["status"] = "completed"
        comment(repo)
        self.assertEqual([s["state"] for s in repo.statuses if s["sha"] == GROUP], ["success"])
        repo.comments.append(FAIL)  # a late fail still counts
        full_checks(repo, "requested", now=lag)
        self.assertEqual(repo.on(GROUP)[0], "failure")

    def test_the_end_is_remembered_when_a_slow_start_posts_in_between(self):
        lag = {"status": "in_progress", "run_attempt": 1}

        def finish(repo, method, path):
            if method == "POST" and path.endswith("/statuses/" + GROUP):
                repo.before = None
                full_checks(repo, "completed", now=lag)
        repo = Repo(comments=reviews(), before=finish)
        full_checks(repo, "requested", now=lag)
        self.assertEqual([s["state"] for s in repo.statuses if s["sha"] == GROUP], ["success", "pending", "success"])

    def test_the_end_is_remembered_after_a_fail_that_was_posted_first(self):
        lag = {"status": "in_progress", "run_attempt": 1}
        repo = Repo(comments=reviews() + [FAIL])
        full_checks(repo, "requested", now=lag)
        full_checks(repo, "completed", now=lag)  # the same words, but now the checks are done
        repo.comments.remove(FAIL)
        full_checks(repo, "requested", now=lag)
        self.assertEqual(repo.on(GROUP)[0], "success")

    def test_a_second_attempt_waits_even_if_github_still_shows_the_first(self):
        first = {"status": "completed", "run_attempt": 1}
        repo = Repo(comments=reviews())
        full_checks(repo, "completed")
        full_checks(repo, "in_progress", attempt=2, now=first)
        self.assertEqual(repo.on(GROUP)[0], "pending")
        full_checks(repo, "completed", now=first)  # the first attempt's end, handled late
        self.assertEqual(repo.on(GROUP)[0], "pending")
        full_checks(repo, "completed", attempt=2, now=first)
        self.assertEqual(repo.on(GROUP)[0], "success")

    def test_another_run_of_the_full_checks_does_not_count(self):
        ours = "https://github.com/%s/actions/runs/7#full-checks-" % pr.DEFAULT_REPO
        for link in (ours + "7-1-done", "https://github.com/x/y/actions/runs/7#full-checks-70-1-done", ours + "70-1-done-",
                     ours.replace("github.com", "example.com") + "70-1-done", "https://example.com/?" + ours + "70-1-done",
                     ours + "70-1-done\n", None):
            repo = Repo(comments=reviews())
            repo.statuses = [{"sha": GROUP, "context": gc.CONTEXT, "state": "success", "description": "x",
                              "target_url": link}]
            full_checks(repo, "requested")
            self.assertEqual(repo.on(GROUP)[0], "pending", link)

    def test_the_end_counts_when_the_run_can_not_be_looked_up(self):
        def before(repo, method, path):
            if "/actions/runs/" in path:
                raise pr.Refused("GitHub answered 502", status=502)
        repo = Repo(comments=reviews(), before=before)
        full_checks(repo, "requested")
        self.assertEqual(repo.on(GROUP)[0], "pending")
        full_checks(repo, "completed")
        self.assertEqual(repo.on(GROUP)[0], "success")

    def test_the_last_answer_is_posted_even_after_the_merge(self):
        for comments, answer in ((reviews(), "success"), ([], "failure")):
            repo = Repo(comments=comments)
            repo.statuses = [{"sha": GROUP, "context": gc.CONTEXT, "state": "pending", "description": "x"}]
            repo.state, repo.merged = "closed", True
            full_checks(repo, "completed")
            self.assertEqual(repo.on(GROUP)[0], answer)
            self.assertIsNone(repo.on(HEAD)[0])

    def test_not_ready_is_red_at_once(self):
        repo = Repo()
        full_checks(repo, "requested")
        self.assertEqual(repo.on(GROUP)[0], "failure")

    def test_a_late_fail_reaches_the_queue_right_away(self):
        repo = Repo(comments=reviews(), queue=[(BRANCH, GROUP), (BRANCH.replace("pr-24-", "pr-240-"), OLD)])
        full_checks(repo, "requested")
        repo.comments.append(FAIL)
        comment(repo)
        self.assertEqual(repo.on(GROUP)[0], "failure")
        self.assertIsNone(repo.on(OLD)[0])  # another PR's place in the queue
        full_checks(repo, "completed")
        self.assertEqual(repo.on(GROUP)[0], "failure")

    def test_a_late_fail_during_the_last_look_is_seen(self):
        def late(repo, method, path):
            if method == "POST" and path.endswith("/statuses/" + GROUP):
                repo.before = None
                repo.comments.append(FAIL)
        repo = Repo(comments=reviews(), before=late)
        full_checks(repo, "completed")
        self.assertEqual(repo.on(GROUP)[0], "failure")

    def test_the_queue_must_hold_the_commit_that_was_reviewed(self):
        for parents in ([MAIN, OLD], [HEAD], [HEAD, MAIN]):
            repo = Repo(comments=reviews())
            repo.parents = parents
            full_checks(repo, "completed")
            self.assertEqual(repo.on(GROUP)[0], "failure")

    def test_github_trouble_early_does_not_push_the_pull_request_out(self):
        def before(repo, method, path):
            if "/issues/24/comments" in path:
                raise pr.Refused("GitHub answered 502", status=502)
        repo = Repo(before=before)
        full_checks(repo, "requested")
        self.assertEqual(repo.on(GROUP)[0], "pending")
        full_checks(repo, "completed")
        self.assertEqual(repo.on(GROUP)[0], "error")

    def test_other_queues_are_left_alone_and_a_strange_name_is_loud(self):
        repo = Repo()
        full_checks(repo, "completed", "gh-readonly-queue/release/pr-24-" + MAIN)
        self.assertEqual(repo.calls, 0)
        with self.assertRaises(pr.Refused):
            full_checks(repo, "completed", "gh-readonly-queue/main/something-new")


class OtherEvents(unittest.TestCase):
    def test_pause_all_reaches_every_open_pull_request_and_the_queue(self):
        repo = Repo(comments=reviews(), queue=[(BRANCH, GROUP)])
        comment(repo)
        repo.paused_issues = [5]
        fire(repo, "issues", {"action": "labeled"})
        self.assertEqual(repo.on(HEAD)[0], "failure")
        self.assertEqual(repo.on(GROUP)[0], "failure")
        repo.paused_issues = []
        fire(repo, "issues", {"action": "unlabeled"})
        self.assertEqual(repo.on(HEAD)[0], "success")
        # The queue's commit stays red. Only a look that starts from its own full checks may turn it green.
        self.assertEqual(repo.on(GROUP)[0], "failure")
        full_checks(repo, "completed")
        self.assertEqual(repo.on(GROUP)[0], "success")

    def test_an_unknown_event_does_not_touch_every_pull_request(self):
        repo = Repo()
        with self.assertRaises(pr.Refused):
            fire(repo, "pull_request", {"pull_request": {"number": 24}})
        self.assertEqual(repo.calls, 0)

    def test_a_finished_check_on_a_pull_request_reads_the_gate_again(self):
        repo = Repo(comments=reviews())
        fire(repo, "workflow_run", {"action": "completed", "workflow_run": {
            "event": "pull_request", "head_branch": "x", "head_sha": HEAD, "pull_requests": [{"number": 24}]}})
        self.assertEqual(repo.on(HEAD)[0], "success")

    def test_the_gate_does_not_wait_for_its_own_job(self):
        done = {"name": "full-checks", "status": "completed", "conclusion": "success"}
        mine = {"name": pr.GATE_JOB, "status": "in_progress", "conclusion": None}
        with mock.patch.object(pr, "api", Repo(checks=[done, mine])):
            self.assertEqual(pr.ci_problems(pr.DEFAULT_REPO, HEAD, "x", "main"), [])


class TheWorkflow(unittest.TestCase):
    """The parts of review-gate.yml that must not drift."""

    def test_the_job_is_not_named_like_the_status(self):
        jobs = re.findall(r"^  ([\w-]+):$", WORKFLOW.split("\njobs:\n")[1], re.M)
        self.assertEqual(jobs, [pr.GATE_JOB])
        self.assertNotIn(gc.CONTEXT, jobs)

    def test_it_hears_the_full_checks_start_again(self):
        """GitHub sends `requested` for a first run only. A re-run is heard through `in_progress`."""
        types = re.search(r"  workflow_run:\n(?:    .*\n)*?    types: \[(.*)\]", WORKFLOW).group(1)
        self.assertEqual(types, "requested, in_progress, completed")
        queue = re.search(r"\(\(github\.event\.workflow_run\.event == 'merge_group'(.*)\) \|\|", WORKFLOW).group(1)
        self.assertNotIn("action", queue)  # every one of them starts the job for the queue

    def test_it_only_starts_from_mains_copy(self):
        events = re.findall(r"^  (\w+):$", WORKFLOW.split("\non:\n")[1].split("\npermissions:")[0], re.M)
        self.assertEqual(events, ["issue_comment", "issues", "workflow_run", "push"])
        self.assertEqual(re.findall(r"^ +ref: (.*)$", WORKFLOW, re.M), ["main"])

    def test_a_pull_requests_checks_count_once_they_end_and_only_if_they_ran(self):
        """A skipped run changes no answer, and every look costs calls to GitHub."""
        rules = re.findall(r"\(github\.event\.workflow_run\.event == 'pull_request'(.*?)\) \|\|", WORKFLOW, re.S)
        self.assertEqual([" ".join(rule.split()) for rule in rules], [
            "&& github.event.action == 'completed' && github.event.workflow_run.conclusion != 'skipped'"])

    def test_phones_that_start_again_are_looked_at_before_they_finish(self):
        """An old green must not stay while the phones run again. The file tells which run it is: its name is a title."""
        rule = re.search(r"\|\|\s+\(github\.event\.workflow_run\.event == 'pull_request'"
                         r"((?:(?!\|\|).)*)\)\)\)\n    runs-on:", WORKFLOW, re.S).group(1)
        self.assertEqual(" ".join(rule.split()), "&& github.event.action == 'in_progress' && "
                         "contains(github.event.workflow_run.path, '/phone-journeys.yml')")
        self.assertTrue(os.path.exists(os.path.join(WORKFLOWS, "phone-journeys.yml")))

    def test_no_workflow_uses_the_event_github_blocks(self):
        """GitHub ends a `pull_request_target` run in a public repository before it starts."""
        for name in os.listdir(WORKFLOWS):
            lines = [line.split("#")[0] for line in workflow(name).splitlines()]
            self.assertNotIn("pull_request_target", "\n".join(lines), name)

    def test_the_nudge_covers_what_starts_no_check_and_can_do_nothing(self):
        nudge = workflow("review-gate-nudge.yml")
        self.assertIn("types: [edited, labeled, unlabeled, ready_for_review]", nudge)
        self.assertIn("\npermissions: {}\n", nudge)
        self.assertNotIn("uses:", nudge)
        followed = re.search(r"workflows: \[(.*)\]", WORKFLOW).group(1).split(", ")
        self.assertIn(re.search(r"^name: (.+)$", nudge, re.M).group(1), followed)

    def test_it_can_only_write_statuses(self):
        self.assertEqual(re.findall(r"^  ([\w-]+): write$", WORKFLOW, re.M), ["statuses"])

    def test_the_workflows_it_follows_exist_by_that_name(self):
        names = {re.search(r"^name: (.+)$", workflow(f), re.M).group(1) for f in os.listdir(WORKFLOWS)}
        followed = re.search(r"workflows: \[(.*)\]", WORKFLOW).group(1).split(", ")
        self.assertLessEqual(set(followed), names)


if __name__ == "__main__":
    unittest.main()
