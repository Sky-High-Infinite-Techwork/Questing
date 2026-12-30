"""Offline tests for the job dispatcher. Run: python3 tools/dispatcher/test_dispatch.py"""
import base64
import contextlib
import copy
import http.client
import io
import json
import os
import sys
import tempfile
import unittest
from datetime import datetime, timedelta, timezone
from unittest import mock

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
sys.path.insert(0, os.path.join(HERE, "..", "post-result"))
import dispatch  # noqa: E402
import wake  # noqa: E402

HEAD = "a" * 40
NOW = datetime(2026, 12, 28, 14, 0, tzinfo=timezone.utc)
UNDER = "| Grok | available | x | y | z |\n| Grok, weekly, shared plan | 6.3% | later | now |"
OVER = "| Grok | capped | x | y | z |\n| Grok, weekly, shared plan | 95% | later | now |"
CLAUDE_BUILT = "Builder seat: duet\nBuilder provider: claude\nRisky: yes"
GPT_BUILT = "Builder seat: dot\nBuilder provider: gpt\nBuilder model: %s" % dispatch.pr.FINAL_MODELS["gpt"][0]


def stamp(minutes_ago):
    return (NOW - timedelta(minutes=minutes_ago)).strftime("%Y-%m-%dT%H:%M:%SZ")


def ago(minutes):
    """A time measured from the real clock, which main() uses."""
    return (datetime.now(timezone.utc) - timedelta(minutes=minutes)).strftime("%Y-%m-%dT%H:%M:%SZ")


def ask(seat, minutes_ago, roles="critic"):
    body = ("[wake %s] Please review PR #28 as seat %s, provider %s, for the %s role, marked final. "
            "Head %s. Round 1.\n%s" % (seat, seat, dispatch.SEAT_PROVIDER[seat], roles, HEAD,
                                      wake.ask_marker(seat, HEAD)))
    return {"id": minutes_ago + 1, "body": body, "created_at": stamp(minutes_ago), "author_association": "MEMBER"}


def lease(seat, role="critic"):
    now = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    return {"id": 50, "body": "%s\nSeat: %s\nProvider: %s" % (
        dispatch.pr.lease_marker(role, HEAD), seat, dispatch.SEAT_PROVIDER[seat]),
            "created_at": now, "author_association": "MEMBER"}


def result(seat, role, verdict="pass", model=None):
    """A real result, as post_result.py writes it, so the tool's own reader has to accept it."""
    provider = dispatch.SEAT_PROVIDER[seat]
    lines = ["%s seat=%s -->" % (dispatch.pr.result_prefix(role, HEAD), seat), "### Result: %s on PR #28" % role,
             "Role: %s" % role, "Verdict: %s" % verdict, "Head: %s" % HEAD, "Seat: %s" % seat,
             "Provider: %s" % provider, "Model: %s" % (model or dispatch.pr.FINAL_MODELS[provider][0]), "Final: yes"]
    lines += ["%s: checked in this test" % name for name in dispatch.pr.PROBE_LINES if role == "probe"]
    return {"id": 60, "body": "\n".join(lines), "created_at": stamp(1), "author_association": "MEMBER"}


def stand_in(seat, minutes_ago, roles):
    """An ask the dispatcher sent because another seat did not start."""
    item = ask(seat, minutes_ago, roles)
    item["body"] = item["body"].replace("\n", "\n\n%s\n\n" % dispatch.CLAIM_WHY, 1)
    return item


def state(comments, body=CLAUDE_BUILT, **extra):
    base = {"body": body, "sha": HEAD, "comments": comments, "draft": False, "base": "main",
            "state": "open", "checks_green": True, "author_association": "MEMBER",
            "head": {"sha": HEAD, "repo": {"full_name": dispatch.pr.DEFAULT_REPO}},
            "base_repo": {"repo": {"full_name": dispatch.pr.DEFAULT_REPO}}}
    base.update(extra)
    return base


class Tests(unittest.TestCase):
    def test_missing_token_does_nothing(self):
        old = os.environ.pop("DISPATCHER_BOT_TOKEN", None)
        try:
            self.assertIsNone(dispatch.token_or_stop())
        finally:
            if old is not None:
                os.environ["DISPATCHER_BOT_TOKEN"] = old

    def test_five_minute_ask_goes_to_the_next_reviewer(self):
        actions = dispatch.decide(state([ask("dot", 6)]), NOW, UNDER)
        reroutes = [a for a in actions if a["why"] == "5-minute claim timeout"]
        self.assertEqual(reroutes[0]["to"], "grok")
        self.assertNotEqual(reroutes[0]["to"], "duet")

    def test_ask_under_five_minutes_stays(self):
        actions = dispatch.decide(state([ask("dot", 4)]), NOW, UNDER)
        self.assertFalse([a for a in actions if a["why"] == "5-minute claim timeout"])

    def test_claimed_ask_is_not_rerouted(self):
        actions = dispatch.decide(state([ask("dot", 6), lease("dot")]), NOW, UNDER)
        self.assertFalse([a for a in actions if a["why"] == "5-minute claim timeout"])

    def test_thirty_minute_full_test_goes_to_grok(self):
        actions = dispatch.decide(state([ask("dot", 31, "probe")]), NOW, UNDER)
        backup = [a for a in actions if a["why"] == "30-minute full-test backup"]
        self.assertEqual(backup[0]["to"], "grok")
        self.assertEqual(backup[0]["roles"], ["probe"])
        self.assertEqual(backup[0]["why"], "30-minute full-test backup")
        self.assertIn("another company", backup[0]["details"])

    def test_full_test_under_thirty_minutes_stays_with_gpt(self):
        actions = dispatch.decide(state([ask("dot", 20, "probe")]), NOW, UNDER)
        self.assertFalse([a for a in actions if a["why"] == "30-minute full-test backup"])

    def test_grok_cap_blocks_the_backup_and_the_reroute(self):
        actions = dispatch.decide(state([ask("dot", 31, "probe")]), NOW, OVER)
        self.assertFalse([a for a in actions if a["to"] == "grok"])
        actions = dispatch.decide(state([ask("duet", 6)], body=GPT_BUILT), NOW, OVER)
        self.assertFalse([a for a in actions if a["to"] == "grok"])

    def test_unknown_usage_keeps_grok_off(self):
        self.assertTrue(dispatch.grok_capped(""))
        actions = dispatch.decide(state([ask("dot", 31, "probe")]), NOW, "")
        self.assertFalse([a for a in actions if a["to"] == "grok"])

    def test_builder_is_never_asked_to_review_its_own_pr(self):
        self.assertIsNone(dispatch.next_seat(CLAUDE_BUILT, UNDER, skip=("dot", "grok")))
        actions = dispatch.decide(state([ask("dot", 6)]), NOW, UNDER)
        self.assertTrue(all(a["to"] != "duet" for a in actions))
        self.assertFalse(dispatch.eligible("duet", CLAUDE_BUILT, UNDER))

    def test_same_company_only_when_no_other_can(self):
        # A different Claude seat built it. GPT missed, and Grok is capped, so Claude is last.
        body = "Builder seat: claude-2\nBuilder provider: claude"
        seat = dispatch.next_seat(body, OVER, skip=("dot",))
        self.assertEqual(seat, "duet")
        self.assertIsNone(dispatch.next_seat(CLAUDE_BUILT, OVER, skip=("dot",)))

    def test_final_test_is_asked_without_waiting_for_the_heartbeat(self):
        actions = dispatch.decide(state([]), NOW, UNDER)
        self.assertEqual(actions[0]["why"], "final test")
        self.assertEqual(actions[0]["roles"], ["critic", "shield", "probe"])
        self.assertNotEqual(actions[0]["to"], "duet")

    def test_reroute_keeps_every_role_from_the_ask_line(self):
        three = ask("dot", 6, "critic, shield and probe")
        actions = dispatch.decide(state([three]), NOW, UNDER)
        reroute = [a for a in actions if a["why"] == "5-minute claim timeout"][0]
        self.assertEqual(reroute["roles"], ["critic", "shield", "probe"])
        two = ask("dot", 6, "critic and shield")
        actions = dispatch.decide(state([two]), NOW, UNDER)
        reroute = [a for a in actions if a["why"] == "5-minute claim timeout"][0]
        self.assertEqual(reroute["roles"], ["critic", "shield"])
        tricky = ask("dot", 6, "critic")
        tricky["body"] = tricky["body"].replace("Round 1.", "Round 1. Please probe later.")
        actions = dispatch.decide(state([tricky]), NOW, UNDER)
        reroute = [a for a in actions if a["why"] == "5-minute claim timeout"][0]
        self.assertEqual(reroute["roles"], ["critic"])

    def test_capped_row_wins_over_an_old_low_percent(self):
        board = "| Grok | capped | x | y | z |\n| Grok, weekly, shared plan | 6.3% | later | now |"
        self.assertTrue(dispatch.grok_capped(board))

    def test_a_capped_claude_row_is_not_asked(self):
        board = "| Claude | capped | x | y | z |\n" + UNDER
        self.assertEqual(dispatch.next_seat(GPT_BUILT, board), "grok")
        actions = dispatch.decide(state([], body=GPT_BUILT), NOW, board)
        self.assertEqual(actions[0]["to"], "grok")
        self.assertIsNone(dispatch.next_seat(GPT_BUILT, board, skip=("grok",)))
        self.assertFalse(dispatch.eligible("duet", GPT_BUILT, board))
        grok_built = "Builder seat: grok\nBuilder provider: grok\nRisky: no"
        self.assertEqual(dispatch.next_seat(grok_built, board), "dot")

    def test_outside_pull_request_is_not_asked(self):
        outsider = state([], author_association="NONE")
        self.assertEqual(dispatch.decide(outsider, NOW, UNDER), [])
        fork = state([], head={"sha": HEAD, "repo": {"full_name": "someone/Questing"}})
        self.assertEqual(dispatch.decide(fork, NOW, UNDER), [])

    def test_risky_pr_does_not_fall_back_to_the_builder_company(self):
        body = "Builder seat: claude-2\nBuilder provider: claude\nRisky: yes"
        self.assertIsNone(dispatch.next_seat(body, OVER, skip=("dot",)))

    def test_decide_is_stable_when_run_twice(self):
        board = state([ask("dot", 6)])
        self.assertEqual(dispatch.decide(board, NOW, UNDER), dispatch.decide(board, NOW, UNDER))


class RoleCoverageTests(unittest.TestCase):
    """A seat that took one role never hides the other roles it was asked for."""
    ALL = "critic, shield and probe"

    def asked(self, comments, body=CLAUDE_BUILT, board=UNDER):
        return [(a["to"], a["roles"]) for a in dispatch.decide(state(comments, body=body), NOW, board)]

    def test_the_result_helper_writes_a_result_the_tool_reads(self):
        for role in dispatch.FULL_ROLES:
            self.assertEqual(len(dispatch.pr.results_for([result("dot", role)], role, HEAD)), 1)

    def test_only_the_missing_roles_move_on(self):
        for minutes in (6, 31):
            for done, left in ((result("dot", "critic"), ["shield", "probe"]),
                               (result("dot", "shield"), ["critic", "probe"]),
                               (lease("dot", "critic"), ["shield", "probe"])):
                with self.subTest(minutes=minutes, left=left):
                    self.assertEqual(self.asked([ask("dot", minutes, self.ALL), done]), [("grok", left)])

    def test_nothing_moves_on_before_five_minutes(self):
        self.assertEqual(self.asked([ask("dot", 4, self.ALL), result("dot", "critic")]), [])

    def test_a_role_nobody_was_asked_for_does_not_count_or_get_asked(self):
        self.assertEqual(self.asked([ask("dot", 6, "critic"), result("dot", "shield")]), [("grok", ["critic"])])

    def test_a_fully_covered_ask_is_left_alone(self):
        done = [lease("dot", "critic"), result("dot", "shield"), result("dot", "probe")]
        for minutes in (6, 31):
            self.assertEqual(self.asked([ask("dot", minutes, self.ALL)] + done), [])

    def test_a_second_tick_asks_nobody_again(self):
        first = [ask("dot", 6, self.ALL), result("dot", "critic")]
        self.assertEqual(self.asked(first), [("grok", ["shield", "probe"])])
        for minutes in (1, 6, 31):
            self.assertEqual(self.asked(first + [stand_in("grok", minutes, "shield and probe")]), [])

    def test_a_stand_in_that_starts_one_role_does_not_start_a_loop(self):
        spare = "Builder seat: claude-2\nBuilder provider: claude"
        comments = [ask("dot", 12, self.ALL), stand_in("grok", 6, self.ALL), lease("grok", "critic")]
        self.assertEqual(self.asked(comments, body=spare), [("duet", ["shield", "probe"])])

    def test_the_next_seat_may_already_have_another_role(self):
        comments = [ask("dot", 6, self.ALL), result("grok", "critic")]
        self.assertEqual(self.asked(comments), [("grok", ["shield", "probe"])])

    def test_the_builders_company_does_not_fill_the_other_companys_place(self):
        comments = [ask("dot", 6, "critic"), result("grok", "critic")]
        self.assertEqual(self.asked(comments), [])
        claude = lease("duet", "critic")
        claude["body"] = claude["body"].replace("Seat: duet", "Seat: duet-9")
        self.assertEqual(self.asked([ask("dot", 6, "critic"), claude]), [("grok", ["critic"])])

    def test_two_first_asks_are_two_places_on_a_risky_pr(self):
        risky = "Builder seat: claude-2\nBuilder provider: claude\nRisky: yes"
        one_late = [ask("dot", 6, "critic"), ask("duet", 6, "critic"), result("duet", "critic")]
        self.assertEqual(self.asked(one_late, body=risky), [("grok", ["critic"])])

    def test_one_check_is_enough_when_the_pr_is_not_risky(self):
        self.assertEqual(self.asked([ask("duet", 6, "critic"), result("grok", "critic")], body=GPT_BUILT), [])

    def test_a_failed_role_waits_for_a_new_commit(self):
        comments = [ask("dot", 6, self.ALL), result("dot", "critic", "fail")]
        self.assertEqual(self.asked(comments), [("grok", ["shield", "probe"])])

    def test_no_seat_left_asks_nobody(self):
        self.assertEqual(self.asked([ask("dot", 31, self.ALL), result("dot", "critic")], board=OVER), [])


class FakeGitHub:
    """A fake GitHub for main(). Hands out copies, honors the base filter and records writes. No network."""

    def __init__(self):
        self.pulls = []
        self.closed = []
        self.issues = []
        self.comments = {}
        self.events = {}
        self.files = []  # what every pull request here changes. None is a list that can't be read
        self.job_labels = ["claimed", "orch:grok"]
        self.checks = {"total_count": 2, "check_runs": [
            {"name": "soft-checks", "status": "completed", "conclusion": "success"},
            {"name": "full-checks", "status": "completed", "conclusion": "success"}]}
        self.paused = []
        self.writes = []
        self.fail = None  # a piece of a path that GitHub refuses to read
        self.after_list = None  # runs once, right after the claimed list is read
        self.fail_post = False
        self.fail_label = False
        self.lost = None  # (a piece of a path, the error that breaks the connection there)
        self.calls_left = 5000
        self.reads = []
        self.history = {28: [{"event": "committed", "committer": {"date": ago(600)}}]}
        self.pushes = {"work": [{"timestamp": ago(600)}]}  # by branch, the way GitHub's activity list gives them

    def api(self, method, path, token, body=None):
        if method == "GET" and path != "/rate_limit":  # GitHub doesn't count that one
            self.reads.append(path)
        if self.lost and self.lost[0] in path:
            raise self.lost[1]
        return copy.deepcopy(self.answer(method, path, body))

    def answer(self, method, path, body):
        if method == "POST" and path == "/graphql":
            repo = dispatch.pr.DEFAULT_REPO
            return {"data": {"repository": {"pullRequest": {
                "closingIssuesReferences": {"nodes": [{"number": 389, "repository": {"nameWithOwner": repo}}],
                                            "pageInfo": {"hasNextPage": False}},
                "timelineItems": {"nodes": [], "pageInfo": {"hasNextPage": False}}}}}}
        if path == "/rate_limit":
            return {"resources": {"core": {"remaining": self.calls_left}}}
        if method != "GET":
            if self.fail_label:  # one label only, so another seat's label could still be added
                self.fail_label = False
                raise dispatch.pr.Refused("label failed", status=403)
            self.writes.append((method, path, body))
            return {}
        if self.fail and self.fail in path:
            raise dispatch.pr.Refused("read failed")
        if "labels=pause-all" in path:
            return [{"number": n} for n in self.paused]
        if "/pulls?" in path:
            if "state=closed" in path:
                return self.closed
            if "page=1" not in path.split("per_page=100")[-1]:
                return []
            return [p for p in self.pulls if "base=main" not in path or p["base"]["ref"] == "main"]
        if "/issues?" in path and "labels=claimed" in path:
            listed = copy.deepcopy(self.issues)
            if self.after_list:
                change, self.after_list = self.after_list, None
                change()
            return listed
        if "/activity?" in path:
            branch = path.split("ref=refs%2Fheads%2F")[1]
            return self.pushes.get(branch.split("&")[0], [])[-1:]
        if "/timeline?" in path:
            return self.history.get(int(path.split("/issues/")[1].split("/")[0]), [])
        if "/events?" in path:
            return self.events.get(int(path.split("/issues/")[1].split("/")[0]), [])
        if "/files?" in path:
            return [{"filename": name, "status": "modified"} for name in self.files] if self.files is not None else {}
        if "/pulls/" in path and path.rsplit("/", 1)[-1].isdigit():
            pull = next((p for p in self.pulls if p["number"] == int(path.rsplit("/", 1)[-1])), {})
            head = dict(pull.get("head") or {"sha": HEAD})
            head.setdefault("ref", "work")
            head.setdefault("repo", {"full_name": dispatch.pr.DEFAULT_REPO, "id": 1})
            return dict({"body": None, "draft": False, "merged": False, "title": "A change"}, **pull) | dict(labels=pull.get("labels") or [], changed_files=len(self.files or []), head=head,
                        base=pull.get("base") or {"ref": "main"}, merged_at=None)
        if path.split("?")[0].endswith("/comments") and "/issues/" in path:
            return self.comments.get(int(path.split("/issues/")[1].split("/")[0]), [])
        if path.endswith("/issues/389"):
            return {"number": 389, "body": "", "labels": [{"name": n} for n in self.job_labels],
                    "state": "open", "state_reason": None}
        if "/issues/" in path and path.rsplit("/", 1)[-1].isdigit():
            number = int(path.rsplit("/", 1)[-1])
            return next(item for item in self.issues if item["number"] == number)
        if "/check-runs" in path:
            return self.checks
        if path.endswith("/contents/STATUS.md"):
            return {}
        raise AssertionError(path)

    def age(self, minutes):
        """Let time pass: everything on this GitHub gets this much older."""
        def older(item):
            for key in ("created_at", "updated_at", "submitted_at", "closed_at", "date", "timestamp"):
                if item.get(key):
                    at = dispatch.pr.parse_time(item[key]) - timedelta(minutes=minutes)
                    item[key] = at.strftime("%Y-%m-%dT%H:%M:%SZ")
            for inner in ([item["committer"]] if "committer" in item else []) + item.get("comments", []):
                older(inner)

        for group in [self.pulls, self.closed, self.issues] + [
                g for kind in (self.comments, self.events, self.history, self.pushes) for g in kind.values()]:
            for item in group:
                older(item)

    def comments_for(self, repo, number, token):
        self.reads.append("comments %d" % number)
        return copy.deepcopy(self.comments.get(number, []))

    def post(self, repo, number, token, body):
        if self.fail_post:
            raise dispatch.pr.Refused("post failed")
        self.writes.append(("COMMENT", number, body))
        self.comments.setdefault(number, []).append(
            {"id": 1000 + len(self.writes), "body": body, "created_at": ago(0), "updated_at": ago(0),
             "author_association": "MEMBER"})
        for issue in self.issues:
            if issue["number"] == number:
                issue["updated_at"] = ago(0)
        return {"id": 1000 + len(self.writes)}


class MainTests(unittest.TestCase):
    def setUp(self):
        self.fake = FakeGitHub()
        self.old_api = dispatch.pr.api
        self.old_comments = dispatch.pr.list_comments
        self.old_post = dispatch.pr.post_comment
        self.old_pause = dispatch.pr.pause_all_issues
        self.old_send = dispatch.wake.do_send
        self.sent = []
        self.claimed_by("dot", "gpt")
        dispatch.pr.api = self.fake.api
        dispatch.pr.list_comments = self.fake.comments_for
        dispatch.pr.post_comment = self.fake.post
        dispatch.pr.pause_all_issues = lambda repo, token: list(self.fake.paused)
        dispatch.wake.do_send = lambda args, token: self.sent.append(args) or 0
        os.environ["DISPATCHER_BOT_TOKEN"] = "test-token"
        # The checks that run this file set these two themselves.
        self.old_env = {name: os.environ.pop(name, None) for name in ("GITHUB_EVENT_NAME", "GITHUB_OUTPUT")}

    def tearDown(self):
        for name, value in self.old_env.items():
            os.environ.pop(name, None)
            if value is not None:
                os.environ[name] = value
        os.environ.pop("DISPATCHER_STATE", None)
        dispatch.pr.api = self.old_api
        dispatch.pr.list_comments = self.old_comments
        dispatch.pr.post_comment = self.old_post
        dispatch.pr.pause_all_issues = self.old_pause
        dispatch.wake.do_send = self.old_send
        os.environ.pop("DISPATCHER_BOT_TOKEN", None)

    def claimed_by(self, seat, provider):
        """The claim on job 389. Without one the gate can't say who built its pull request."""
        self.fake.job_labels = ["claimed", "orch:" + seat]
        self.fake.comments[389] = [{"id": 9, "author_association": "MEMBER", "created_at": ago(600), "body":
                                    "[%s] Claimed\nBuilder seat: %s\nBuilder provider: %s\nBuilder model: %s" % (
                                        seat, seat, provider, dispatch.pr.FINAL_MODELS[provider][0])}]

    def pull(self, **extra):
        item = {"number": 28, "body": GPT_BUILT, "draft": False, "state": "open", "title": "A change",
                "created_at": ago(700), "closed_at": None,
                "author_association": "MEMBER", "updated_at": ago(600),
                "head": {"sha": HEAD, "ref": "work", "repo": {"full_name": dispatch.pr.DEFAULT_REPO}},
                "base": {"ref": "main", "repo": {"full_name": dispatch.pr.DEFAULT_REPO}}}
        item.update(extra)
        return item

    def test_main_asks_once_and_a_second_run_posts_nothing_new(self):
        self.fake.pulls = [self.pull()]
        self.fake.comments[28] = []
        self.assertEqual(dispatch.main([]), 0)
        self.assertEqual(len(self.sent), 1)
        self.assertEqual(self.sent[0].roles, ["critic", "shield", "probe"])
        self.assertEqual(self.sent[0].sender, "dispatcher")
        self.fake.comments[28] = [ask(self.sent[0].to, 1, "critic, shield and probe")]
        self.sent.clear()
        self.assertEqual(dispatch.main([]), 0)
        self.assertEqual(self.sent, [])

    def reviewed_before_main_came_in(self, answer):
        """One open PR whose three passes are on an older commit, and what its history says about that commit."""
        old = "e" * 40
        self.fake.pulls = [self.pull()]
        self.fake.comments[28] = [dict(c, body=c["body"].replace(HEAD, old)) for c in
                                  (result("duet", role) for role in dispatch.FULL_ROLES)]
        patch = mock.patch.object(dispatch.pr, "judge_older", return_value={old: answer})
        self.addCleanup(patch.stop)
        return patch.start()

    def test_a_pr_whose_reviews_still_count_after_main_came_in_is_not_asked_again(self):
        self.reviewed_before_main_came_in(("all", ""))
        self.assertEqual(dispatch.main([]), 0)
        self.assertEqual(self.sent, [])

    def test_a_pr_with_a_new_commit_is_asked_again(self):
        self.reviewed_before_main_came_in(("none", "it is a new commit"))
        self.assertEqual(dispatch.main([]), 0)
        self.assertEqual([sent.roles for sent in self.sent], [dispatch.FULL_ROLES])

    def test_nobody_is_asked_while_the_history_cannot_be_read(self):
        self.reviewed_before_main_came_in(("unknown", "git fetch failed"))
        out = io.StringIO()
        with contextlib.redirect_stdout(out):
            self.assertEqual(dispatch.main([]), 0)
        self.assertEqual(self.sent, [])
        self.assertIn("Left PR #28 for later", out.getvalue())

    def test_the_history_is_not_read_for_a_draft_or_before_the_checks_are_green(self):
        judge = self.reviewed_before_main_came_in(("all", ""))
        self.fake.pulls = [self.pull(draft=True)]
        self.assertEqual(dispatch.main([]), 0)
        self.fake.pulls, self.fake.checks = [self.pull()], {"check_runs": []}
        self.assertEqual(dispatch.main([]), 0)
        judge.assert_not_called()
        self.assertEqual(self.sent, [])

    def test_the_history_is_not_read_when_no_ask_could_go_out(self):
        judge = self.reviewed_before_main_came_in(("none", "it is a new commit"))
        self.fake.comments[28].append(dict(ask("duet", 1), created_at=ago(1)))
        self.assertEqual(dispatch.main([]), 0)
        judge.assert_not_called()
        self.assertEqual(self.sent, [])

    def test_main_sends_only_the_missing_roles_and_then_stops(self):
        self.fake.pulls = [self.pull()]
        real = ask("duet", 6, "critic, shield and probe")
        real["created_at"] = ago(6)
        self.fake.comments[28] = [real, result("duet", "critic", model="claude-fable-5-2")]
        old = dispatch.read_status
        dispatch.read_status = lambda token: UNDER
        try:
            dispatch.main([])
            self.assertEqual([(a.to, a.roles) for a in self.sent], [("grok", ["shield", "probe"])])
            args = self.sent.pop()
            self.fake.comments[28].append({"id": 70, "body": wake.build_ask(args), "created_at": ago(1),
                                           "author_association": "MEMBER"})
            dispatch.main([])
            self.assertEqual(self.sent, [])
        finally:
            dispatch.read_status = old

    def test_main_skips_an_outside_author(self):
        self.fake.pulls = [self.pull(author_association="NONE")]
        dispatch.main([])
        self.assertEqual(self.sent, [])

    def test_main_does_not_crash_on_a_bad_check_answer(self):
        self.fake.pulls = [self.pull()]
        self.fake.checks = {}
        self.assertEqual(dispatch.main([]), 0)
        self.assertEqual(self.sent, [])

    def test_pause_all_stops_asks_and_notices(self):
        self.fake.paused = [1]
        self.fake.pulls = [self.pull()]
        self.fake.issues = [{"number": 12, "labels": [{"name": "claimed"}, {"name": "orch:dot"}],
                             "updated_at": stamp(180), "body": ""}]
        dispatch.main([])
        self.assertEqual(self.sent, [])
        self.assertEqual(self.fake.writes, [])

    def test_new_head_uses_the_next_round_and_stops_after_six(self):
        old = ask("duet", 40, "critic, shield and probe")
        old["body"] = old["body"].replace(HEAD, "b" * 40).replace("Round 1.", "Round 2.")
        self.fake.pulls = [self.pull()]
        self.fake.comments[28] = [old]
        dispatch.main([])
        self.assertEqual(self.sent[0].round, 3)
        self.sent.clear()
        old["body"] = old["body"].replace("Round 2.", "Round 6.")
        self.fake.comments[28] = [old]
        dispatch.main([])
        self.assertEqual(self.sent, [])

    def stuck(self, extra=(), **changes):
        """Job 12, claimed by GPT, with nothing on it for 3 hours."""
        self.fake.issues = [dict({"number": 12, "state": "open", "created_at": ago(600), "updated_at": ago(180), "body": "",
                                  "labels": [{"name": n} for n in ["claimed", "orch:dot"] + list(extra)]},
                                 **changes)]

    def push(self, minutes):
        """The team pushes a commit to pull request 28."""
        self.fake.pushes["work"].append({"timestamp": ago(minutes)})
        for pull in self.fake.pulls:
            pull["updated_at"] = ago(minutes)

    def run_main(self):
        """Run once. Returns the jobs that got a notice, and checks that nothing but notices was written."""
        before = copy.deepcopy([i["labels"] for i in self.fake.issues])
        self.fake.writes.clear()
        self.assertEqual(dispatch.main([]), 0)
        self.assertEqual([i["labels"] for i in self.fake.issues], before)
        for write in self.fake.writes:
            self.assertEqual(write[0], "COMMENT", write)
            self.assertTrue(write[2].startswith(dispatch.STUCK_MARK), write)
        return [write[1] for write in self.fake.writes]

    def comment(self, minutes, body="[dot] Check-in: still working", **extra):
        item = {"id": 7, "author_association": "MEMBER", "created_at": ago(minutes), "updated_at": ago(minutes),
                "body": body}
        item.update(extra)
        self.fake.comments.setdefault(12, []).append(item)

    def test_a_stuck_job_is_reported_and_its_claim_is_untouched(self):
        self.stuck()
        self.assertEqual(self.run_main(), [12])
        note = self.fake.writes[0][2]
        self.assertIn("The claim is unchanged", note)
        # The review tools read builder lines and wake asks from comments, so a notice has neither.
        self.assertEqual(dispatch.pr.builder_names(note), dispatch.pr.builder_names(""))
        self.assertNotIn("[wake", note)

    def test_the_script_has_no_way_to_change_a_label(self):
        with open(dispatch.__file__, encoding="utf-8") as source:
            text = source.read()
        for write in ('"DELETE"', '"POST"', '"PATCH"', '"PUT"'):
            self.assertNotIn(write, text)

    def test_a_quiet_spell_is_reported_once(self):
        self.stuck()
        self.assertEqual(self.run_main(), [12])
        self.assertEqual(self.run_main(), [])
        # Three hours after the notice, with nothing new, it still stays quiet.
        self.fake.comments[12][0].update(created_at=ago(180), updated_at=ago(180))
        for seconds in (0, 1):
            self.fake.issues[0]["updated_at"] = ago(180 - seconds / 60.0)
            self.assertEqual(self.run_main(), [])

    def test_new_work_after_a_notice_starts_a_new_spell(self):
        for what in ("comment", "event", "pull"):
            self.fake.comments, self.fake.events, self.fake.pulls = {}, {}, []
            self.stuck(updated_at=ago(400))
            self.comment(400, dispatch.STUCK_MARK + "\nThis job looks stuck.")
            self.assertEqual(self.run_main(), [], what)
            if what == "comment":
                self.comment(150)
            if what == "event":
                self.fake.events[12] = [{"event": "assigned", "created_at": ago(150)}]
                self.fake.issues[0]["updated_at"] = ago(150)
            if what == "pull":
                self.fake.pulls = [self.pull(body="Fixes #12")]
                self.push(150)
            self.assertEqual(self.run_main(), [12], what)
            self.assertEqual(self.run_main(), [], what)

    def test_a_failed_notice_is_posted_by_the_next_run(self):
        self.stuck()
        self.fake.fail_post = True
        self.assertEqual(self.run_main(), [])
        self.fake.fail_post = False
        self.assertEqual(self.run_main(), [12])

    def test_a_job_that_moved_or_waits_on_someone_is_not_reported(self):
        self.stuck(updated_at=ago(110))
        self.fake.events[12] = [{"event": "labeled", "created_at": ago(110)}]
        self.assertEqual(self.run_main(), [])
        self.fake.events = {}
        for label in dispatch.HOLD_LABELS:
            self.stuck([label])
            self.assertEqual(self.run_main(), [], label)
        self.stuck(state="closed")
        self.assertEqual(self.run_main(), [])
        self.stuck(pull_request={"url": "x"})
        self.assertEqual(self.run_main(), [])

    def test_a_fresh_pull_request_into_main_or_a_section_counts_as_work(self):
        for base in ("main", "section/accounts"):
            where = {"ref": base, "repo": {"full_name": dispatch.pr.DEFAULT_REPO}}
            self.stuck()
            self.fake.pulls = [self.pull(body="Fixes #12", base=where, draft=True)]
            self.push(5)
            self.assertEqual(self.run_main(), [], base)
            self.fake.pushes["work"].pop()
            self.assertEqual(self.run_main(), [12], base)
            self.fake.comments = {}

    def test_a_pull_request_that_moves_during_the_run_counts_as_work(self):
        self.stuck()
        self.fake.pulls = [self.pull(body="Fixes #12", draft=True, updated_at=ago(180))]
        self.fake.after_list = lambda: self.push(0)
        self.assertEqual(self.run_main(), [])

    def test_a_pull_request_that_moves_right_after_the_notice_keeps_the_claim(self):
        self.stuck()
        self.fake.pulls = [self.pull(body="Fixes #12", draft=True, updated_at=ago(180))]
        old = self.fake.post

        def post(repo, number, token, body):
            result = old(repo, number, token, body)
            self.push(0)
            return result

        dispatch.pr.post_comment = post
        self.assertEqual(self.run_main(), [12])  # run_main checks that no label changed
        self.assertEqual(self.run_main(), [])

    def test_a_change_during_the_run_stops_the_notice(self):
        def label(name):
            return lambda: self.fake.issues[0]["labels"].append({"name": name})

        changes = {
            "check-in": lambda: self.comment(0),
            "event": lambda: self.fake.events.update({12: [{"event": "assigned", "created_at": ago(0)}]}),
            "closed": lambda: self.fake.issues[0].update(state="closed"),
            "paused": lambda: self.fake.paused.append(9),
            "unclaimed": lambda: self.fake.issues[0].update(labels=[{"name": "ready"}]),
            "person": label("who:human"),
            "evaluation": label("evaluation"),
        }
        for name, change in changes.items():
            self.fake.comments, self.fake.events, self.fake.paused = {}, {}, []
            self.stuck()
            self.fake.after_list = change
            self.fake.writes.clear()
            dispatch.main([])
            self.assertEqual(self.fake.writes, [], name)

    def test_a_pull_request_named_only_in_the_handoff_note_counts(self):
        for line in ("Branch or PR: PR #28, work", "**Branch or PR:** `work`"):
            self.fake.comments = {}
            self.stuck()
            self.comment(170, "Handoff note\n" + line)
            pull = self.pull(body="No job named", draft=True)
            pull["head"]["ref"] = "work"
            self.fake.pulls = [pull]
            self.push(5)
            self.assertEqual(self.run_main(), [], line)

    def test_a_merge_counts_as_work(self):
        self.stuck()
        self.fake.closed = [self.pull(body="Fixes #12", state="closed", updated_at=ago(30), merged_at=ago(30), closed_at=ago(30))]
        self.assertEqual(self.run_main(), [])

    def test_an_edited_handoff_note_counts_as_work(self):
        self.stuck()
        self.comment(170, "Handoff note", updated_at=ago(20))
        self.assertEqual(self.run_main(), [])

    def test_other_jobs_and_outsiders_do_not_count_as_work(self):
        self.stuck()
        self.fake.pulls = [self.pull(body="Fixes #123", draft=True, updated_at=ago(5)),
                           self.pull(body="Fixes #12", draft=True, updated_at=ago(5), author_association="NONE")]
        self.comment(5, "still working", author_association="NONE")
        self.fake.events[12] = [{"event": "subscribed", "created_at": ago(5)}]
        self.assertEqual(self.run_main(), [12])

    def test_a_read_that_fails_reports_nothing(self):
        for path in ("/events?", "/pulls?state=closed", "/pulls?state=open&per_page", "/issues/12", "labels=claimed", "/timeline?", "/activity?"):
            self.fake.comments = {}
            self.fake.pulls = [self.pull(body="Fixes #12", updated_at=ago(180))]
            self.stuck()
            self.fake.fail = path
            self.assertEqual(self.run_main(), [], path)

    def test_a_reported_job_stays_quiet_when_the_notice_is_newer_than_all_work(self):
        """The full check itself says so, also when its quick look could not tell."""
        self.stuck(updated_at=ago(100))
        self.comment(400)
        self.comment(180, dispatch.STUCK_MARK + "\nThis job looks stuck.")
        self.comment(100, "me too", author_association="NONE")
        issue, comments = self.fake.issues[0], self.fake.comments[12]
        now = datetime.now(timezone.utc)
        self.assertFalse(dispatch.nothing_to_report(issue, comments, [], None, now))
        self.assertIsNone(dispatch.stuck_notice(issue, comments, [], [], None, now))
        self.assertEqual(self.run_main(), [])

    def test_outside_comments_never_hold_off_or_repeat_a_notice_over_72_hours(self):
        for every in (0, 60, 180):  # minutes between an outsider's comments. 0 is none
            self.fake.comments = {}
            self.stuck(updated_at=ago(0), created_at=ago(0))
            told = []
            for minute in range(0, 72 * 60, 15):
                if every and minute % every == 0:
                    self.comment(0, "any news?", author_association="NONE")
                    self.fake.issues[0]["updated_at"] = ago(0)
                if minute == 40 * 60:
                    self.comment(0)
                    self.fake.issues[0]["updated_at"] = ago(0)
                if self.run_main():
                    told.append(minute)
                self.fake.age(15)
            self.assertEqual(told, [120, 42 * 60], every)  # once per quiet spell, 2 hours in

    def test_a_pull_request_moves_the_clock_only_with_team_work_over_72_hours(self):
        """An outsider comments on the linked pull request, which moves its updated time. The team pushes once.

        The commit's own date is right, or runs 12 hours or 5 days ahead.
        """
        for every, ahead in [(every, ahead) for every in (0, 60, 180) for ahead in (0, 12 * 60, 120 * 60)]:
            self.fake.comments = {}
            self.stuck(updated_at=ago(0), created_at=ago(0))
            self.fake.pulls = [self.pull(body="Fixes #12", created_at=ago(0), updated_at=ago(0))]
            self.fake.history[28] = [{"event": "committed", "committer": {"date": ago(-ahead)}}]
            self.fake.pushes["work"] = [{"timestamp": ago(0)}]
            told = []
            for minute in range(0, 72 * 60, 15):
                if every and minute % every == 0:
                    self.fake.history[28].append({"event": "commented", "author_association": "NONE",
                                                  "created_at": ago(0), "updated_at": ago(0), "body": "any news?"})
                    self.fake.pulls[0]["updated_at"] = ago(0)
                if minute == 40 * 60:
                    self.push(0)
                if self.run_main():
                    told.append(minute)
                self.fake.age(15)
            self.assertEqual(told, [120, 42 * 60], (every, ahead))

    def test_only_verified_work_on_a_pull_request_counts(self):
        at = ago(5)
        work = [{"event": "commented", "author_association": "MEMBER", "created_at": at, "updated_at": at, "body": "Fixed"},
                {"event": "commented", "author_association": "MEMBER", "created_at": ago(300), "updated_at": at, "body": "Fixed"},
                {"event": "reviewed", "author_association": "COLLABORATOR", "submitted_at": at},
                {"event": "line-commented", "comments": [{"author_association": "MEMBER", "created_at": at}]}]
        work += [{"event": name, "created_at": at} for name in dispatch.WORK_EVENTS]
        other = [{"event": "commented", "author_association": "NONE", "created_at": at, "updated_at": at, "body": "Hi"},
                 {"event": "reviewed", "author_association": "NONE", "submitted_at": at},
                 {"event": "line-commented", "comments": [{"author_association": "NONE", "created_at": at}]},
                 {"event": "committed", "committer": {"date": at}},
                 {"event": "committed", "committer": {"date": ago(-600)}}]
        other += [{"event": name, "created_at": at} for name in
                  ("cross-referenced", "referenced", "mentioned", "subscribed", "renamed", "comment_deleted")]
        for item, told in [(item, []) for item in work] + [(item, [12]) for item in other]:
            self.fake.comments = {}
            self.stuck()
            self.fake.pulls = [self.pull(body="Fixes #12", updated_at=at)]
            self.fake.history[28] = [{"event": "committed", "committer": {"date": ago(600)}}, item]
            self.assertEqual(self.run_main(), told, item)

    def test_an_old_pull_request_does_not_hide_work_on_a_newer_one(self):
        self.stuck()
        self.comment(300)
        self.fake.pulls = [self.pull(number=29, body="Fixes #12", updated_at=ago(500)), self.pull(body="Fixes #12")]
        self.fake.history[29] = [{"event": "committed", "committer": {"date": ago(500)}}]
        self.fake.pulls[0]["head"]["ref"], self.fake.pushes["old"] = "old", [{"timestamp": ago(500)}]
        self.push(5)
        self.fake.pulls[0]["updated_at"] = ago(500)
        self.assertEqual(self.run_main(), [])

    def test_a_commit_dated_in_the_future_never_moves_the_clock(self):
        """The same head, with only an outsider's comment on it. GPT's round 2 case."""
        for told, moved in ((120, 90), (None, 10)):  # a notice 2 hours ago must not repeat. The first one must still go out
            self.fake.comments = {}
            self.stuck(created_at=ago(300))
            if told:
                self.comment(told, dispatch.STUCK_MARK + "\nThis job looks stuck.")
            self.fake.pulls = [self.pull(body="Fixes #12", updated_at=ago(moved))]
            self.fake.history[28] = [{"event": "committed", "committer": {"date": ago(-480)}}]
            self.fake.pushes["work"] = [{"timestamp": ago(240)}]
            self.assertEqual(self.run_main(), [] if told else [12], moved)

    def test_a_late_push_of_an_old_commit_counts_when_it_arrives(self):
        self.stuck()
        self.fake.pulls = [self.pull(body="Fixes #12")]
        self.push(5)
        self.assertEqual(self.run_main(), [])

    def test_a_closed_pull_request_ignores_later_pushes_to_its_branch(self):
        self.stuck()
        self.fake.closed = [self.pull(body="Fixes #12", state="closed", updated_at=ago(3), closed_at=ago(300))]
        self.fake.pushes["work"] = [{"timestamp": ago(5)}]
        self.assertEqual(self.run_main(), [12])

    def test_a_branch_name_with_odd_letters_is_read(self):
        self.stuck()
        pull = self.pull(body="Fixes #12", updated_at=ago(5))
        pull["head"]["ref"] = "a/b&c#1"
        self.fake.pulls, self.fake.pushes = [pull], {"a%2Fb%26c%231": [{"timestamp": ago(5)}]}
        self.assertEqual(self.run_main(), [])
        self.assertTrue([path for path in self.fake.reads if "/activity" in path])

    def test_an_outsider_naming_the_job_is_not_work(self):
        self.stuck(updated_at=ago(5))
        self.fake.events[12] = [{"event": name, "created_at": ago(5)} for name in ("referenced", "renamed", "mentioned")]
        self.assertEqual(self.run_main(), [12])

    def test_an_empty_pull_request_history_is_a_failed_read(self):
        self.stuck()
        self.fake.pulls = [self.pull(body="Fixes #12", updated_at=ago(5))]
        for name in ("history", "pushes"):
            kept = getattr(self.fake, name)
            setattr(self.fake, name, {})
            self.assertEqual(self.run_main(), [], name)
            setattr(self.fake, name, kept)
        self.assertEqual(self.run_main(), [12])

    def test_a_pull_request_history_is_read_only_when_it_could_matter(self):
        def reads():
            self.fake.reads.clear()
            self.run_main()
            return len([path for path in self.fake.reads if "/timeline" in path])

        self.stuck()
        self.fake.pulls = [self.pull(body="Fixes #12", updated_at=ago(180))]
        self.assertEqual(reads(), 1)  # the full read uses the same answer
        self.fake.age(180)
        self.assertEqual(reads(), 0)  # nothing on it is newer than the notice
        self.fake.comments = {}
        self.stuck()
        self.comment(150)
        self.assertEqual(reads(), 0)  # nothing on it is newer than the check-in

    def test_a_reported_or_held_job_skips_the_full_read(self):
        self.stuck()
        self.assertEqual(self.run_main(), [12])
        self.fake.age(180)
        self.fake.reads.clear()
        self.assertEqual(self.run_main(), [])
        self.assertEqual(self.fake.reads.count("comments 12"), 1)
        self.assertFalse([path for path in self.fake.reads if "/events" in path or path.endswith("/issues/12")])
        self.stuck(["review"])
        self.fake.reads.clear()
        self.assertEqual(self.run_main(), [])
        self.assertNotIn("comments 12", self.fake.reads)

    def test_only_the_schedule_looks_for_stuck_jobs(self):
        self.stuck()
        for event in ("issue_comment", "workflow_run", "push"):
            os.environ["GITHUB_EVENT_NAME"] = event
            self.assertEqual(self.run_main(), [], event)
        os.environ["GITHUB_EVENT_NAME"] = "schedule"
        self.assertEqual(self.run_main(), [12])

    def test_a_run_leaves_the_last_calls_of_the_hour_to_others(self):
        self.fake.pulls = [self.pull()]
        self.fake.calls_left = dispatch.CALLS_LEFT_FOR_OTHERS - 1
        self.assertEqual(dispatch.main([]), 0)
        self.assertEqual((self.sent, self.fake.reads), ([], []))
        self.fake.calls_left += 1
        dispatch.main([])
        self.assertEqual(len(self.sent), 1)

    def refuse(self, args, token):
        self.sent.append(args)
        raise dispatch.wake.SeatRefused("not now")

    def test_a_refused_ask_waits_longer_each_time_and_a_change_ends_the_wait(self):
        with tempfile.TemporaryDirectory() as folder:
            os.environ["DISPATCHER_STATE"] = os.path.join(folder, "state.json")
            os.environ["GITHUB_OUTPUT"] = os.path.join(folder, "output")
            self.fake.pulls = [self.pull()]
            real, start = datetime.now(timezone.utc), dispatch.Waits
            tried, clock = [], [0]
            dispatch.wake.do_send = self.refuse
            dispatch.Waits = lambda now: start(real + timedelta(minutes=clock[0]))
            try:
                for clock[0] in range(0, 200, 5):
                    self.sent.clear()
                    dispatch.main([])
                    if self.sent:
                        tried.append(clock[0])
                self.assertEqual(tried, [0, 10, 30, 70, 130, 190])
                with open(os.environ["GITHUB_OUTPUT"], encoding="utf-8") as output:
                    self.assertEqual(output.read(), "changed=true\n" * len(tried))
                changes = (lambda: self.fake.pulls[0].update(body=GPT_BUILT + "\nFixes #389"),
                           lambda: self.fake.pulls[0]["head"].update(sha="b" * 40),
                           lambda: self.fake.checks["check_runs"].append(
                               {"name": "phone", "status": "completed", "conclusion": "failure"}))
                for change in changes:
                    self.sent.clear()
                    dispatch.main([])
                    self.assertEqual(self.sent, [])
                    change()
                    dispatch.main([])
                    self.assertTrue(self.sent)
                # An ask that goes out leaves no wait behind.
                clock[0] += 60
                dispatch.wake.do_send = lambda args, token: 0
                dispatch.main([])
                self.assertEqual(start(real).items, {})
            finally:
                dispatch.Waits = start

    def built_by_claude(self, line="Risky: no", files=("web/app.css",), labels=("claimed", "orch:duet"), named=True):
        """Claude's pull request for job 389. GPT was asked and didn't start, and another Claude session took each role.

        named=False: only the claim on the job says who built it.
        """
        who = "Builder seat: duet\nBuilder provider: claude\nBuilder model: %s" % dispatch.pr.FINAL_MODELS["claude"][0]
        body = "%s\n%s\nFixes #389" % (who if named else "", line)
        self.fake.pulls = [self.pull(body=body)]
        self.fake.files, self.fake.job_labels = files, list(labels)
        self.fake.comments[28] = [ask("dot", 20, "critic, shield and probe")] + [
            dict(lease("duet", role), body=lease("duet", role)["body"].replace("Seat: duet", "Seat: duet-9"))
            for role in dispatch.FULL_ROLES]
        self.fake.comments[389] = [{"id": 9, "author_association": "MEMBER", "created_at": ago(600),
                                    "body": "[duet] Claimed\n" + who}]
        old = dispatch.read_status
        self.addCleanup(setattr, dispatch, "read_status", old)
        dispatch.read_status = lambda token: UNDER

    def gate_reads(self):
        return len([r for r in self.fake.reads if "/files?" in r])

    def test_a_pull_request_the_gate_calls_risky_gets_the_risky_rules(self):
        """The builder's own company can't fill the place, whatever the text says or leaves out. Issue 600."""
        safe, risky = ("web/app.css",), ("web/app.css", "server/src/accounts/session.ts")
        for line in ("Risky: no", ""):
            for files, extra in ((risky, ()), (safe, ("risky",)), (None, ())):
                self.sent.clear()
                self.built_by_claude(line, files, ("claimed", "orch:duet") + extra)
                self.assertEqual(dispatch.main([]), 0)
                self.assertEqual([a.to for a in self.sent], ["grok"], (line, files, extra))
                self.assertIn("This PR is risky", self.sent[0].details)

    def test_nobody_is_asked_while_the_gates_answer_cannot_be_read(self):
        """Only the claim says that Claude built it, and the claim can't be read. Asking Claude would be wrong. Issue 628."""
        for line in ("Risky: no", "Risky: yes"):
            for named in (False, True):
                with self.subTest(line=line, named=named):
                    self.built_by_claude(line, named=named)
                    self.fake.comments[28] = []
                    said = io.StringIO()
                    with mock.patch.object(self.fake, "fail", "/issues/389/comments"), contextlib.redirect_stdout(said):
                        self.assertEqual(dispatch.main([]), 0)
                    self.assertEqual(self.sent, [])
                    self.assertIn("PR #28 was left out of this run, because the review gate's answer", said.getvalue())
                    dispatch.main([])  # it can be read again
                    self.assertEqual([a.to for a in self.sent], ["dot"])
                    self.sent.clear()

    def test_an_unreadable_answer_is_not_read_again_every_run(self):
        """Some reasons last until a person acts, like a job with no claim. A change gets a new look at once."""
        with tempfile.TemporaryDirectory() as folder:
            os.environ["DISPATCHER_STATE"] = os.path.join(folder, "state.json")
            self.built_by_claude()
            claim, self.fake.comments[389], self.fake.comments[28] = self.fake.comments[389], [], []
            for _ in range(3):
                dispatch.main([])
            self.assertEqual((self.sent, self.info_reads()), ([], 1))
            self.fake.comments[389] = claim
            dispatch.main([])
            self.assertEqual(self.sent, [])
            self.fake.pulls[0]["body"] += "\nMore words"
            dispatch.main([])
            self.assertEqual([a.to for a in self.sent], ["dot"])
            self.assertEqual(dispatch.Waits(datetime.now(timezone.utc)).items, {})

    def test_an_answer_in_an_unexpected_shape_leaves_out_only_that_pull_request(self):
        """Every read for pull request 27 goes wrong in turn. 28 is still asked for, and no public text is logged."""
        real_info, real_older, real_comments = dispatch.pr.builder_info, dispatch.pr.read_comments, dispatch.pr.list_comments

        def broken(real, error):
            def read(repo, number, *rest):
                if number == 27:
                    raise error
                return real(repo, number, *rest)
            return read

        ok = self.pull()
        shapes = (TypeError("SECRET"), KeyError("SECRET"), AttributeError("SECRET"), ValueError("SECRET"), IndexError("SECRET"))
        places = [(name, broken(real, error)) for error in shapes for name, real in (
            ("builder_info", real_info), ("read_comments", real_older), ("list_comments", real_comments))]
        for name, read in places:
            with self.subTest(name=name):
                self.fake.pulls = [self.pull(number=27), ok]
                self.sent.clear()
                said = io.StringIO()
                with mock.patch.object(dispatch.pr, name, read), contextlib.redirect_stdout(said):
                    self.assertEqual(dispatch.main([]), 0)
                self.assertEqual([a.pr for a in self.sent], [28])
                self.assertIn("PR #27 was left out of this run", said.getvalue())
                self.assertNotIn("SECRET", said.getvalue())
        for odd in (None, "words", 3, [], self.pull(number=27, head="words"), self.pull(number=27, body=["words"])):
            with self.subTest(odd=odd):
                self.fake.pulls = [odd, ok]
                self.sent.clear()
                with mock.patch.object(self.fake, "answer", self.odd_list(self.fake.answer)):
                    self.assertEqual(dispatch.main([]), 0)
                self.assertEqual([a.pr for a in self.sent], [28])

    def odd_list(self, real):
        """GitHub's answers, with the list of open pull requests exactly as the test wrote it."""
        def answer(method, path, body):
            if "/pulls?" in path and "state=open" in path:
                return self.fake.pulls
            if "/pulls/28" in path:
                pulls, self.fake.pulls = self.fake.pulls, self.fake.pulls[1:]
                try:
                    return real(method, path, body)
                finally:
                    self.fake.pulls = pulls
            return real(method, path, body)
        return answer

    def test_an_ask_that_breaks_after_it_was_posted_goes_to_nobody_else(self):
        """GitHub's answer to the post has an unexpected shape, but the ask is there."""
        def posts_then_breaks(args, token):
            self.really_ask(args, token)
            raise TypeError("SECRET")

        self.fake.pulls = [self.pull()]
        dispatch.wake.do_send = posts_then_breaks
        for _ in range(2):
            self.assertEqual(dispatch.main([]), 0)
            self.assertEqual(len(self.sent), 1)

    def test_an_odd_job_is_left_out_and_the_next_one_is_still_reported(self):
        self.stuck()
        good = self.fake.issues
        self.fake.issues = ["words", None, {"number": 11, "labels": 3}] + good
        self.fake.after_list = lambda: setattr(self.fake, "issues", good)
        self.assertEqual(dispatch.main([]), 0)
        self.assertEqual([number for kind, number, _ in self.fake.writes if kind == "COMMENT"], [12])

    def test_an_odd_answer_about_pause_all_counts_as_paused(self):
        """Everything else is healthy, so an empty list lets the ask and the notice out. Only that may."""
        self.stuck()
        self.real_ask()
        dispatch.pr.pause_all_issues = self.old_pause
        real = self.fake.answer
        odd = ([{}], {}, None, "words", ["words"], [None], [{"number": None}], [{"number": 0}, {}], [{"number": "1"}],
               {"message": "words"}, [{"number": 1}])
        for later in (False, True):  # odd at the start of the run, or only once the ask is being sent
            for answer in odd + ([],):
                with self.subTest(answer=answer, later=later):
                    self.fake.writes, looks = [], []

                    def reply(method, path, body):
                        if "pause-all" not in path:
                            return real(method, path, body)
                        looks.append(path)
                        return [] if later and len(looks) == 1 else answer

                    comments = copy.deepcopy(self.fake.comments)
                    with mock.patch.object(self.fake, "answer", reply):
                        self.assertEqual(dispatch.main([]), 0)
                    self.fake.comments = comments
                    self.assertEqual({w[1] for w in self.fake.writes if w[0] == "COMMENT"}, set() if answer != [] else {12, 28})
                    self.assertEqual(bool(self.fake.writes), answer == [])

    def test_the_answer_is_read_again_right_before_an_ask(self):
        """The kept answer says ordinary. A person's label makes the job risky, and the ask follows the new answer."""
        with tempfile.TemporaryDirectory() as folder:
            os.environ["DISPATCHER_STATE"] = os.path.join(folder, "state.json")
            self.built_by_claude()
            dispatch.main([])
            self.assertEqual((self.sent, self.info_reads()), ([], 1))
            # Those Claude sessions stop. An ordinary pull request would go to the next seat with the ordinary rules.
            self.fake.comments[28] = self.fake.comments[28][:1]
            self.fake.job_labels.append("risky")
            dispatch.main([])
            self.assertEqual((len(self.sent), self.info_reads()), (1, 2))
            self.assertIn("This PR is risky", self.sent[0].details)

    def test_the_ask_follows_a_builder_who_joined_since_the_last_read(self):
        """The kept answer names only Claude, so GPT would be asked first. A new claim says that GPT built a part."""
        with tempfile.TemporaryDirectory() as folder:
            os.environ["DISPATCHER_STATE"] = os.path.join(folder, "state.json")
            self.built_by_claude()
            dispatch.main([])
            self.assertEqual((self.sent, self.info_reads()), ([], 1))
            self.fake.comments[28] = []
            self.fake.comments[389][0]["body"] += "\n\nBuilder seat: dot\nBuilder provider: gpt\nBuilder model: %s" % (
                dispatch.pr.FINAL_MODELS["gpt"][0])
            dispatch.main([])
            self.assertEqual([a.to for a in self.sent], ["grok"])

    def test_a_role_a_person_left_out_stays_theirs_after_the_dispatchers_own_ask(self):
        """A person asked for shield only. Critic was once taken, so the dispatcher asks for it. Probe stays by hand."""
        self.built_by_claude()
        dispatch.wake.do_send = self.really_ask
        self.fake.comments[28] = [ask("dot", 50, "shield"), result("dot", "shield"),
                                  dict(lease("dot", "critic"), created_at=ago(60))]
        self.assertEqual([roles for _, roles in self.run_again()], [["critic"]])
        self.assertEqual(self.run_again(1), [])
        self.fake.comments[28].append(result("grok", "critic"))
        self.assertEqual(self.run_again(6), [])
        self.assertEqual(self.run_again(60), [])

    def test_an_ordinary_pull_request_does_not_get_the_risky_rules(self):
        for line in ("Risky: no", ""):
            self.built_by_claude(line)
            dispatch.main([])
            self.assertEqual(self.sent, [])
        self.fake.comments[28] = []
        dispatch.main([])
        self.assertEqual([a.to for a in self.sent], ["dot"])
        self.assertNotIn("This PR is risky", self.sent[0].details)

    def info_reads(self):
        """How often the gate's answer was read. Each time starts with the claims on the job."""
        return len([r for r in self.fake.reads if "/issues/389/comments" in r or r == "comments 389"])

    def test_the_claim_says_who_built_it_when_the_text_does_not(self):
        """The builder's own company can't fill the place, though the pull request never names it. Issue 600."""
        for line, files in (("", ("tools/dispatcher/dispatch.py",)), ("Risky: no", ("server/src/accounts/session.ts",)),
                            ("Risky: yes", ("web/app.css",))):
            with self.subTest(line=line):
                self.sent.clear()
                self.built_by_claude(line, files, named=False)
                dispatch.main([])
                self.assertEqual([(a.to, a.roles) for a in self.sent], [("grok", dispatch.FULL_ROLES)])
        # With nobody asked yet, the builder is never the one to ask, and its own pass never counts.
        for line in ("Risky: no", "Risky: yes"):
            self.sent.clear()
            self.built_by_claude(line, named=False)
            self.fake.comments[28] = [result("duet", role) for role in dispatch.FULL_ROLES]
            dispatch.main([])
            self.assertEqual([(a.to, a.roles) for a in self.sent], [("dot", dispatch.FULL_ROLES)])

    def test_a_second_builder_that_only_the_claim_names_counts_too(self):
        """Claude and GPT each built a part. Each may check the other's part, and Grok comes first."""
        self.built_by_claude("Risky: yes")
        self.fake.comments[28] = []
        self.fake.comments[389][0]["body"] += "\n\nBuilder seat: dot\nBuilder provider: gpt\nBuilder model: %s" % (
            dispatch.pr.FINAL_MODELS["gpt"][0])
        dispatch.main([])
        self.assertEqual([a.to for a in self.sent], ["grok"])
        self.sent.clear()
        dispatch.read_status = lambda token: OVER
        dispatch.main([])
        self.assertEqual([a.to for a in self.sent], ["duet"])
        self.assertNotIn("did not build", self.sent[0].details)
        self.sent.clear()
        self.fake.comments[28] = [lease("dot", role) for role in dispatch.FULL_ROLES]
        dispatch.main([])
        self.assertEqual(self.sent, [])

    def really_ask(self, args, token):
        """Post the ask the way the wake tool writes it, so the next run can read it."""
        self.sent.append(args)
        self.fake.post(None, 28, token, wake.build_ask(args))
        return 0

    def run_again(self, minutes=0):
        self.sent.clear()
        self.fake.age(minutes)
        dispatch.main([])
        return [(a.to, a.roles) for a in self.sent]

    def test_a_place_that_opens_after_the_first_ask_is_asked_for_once(self):
        """Critic was asked alone, because the builder's company had the others. Then the job turned out to be risky."""
        for minutes in (6, 40):  # those two leases still run, or they ran out
            with self.subTest(minutes=minutes):
                self.built_by_claude()
                dispatch.wake.do_send = self.really_ask
                self.fake.comments[28] = self.fake.comments[28][2:]
                self.assertEqual(self.run_again(), [("dot", ["critic"])])
                self.fake.comments[28].append(result("dot", "critic"))
                self.assertEqual(self.run_again(), [])
                self.fake.job_labels.append("risky")
                self.assertEqual(self.run_again(minutes), [("dot", ["shield", "probe"])])
                self.assertEqual(self.run_again(), [])
                # Nobody starts, so the two move on once. Critic's second place is never asked for.
                self.assertEqual(self.run_again(6), [("grok", ["shield", "probe"])])
                self.assertEqual(self.run_again(1), [])
                self.fake.comments[28] += [lease("grok", "shield"), lease("grok", "probe")]
                self.assertEqual(self.run_again(6), [])

    def turns_risky(self, first):
        """A Claude seat built an ordinary pull request. Another one passed the critic. first holds the asks.

        GPT and Grok were out of usage then. Now they are back, and the job turned out to be risky.
        """
        self.built_by_claude(labels=("claimed", "orch:claude"))
        dispatch.wake.do_send = self.really_ask
        for place in (self.fake.pulls[0], self.fake.comments[389][0]):
            place["body"] = place["body"].replace("Builder seat: duet", "Builder seat: claude").replace(
                "[duet]", "[claude]").replace(dispatch.pr.FINAL_MODELS["claude"][0], "claude-opus-5-6")
        self.fake.comments[28] = first + [result("duet", "critic", model="claude-fable-5-2")] + [
            result("dot", role) for role in ("shield", "probe")]
        self.assertEqual(dispatch.pr.why_not_counted("critic", dispatch.pr.results_for(
            self.fake.comments[28], "critic", HEAD)[0], dispatch.pr.builder_info(dispatch.pr.DEFAULT_REPO, 28, None), False), "")

    def test_an_asked_seat_from_the_builders_company_stops_filling_the_place_once_it_is_risky(self):
        """The first place needs another company. One is asked for it, and the second place stays by hand."""
        for asked_first in (dict(ask("duet", 6), created_at=ago(6)), dict(stand_in("duet", 6, "critic"), created_at=ago(6))):
            with self.subTest(stand_in=dispatch.stands_in(asked_first["body"])):
                self.turns_risky([asked_first])
                self.assertEqual(self.run_again(), [])  # an ordinary one needs one check
                self.fake.job_labels.append("risky")
                self.assertEqual(self.run_again(), [("dot", ["critic"])])
                self.assertNotIn(dispatch.CLAIM_WHY, self.sent[0].details)  # nobody was late
                self.assertEqual(self.run_again(1), [])
                self.assertEqual(self.run_again(6), [("grok", ["critic"])])
                self.assertEqual(self.run_again(1), [])
                self.fake.comments[28].append(lease("grok", "critic"))
                self.assertEqual(self.run_again(6), [])

    def test_the_second_place_may_be_the_builders_company(self):
        """GPT has the first place. A person asked Claude for the second one, and Claude took it. Nobody else is asked."""
        self.turns_risky([dict(ask("dot", 9), created_at=ago(9)), dict(ask("duet", 6), created_at=ago(6))])
        self.fake.job_labels.append("risky")
        self.fake.comments[28].append(lease("dot", "critic"))
        self.assertEqual(self.run_again(), [])

    def test_an_answer_with_no_risk_in_it_never_holds_an_ask_back(self):
        with tempfile.TemporaryDirectory() as folder:
            os.environ["DISPATCHER_STATE"] = path = os.path.join(folder, "state.json")
            self.built_by_claude()
            dispatch.main([])
            with open(path, encoding="utf-8") as source:
                stored = json.load(source)
            self.assertIs(stored["28 gate"]["who"][3], False)
            stored["28 gate"]["who"][3] = None
            with open(path, "w", encoding="utf-8") as target:
                json.dump(stored, target)
            self.fake.files = ("tools/dispatcher/dispatch.py",)
            dispatch.main([])
            self.assertEqual([a.to for a in self.sent], ["grok"])

    def test_a_refusal_never_repeats_public_text_in_the_log(self):
        """A claim can hold any text, and an error can quote it."""
        def refuse(*args, **kwargs):
            raise dispatch.pr.Refused("bad model: SECRET-WORDS")

        out = io.StringIO()
        with contextlib.redirect_stdout(out):
            self.built_by_claude()
            self.fake.comments[28] = []
            dispatch.wake.do_send = refuse
            dispatch.main([])
            with mock.patch.object(dispatch.pr, "builder_info", refuse):
                dispatch.main([])
            with mock.patch.object(dispatch.pr, "read_comments", refuse):
                dispatch.main([])
            with mock.patch.object(dispatch, "pages", refuse):
                dispatch.main([])
                dispatch.report_stuck(dispatch.pr.DEFAULT_REPO, "t")
        self.assertIn("answer could not be read", out.getvalue())
        self.assertIn("was not asked", out.getvalue())
        self.assertIn("left out of this run", out.getvalue())
        self.assertNotIn("SECRET-WORDS", out.getvalue())
        self.assertIn("403", dispatch.why_refused(dispatch.pr.Refused("SECRET-WORDS", status=403)))

    def test_a_lease_that_ran_out_opens_the_place_on_an_ordinary_pull_request_too(self):
        self.built_by_claude()
        dispatch.wake.do_send = self.really_ask
        self.fake.comments[28] = self.fake.comments[28][2:]
        self.assertEqual(self.run_again(), [("dot", ["critic"])])
        self.fake.comments[28].append(result("dot", "critic"))
        self.assertEqual(self.run_again(20), [])
        self.assertEqual(self.run_again(20), [("dot", ["shield", "probe"])])

    def test_a_newly_open_place_and_a_late_one_go_out_as_two_asks(self):
        """One ask for both would make the new place look like a stand-in's, and nobody would be asked after it."""
        late = dict(ask("dot", 6, "critic"), created_at=ago(6))
        gone = dict(lease("dot", "shield"), created_at=ago(60))
        now = datetime.now(timezone.utc)
        actions = dispatch.decide(state([late, gone]), now, UNDER)
        self.assertEqual([(a["roles"], a["why"]) for a in actions],
                         [(["critic"], dispatch.CLAIM_WHY), (["shield"], "final test")])

    def test_covered_roles_cost_one_look_at_the_gate_and_a_fresh_ask_costs_none(self):
        with tempfile.TemporaryDirectory() as folder:
            os.environ["DISPATCHER_STATE"] = os.path.join(folder, "state.json")
            for line in ("Risky: yes", "Risky: no"):
                self.fake.reads.clear()
                self.built_by_claude(line)
                self.fake.comments[28] = [dict(ask("dot", 1, "critic, shield and probe"), created_at=ago(1))]
                dispatch.main([])
                self.assertEqual((self.sent, self.info_reads()), ([], 0))
                self.fake.comments[28] = [ask("dot", 20, "critic, shield and probe")] + [
                    lease("grok", role) for role in dispatch.FULL_ROLES]
                for _ in range(3):
                    dispatch.main([])
                self.assertEqual((self.sent, self.info_reads()), ([], 1))
                self.assertEqual(len([r for r in self.fake.reads if "/check-runs" in r]), 1)

    def test_a_kept_answer_comes_back_whole_and_a_broken_one_is_left_out(self):
        who = dispatch.pr.Builders(({"duet"}, {"claude"}, "linked issue claim", None, {"m"}))
        who.proven = frozenset({"claude"})
        back = dispatch.unpacked(dispatch.packed(who))
        self.assertEqual((tuple(back), back.proven), (({"duet"}, {"claude"}, "linked issue claim", False, {"m"}), who.proven))
        plain = ({"duet"}, set(), "", True, set())
        self.assertEqual(dispatch.unpacked(dispatch.packed(plain)), plain)
        with tempfile.TemporaryDirectory() as folder:
            os.environ["DISPATCHER_STATE"] = path = os.path.join(folder, "state.json")
            good = [["duet"], ["claude"], "PR body", True, ["m"], ["claude"]]
            wrong = [(place, value) for place in range(6) for value in (0, 1, "a", {}, {"a": 1}, [1], [None], [["a"]])
                     if (place, value) not in ((2, "a"),)] + [(place, None) for place in range(5)] + [
                         (2, []), (3, []), (3, "false")] + [(place, True) for place in (0, 1, 2, 4, 5)]
            for broken in [3, None, "abcdef", [], good[:5], good + [1]] + [
                    good[:place] + [value] + good[place + 1:] for place, value in wrong]:
                with open(path, "w", encoding="utf-8") as target:
                    json.dump({"28 gate": {"at": ago(1), "tries": 1, "mark": "x", "who": broken}}, target)
                self.assertEqual(dispatch.Waits(datetime.now(timezone.utc)).items, {}, broken)

    def test_the_gates_answer_is_kept_for_a_while_and_never_holds_an_ask_back(self):
        with tempfile.TemporaryDirectory() as folder:
            os.environ["DISPATCHER_STATE"] = os.path.join(folder, "state.json")
            self.built_by_claude()
            for _ in range(3):
                dispatch.main([])
            self.assertEqual((self.sent, self.gate_reads()), ([], 1))
            # A change to the pull request gets a new look.
            self.fake.files = ("server/src/accounts/session.ts",)
            self.fake.pulls[0]["body"] += "\nMore words"
            dispatch.main([])
            self.assertEqual([a.to for a in self.sent], ["grok"])
            # With an ordinary answer kept, a place that is really open is still asked for.
            self.sent.clear()
            self.built_by_claude()
            dispatch.main([])
            self.fake.comments[28] = self.fake.comments[28][:1]
            dispatch.main([])
            self.assertEqual([a.to for a in self.sent], ["grok"])

    def test_a_broken_or_missing_wait_file_never_stops_an_ask(self):
        with tempfile.TemporaryDirectory() as folder:
            os.environ["DISPATCHER_STATE"] = path = os.path.join(folder, "state.json")
            self.fake.pulls = [self.pull()]
            late = '{"28 critic+shield+probe": {"at": "2999-01-01T00:00:00Z", "tries": 9, "mark": "x"}}'
            huge = '{"28 critic+shield+probe": {"at": "%s", "tries": 1e400, "mark": "x"}}' % ago(1)
            deep = "[" * 100000 + "]" * 100000
            for text in (None, "", "[]", "{", '{"28 critic+shield+probe": 3}', late, huge, deep):
                if text is not None:
                    with open(path, "w", encoding="utf-8") as target:
                        target.write(text)
                self.sent.clear()
                self.assertEqual(dispatch.main([]), 0)
                self.assertEqual(len(self.sent), 1, str(text)[:80])

    def test_a_half_posted_ask_counts_as_sent(self):
        """Claude's ask goes out as a comment first. When its label then fails, nobody else is asked."""
        self.real_ask()
        self.fake.fail_label = True
        old, dispatch.read_status = dispatch.read_status, lambda token: UNDER
        try:
            for _ in range(2):  # the second run sees the comment and waits for the 5 minutes
                dispatch.main([])
                self.assertEqual([w[2].split("]")[0] for w in self.fake.writes if w[0] == "COMMENT"], ["[wake duet"])
        finally:
            dispatch.read_status = old

    def test_a_refused_ask_that_posted_nothing_goes_to_the_next_seat(self):
        self.fake.pulls = [self.pull(body="Builder seat: grok\nBuilder provider: grok\nBuilder model: grok-4.7")]
        self.claimed_by("grok", "grok")
        self.fake.comments[28] = [ask("duet", 20, "compliance")]  # an older ask is not this one
        dispatch.wake.do_send = self.refuse
        old, dispatch.decide = dispatch.decide, lambda *_: [
            {"kind": "ask", "to": "duet", "roles": ["critic"], "round": 1, "why": "final test", "skip": ()}]
        try:
            dispatch.main([])
            self.assertEqual([a.to for a in self.sent], ["duet", "dot"])
            # When GitHub can't say whether the ask is there, no second seat is asked.
            self.sent.clear()

            def fails_after_the_ask(repo, number, token):
                if self.sent:
                    raise dispatch.pr.Refused("read failed")
                return self.fake.comments_for(repo, number, token)

            dispatch.pr.list_comments = fails_after_the_ask
            dispatch.main([])
            self.assertEqual([a.to for a in self.sent], ["duet"])
        finally:
            dispatch.decide = old

    def test_a_read_that_goes_wrong_during_an_ask_ends_the_asks_for_that_pull_request_only(self):
        """The job reads fine at first and not inside the send. Nobody is asked for 28, and 29 still gets its ask."""
        self.real_ask()
        self.fake.pulls.append(dict(self.fake.pulls[0], number=29))
        self.fake.comments[29], self.fake.history[29] = [], self.fake.history[28]
        old = dispatch.read_status
        self.addCleanup(setattr, dispatch, "read_status", old)
        dispatch.read_status = lambda token: UNDER
        real, before = self.fake.answer, copy.deepcopy(self.fake.comments)
        real_send, sending = dispatch.wake.do_send, []

        def send(args, token):
            sending.append(args.pr)
            try:
                return real_send(args, token)
            finally:
                sending.append(None)

        dispatch.wake.do_send = send
        for odd in ("words", None, [], 3, dispatch.pr.Refused("read failed"), dispatch.pr.Refused("gone", status=502)):
            with self.subTest(odd=odd):
                self.fake.comments, self.fake.writes = copy.deepcopy(before), []
                sending.clear()

                def reply(method, path, body):
                    if path.endswith("/issues/389") and sending and sending[-1] == 28:
                        if isinstance(odd, Exception):
                            raise odd
                        return odd
                    return real(method, path, body)

                with mock.patch.object(self.fake, "answer", reply):
                    self.assertEqual(dispatch.main([]), 0)
                self.assertEqual([n for n in sending if n], [28, 29])
                self.assertEqual([w[1] for w in self.fake.writes if w[0] == "COMMENT"], [29])
                self.assertFalse([w for w in self.fake.writes if w[0] != "COMMENT" and "/issues/28/" in w[1]])

    def two_asks(self):
        """Pull requests 28 and 29 are both due an ask, with the real wake tool."""
        self.real_ask()
        self.fake.pulls.append(dict(copy.deepcopy(self.fake.pulls[0]), number=29))
        self.fake.comments[29], self.fake.history[29] = [], self.fake.history[28]
        self.old_read_status = dispatch.read_status
        self.addCleanup(setattr, dispatch, "read_status", self.old_read_status)
        dispatch.read_status = lambda token: UNDER

    def run_with(self, change):
        """One run where change(path, answer) edits what GitHub says. Returns what was written on each item, and the log."""
        real, said, comments = self.fake.answer, io.StringIO(), copy.deepcopy(self.fake.comments)
        self.fake.writes = []

        def reply(method, path, body):
            answer = copy.deepcopy(real(method, path, body))
            return change(path, answer) if method == "GET" else answer

        with mock.patch.object(self.fake, "answer", reply), contextlib.redirect_stdout(said), \
                mock.patch.object(dispatch.pr, "list_comments", self.old_comments):  # the real one, which checks its answer
            self.assertEqual(dispatch.main([]), 0)
        self.fake.comments = comments
        wrote = {int(w[1]) if w[0] == "COMMENT" else int(w[1].split("/issues/")[1].split("/")[0]) for w in self.fake.writes}
        return wrote, said.getvalue()

    def test_a_pull_request_with_a_piece_missing_or_odd_gets_no_ask(self):
        """In the list, and in each fresh read of it. 29 is healthy and still gets its ask."""
        self.two_asks()
        gone = object()
        both = [("draft", odd) for odd in (gone, None, 0, 1, "", "false", [])] + [("body", gone), ("body", 0), ("body", ["Risky: yes"])]
        listed = both + [(key, odd) for key in ("head", "base", "state", "author_association") for odd in (gone, None, "words", 0, {})
                         if not (key in ("state", "author_association") and odd == "words")]
        fresh = both + [("labels", odd) for odd in (gone, None, {}, "words", ["words"], [{}], [{"name": "risky "}])] + [
            ("merged", odd) for odd in (gone, None, 0, "")]
        cases = [("list", None, *case) for case in listed] + [("fresh", nth, *case) for case in fresh for nth in (None, 1)]
        cases += [("fresh", nth, "draft", gone) for nth in (2, 3)]
        for where, nth, key, odd in cases:
            with self.subTest(where=where, nth=nth, key=key, odd="missing" if odd is gone else odd):
                sending, reads = [], []
                real_send = dispatch.wake.do_send

                def send(args, token):
                    sending.append(args.pr)
                    return real_send(args, token)

                def change(path, answer):
                    pull = None
                    if where == "list" and "/pulls?state=open&base=main" in path:
                        pull = next((p for p in answer if p["number"] == 28), None)
                    elif where == "fresh" and path.endswith("/pulls/28") and sending[-1:] == [28]:
                        reads.append(path)
                        pull = answer if nth is None or len(reads) == nth else None
                    if pull is not None:
                        if odd is gone:
                            del pull[key]
                        else:
                            pull[key] = odd
                    return answer

                with mock.patch.object(dispatch.wake, "do_send", send):
                    wrote, said = self.run_with(change)
                if nth is None or nth == 1 and key in ("draft", "labels"):
                    self.assertEqual(wrote, {29}, said)
                    self.assertEqual(sending, [29] if where == "list" else [28, 29])
                else:  # another reader of the same pull request doesn't use this piece
                    self.assertIn(29, wrote)

    def test_a_job_with_a_piece_missing_or_odd_gets_no_ask_for_its_pull_request(self):
        """28 and 29 are for the same job, and only the reads for 28 are odd. The job says who built it and if it is risky."""
        self.two_asks()
        gone = object()
        claim = [{"name": n} for n in self.fake.job_labels]
        fine = [("labels", claim + more) for more in ([], [{"name": "risky"}], ["risky"], [{"name": "orch:duet"}], ["orch:duet"])]
        fine += [("labels", self.fake.job_labels), ("state_reason", "reopened"), ("body", None), ("parent_issue_url", None)]
        odd_names = ("risky ", " risky", "risky\n", "risky\u200b", "orch:duet ", "", " ", None, 0, True)
        odd = [("labels", claim + [as_item(n)]) for n in odd_names for as_item in (lambda n: n, lambda n: {"name": n})]
        odd += [("labels", bad) for bad in (gone, None, {}, "risky", claim + [{}], claim + [["risky"]])]
        odd += [(key, bad) for key in ("state", "state_reason", "body", "number") for bad in (gone, 0, "Open ", ["x"])
                if (key, bad) != ("body", "Open ")] + [("parent_issue_url", "words"), ("pull_request", None)]
        real_send = dispatch.wake.do_send
        for key, value, step in [(k, v, "gate") for k, v in fine + odd] + [(k, v, "send") for k, v in fine[:1] + odd]:
            with self.subTest(key=key, value="missing" if value is gone else value, step=step):
                handled, sending = [None], []

                def send(args, token):
                    sending.append(args.pr)
                    return real_send(args, token)

                def change(path, answer):
                    if path.endswith(("/pulls/28", "/pulls/29")):
                        handled[0] = path[-2:]
                    if path.endswith("/issues/389") and handled[0] == "28" and (step == "gate" or sending[-1:] == [28]):
                        if value is gone:
                            del answer[key]
                        else:
                            answer[key] = value
                    return answer

                with mock.patch.object(dispatch.wake, "do_send", send):
                    wrote, said = self.run_with(change)
                self.assertEqual(wrote, {28, 29} if (key, value) in fine else {29}, said)

    def linked_over_rest(self, section=False):
        """GraphQL is refused, so links are read the other way. 28 has another job, #13, that Claude's seat did: it mentions 28,
        or it is a finished part of the section that 28 brings into main. 29 has no such job."""
        self.two_asks()
        repo, real = dispatch.pr.DEFAULT_REPO, self.fake.answer
        if section:
            self.fake.pulls[0]["head"]["ref"] = "section/x"
            self.fake.pushes["section/x"] = self.fake.pushes["work"]
        else:
            self.fake.history = dict(self.fake.history)
            self.fake.history[28] = self.fake.history[28] + [{"event": "cross-referenced", "created_at": ago(600), "source": {
                "type": "issue", "issue": {"number": 13, "body": None, "repository": {"full_name": repo}}}}]
        self.fake.comments[13] = [dict(self.fake.comments[389][0], body="Builder seat: duet\nBuilder provider: claude\nBuilder model: %s"
                                       % dispatch.pr.FINAL_MODELS["claude"][0])]
        done = {"number": 13, "state": "closed", "state_reason": "completed", "labels": [], "body": None}

        def answer(method, path, body):
            if path == "/graphql":
                raise dispatch.pr.Refused("GitHub answered 403 on POST /graphql.", status=403)
            if "/sub_issues?" in path:
                return [dict(done, repository_url="https://api.github.com/repos/" + repo)] if "/389/" in path else []
            return done if path.endswith("/issues/13") else real(method, path, body)
        self.fake.answer = answer

    def who_is_asked(self, change, step):
        """What was written, and the seats that 28's ask names. The change is in the gate's read, the send's, or both."""
        real_send, sending, seats = dispatch.wake.do_send, [], []

        def send(args, token):
            sending.append(args.pr)
            if args.pr == 28:
                seats.append(args.to)
            return real_send(args, token)

        def edit(path, answer):
            return change(path, answer) if step in ("both", "send" if sending[-1:] == [28] else "gate") else answer
        with mock.patch.object(dispatch.wake, "do_send", send):
            wrote, said = self.run_with(edit)
        return wrote, seats, said

    def test_an_odd_mark_never_hides_the_job_that_mentions_the_pull_request(self):
        self.linked_over_rest()
        mark = {"url": "https://api.github.com/repos/%s/pulls/13" % dispatch.pr.DEFAULT_REPO}
        gone = object()
        for step in ("both", "gate", "send"):
            for value, wanted in [(gone, {28, 29}), (mark, {28, 29})] + [(odd, {29}) for odd in (
                    None, False, True, 0, "", "words", [], {}, {"url": "words"}, {"url": mark["url"] + "?"}, {"url": mark["url"] + "4"})]:
                if 28 in wanted and step != "both":
                    continue
                with self.subTest(step=step, value="missing" if value is gone else value):
                    def change(path, answer):
                        if "/issues/28/timeline?" in path and value is not gone:
                            answer[-1]["source"]["issue"]["pull_request"] = value
                        return answer
                    wrote, seats, said = self.who_is_asked(change, step)
                    self.assertEqual(wrote, wanted, said)
                    if 28 in wanted:  # Claude's seat did #13, so it is asked only when that is another pull request
                        self.assertEqual(seats, ["dot"] if value is gone else ["duet"])

    def test_an_odd_address_never_hides_a_finished_part_of_the_section(self):
        self.linked_over_rest(section=True)
        ours = "https://api.github.com/repos/" + dispatch.pr.DEFAULT_REPO
        for step in ("both", "gate", "send"):
            for url, wanted in [(ours, {28, 29}), ("https://api.github.com/repos/someone/else", {28, 29})] + [
                    (ours + more, {29}) for more in ("?", "#", " ", "/", "?a=b", "%20")]:
                if 28 in wanted and step != "both":
                    continue
                with self.subTest(step=step, url=url):
                    def change(path, answer):
                        for sub in answer if "/sub_issues?" in path else []:
                            sub["repository_url"] = url
                        return answer
                    wrote, seats, said = self.who_is_asked(change, step)
                    self.assertEqual(wrote, wanted, said)
                    if 28 in wanted:
                        self.assertEqual(seats, ["dot"] if url == ours else ["duet"])

    def test_a_label_of_the_job_counts_in_either_form(self):
        self.two_asks()
        self.fake.pulls[0]["body"] = self.fake.pulls[0]["body"].replace("Risky: yes", "Risky: no")
        for name, risky, seats in (("risky", True, {"grok"}), ("orch:duet", False, {"grok", "duet"})):
            for item in (name, {"name": name}):
                with self.subTest(item=item):
                    real = self.fake.answer

                    def answer(method, path, body):
                        got = real(method, path, body)
                        return dict(got, labels=got["labels"] + [item]) if path.endswith("/issues/389") else got
                    with mock.patch.object(self.fake, "answer", answer):
                        who = dispatch.gate_answer(dispatch.pr.DEFAULT_REPO, 28, "t")
                    self.assertEqual((who[3], set(who[0])), (risky, seats))

    def test_changed_files_that_cannot_be_read_count_as_risky(self):
        """A risky file, or a moved one that was risky before, must not look like an ordinary one."""
        self.two_asks()
        self.fake.pulls[0]["body"] = self.fake.pulls[0]["body"].replace("Risky: yes", "Risky: no")
        self.fake.files = ["docs/a.md"]
        fine = {"filename": "docs/a.md", "status": "modified"}
        moved = {"filename": "docs/a.md", "status": "renamed", "previous_filename": "docs/b.md"}
        cases = [(fine, True), (moved, True)]
        cases += [(dict(fine, filename=bad), False) for bad in (None, "", " ", 0, ["supabase/a.sql"])]
        cases += [(dict(fine, status=bad), False) for bad in (None, 0, "renamed ", "", "rename", "move", "renamed", "copied")]
        cases += [(dict(moved, previous_filename=bad), False) for bad in (None, "", 0)]
        cases += [({k: v for k, v in moved.items() if k != key}, False) for key in moved]
        for item, good in cases:
            with self.subTest(item=item):
                real = self.fake.answer

                def answer(method, path, body):
                    return [item] if "/files" in path else real(method, path, body)
                with mock.patch.object(self.fake, "answer", answer):
                    self.assertEqual(dispatch.gate_answer(dispatch.pr.DEFAULT_REPO, 28, "t")[3], not good)
        real = self.fake.answer
        for total, risky in ((1, False), (-1, True), (0, True), (2, True), (None, True), (True, True), ("1", True)):
            with self.subTest(total=total):
                def counted(method, path, body):
                    answer = real(method, path, body)
                    return dict(answer, changed_files=total) if path.endswith("/pulls/28") else answer
                with mock.patch.object(self.fake, "answer", counted):
                    self.assertEqual(dispatch.gate_answer(dispatch.pr.DEFAULT_REPO, 28, "t")[3], risky)

    def test_a_number_that_cannot_be_used_never_reaches_the_log(self):
        """In the list of pull requests, and in the list of claimed jobs. The next one is handled as always."""
        self.two_asks()
        secret = "sentinel-7f3a"
        for odd in (secret, {"n": secret}, [secret], None, True, 0, -5, 28.0, "28"):
            with self.subTest(odd=odd):
                def change(path, answer):
                    if "/pulls?state=open&base=main" in path and answer:
                        answer[0]["number"] = odd
                    return answer
                wrote, said = self.run_with(change)
                self.assertEqual(wrote, {29}, said)
                self.assertIn("PR with an unreadable number was left out of this run", said)
                self.assertNotIn(secret, said)
                self.assertNotIn("#%s" % odd, said)
        self.stuck()
        self.fake.pulls = []
        self.fake.issues.append(dict(self.fake.issues[0], number=13))
        for odd in (secret, {"n": secret}, [secret], None, True, 0, -5, 12.0, "12"):
            for path_part in ("/issues?state=open&labels=claimed", "/issues/12"):
                with self.subTest(job=odd, path_part=path_part):
                    def change(path, answer):
                        if path_part in path and (path.endswith("/issues/12") or "?" in path_part):
                            (answer[0] if isinstance(answer, list) else answer)["number"] = odd
                        return answer
                    wrote, said = self.run_with(change)
                    self.assertEqual(wrote, {13}, said)
                    self.assertIn("Left issue %s unreported" % ("with an unreadable number" if "?" in path_part else "#12"), said)
                    self.assertNotIn(secret, said)

    def test_no_notice_goes_out_while_a_piece_of_the_job_or_its_work_cannot_be_read(self):
        self.stuck()
        self.fake.pulls = [self.pull(body="Fixes #12", draft=True, updated_at=ago(180))]
        self.fake.events[12] = [{"event": "labeled", "created_at": ago(300)}]
        self.comment(300)
        self.assertEqual(self.run_with(lambda path, answer: answer)[0], {12})
        gone, secret = object(), "sentinel-7f3a"
        jobs, job, pulls = "/issues?state=open&labels=claimed", "/issues/12", "/pulls?state=open&per_page"
        cases = [(path, "labels", odd) for path in (jobs, job) for odd in (gone, None, {}, "words", [{}], [None], ["claimed", 3])]
        cases += [(path, "state", gone) for path in (jobs, job)] + [(jobs, "pull_request", None), (job, "pull_request", secret)]
        cases += [(pulls, key, odd) for key in ("number", "updated_at", "author_association", "head", "draft", "body") for odd in (gone, 0)]
        cases += [(pulls, "number", secret), (pulls, "updated_at", secret)]
        cases += [("/issues/12/events", key, odd) for key in ("event", "created_at") for odd in (gone, None, 0)]
        cases += [("/issues/12/comments", key, odd) for key in ("author_association", "body", "created_at", "updated_at") for odd in (gone, None)]
        cases += [("/issues/28/timeline", "event", odd) for odd in (gone, None)]
        for where, key, odd in cases:
            with self.subTest(where=where, key=key, odd="missing" if odd is gone else odd):
                def change(path, answer):
                    if where in path and (where != job or path.endswith(job)):
                        item = answer[0] if isinstance(answer, list) else answer
                        if odd is gone:
                            del item[key]
                        else:
                            item[key] = odd
                    return answer
                wrote, said = self.run_with(change)
                self.assertEqual(wrote, set(), said)
                self.assertIn("unreported", said)
                self.assertNotIn(secret, said)
        for where in (jobs, pulls, "/issues/12/events"):
            with self.subTest(where=where, answer="nothing"):
                self.assertEqual(self.run_with(lambda path, answer: None if where in path else answer)[0], set())

    # Every kind of odd value. A field takes the ones that are odd for it: gone means the field is missing.
    GONE = object()
    ODD_NUMBERS = (GONE, None, 0, -1, True, "28", 28.0, [28])
    ODD_TIMES = (GONE, None, "", 0, [], "sentinel-7f3a", "2026-12-30", "2026-13-45T99:00:00Z")
    ODD_NAMES = (GONE, None, "", 0, [], {}, " ")
    ODD_ASSOCIATIONS = (GONE, None, "", 0, [], {}, "sentinel-7f3a")

    def broken(self, item, path, odd):
        """Change one field of an answer. The path names it, such as head.repo.full_name or comments.0.created_at."""
        *way, last = [int(step) if step.isdigit() else step for step in path.split(".")]
        for step in way:
            item = item[step]
        if odd is self.GONE:
            del item[last]
        else:
            item[last] = odd

    def test_every_field_an_ask_depends_on_is_checked_one_at_a_time(self):
        """Pull request 28 gets no comment and no label while one field can't be read. 29 is healthy and gets both."""
        self.two_asks()
        note = ask("grok", 1, "critic")
        listed = {"created_at": self.ODD_TIMES, "updated_at": self.ODD_TIMES, "author_association": self.ODD_ASSOCIATIONS,
                  "title": (self.GONE, None, 0, []), "head.sha": self.ODD_NAMES + ("abc",), "head.ref": self.ODD_NAMES,
                  "head.repo": (self.GONE, 0, "words", {}), "head.repo.full_name": self.ODD_NAMES, "base.ref": self.ODD_NAMES,
                  "base.repo": (self.GONE, None, {}), "base.repo.full_name": self.ODD_NAMES, "closed_at": (self.GONE, "", 0)}
        fresh = {"number": self.ODD_NUMBERS + (29,), "title": (self.GONE, None, 0), "head.sha": self.ODD_NAMES + ("abc",),
                 "head.ref": self.ODD_NAMES, "base.ref": self.ODD_NAMES, "state": (self.GONE, None, "", 0, "words"),
                 "merged_at": (self.GONE, "", 0, "words")}
        comment = {"id": self.ODD_NUMBERS[:-3], "created_at": self.ODD_TIMES, "author_association": self.ODD_ASSOCIATIONS,
                   "body": (self.GONE, None, 0, [])}
        for where, fields in (("list", listed), ("/pulls/28", fresh), ("/issues/28/comments", comment)):
            for key, odds in fields.items():
                for odd in odds:
                    with self.subTest(where=where, key=key, odd="missing" if odd is self.GONE else odd):
                        self.fake.comments[28] = [dict(note)] if "comments" in where else []

                        def change(path, answer):
                            if where == "list" and "/pulls?state=open&base=main" in path:
                                self.broken(next(p for p in answer if p["number"] == 28), key, odd)
                            elif path.split("?")[0].endswith(where):
                                self.broken(answer[0] if isinstance(answer, list) else answer, key, odd)
                            return answer

                        wrote, said = self.run_with(change)
                        self.assertEqual(wrote, {29}, said)
                        self.assertEqual({w[0] for w in self.fake.writes}, {"COMMENT", "POST"})  # 29 got its comment and its label
                        self.assertNotIn("sentinel-7f3a", said)

    def test_a_persons_first_ask_with_an_odd_time_never_opens_the_roles_they_kept(self):
        """A person asked for the shield only. Its odd time must not make the dispatcher's own later ask look like the first."""
        self.two_asks()
        done = result("dot", "shield")
        old = lease("dot")
        old["created_at"] = stamp(9000)
        mine = ask("dot", 100, "critic")
        mine["body"] += "\nAsked by seat dispatcher."
        for odd in self.ODD_TIMES:
            with self.subTest(odd="missing" if odd is self.GONE else odd):
                manual = dict(ask("duet", 200, "shield"), id=901)
                self.fake.comments[28] = [manual, dict(old, id=902), dict(done, id=903), dict(mine, id=904)]

                def change(path, answer):
                    if "/issues/28/comments" in path:
                        self.broken(answer[0], "created_at", odd)
                    return answer

                for tick in (1, 2):
                    wrote, said = self.run_with(change)
                    self.assertEqual(wrote, {29}, (tick, said))
                    self.fake.age(6)

    def test_every_field_a_notice_depends_on_is_checked_one_at_a_time(self):
        """Job 12 gets no notice while one field can't be read, because it may be the work. Job 13 is as quiet and gets one."""
        self.stuck()
        self.fake.issues.append(dict(self.fake.issues[0], number=13))
        self.fake.pulls = [self.pull(body="Fixes #12", updated_at=ago(180))]
        old = ago(300)
        done = {"commented": {"event": "commented", "author_association": "MEMBER", "created_at": old, "updated_at": old, "body": "Fixed"},
                "reviewed": {"event": "reviewed", "author_association": "MEMBER", "submitted_at": old},
                "line-commented": {"event": "line-commented", "comments": [{"author_association": "MEMBER", "created_at": old}]}}
        done.update({kind: {"event": kind, "created_at": old} for kind in dispatch.WORK_EVENTS})
        fields = {"commented": {"author_association": self.ODD_ASSOCIATIONS, "created_at": self.ODD_TIMES, "updated_at": self.ODD_TIMES,
                                "body": (self.GONE, None, 0)},
                  "reviewed": {"author_association": self.ODD_ASSOCIATIONS, "submitted_at": self.ODD_TIMES},
                  "line-commented": {"comments": (self.GONE, None, [], {}, "words", [None]),
                                     "comments.0.author_association": self.ODD_ASSOCIATIONS, "comments.0.created_at": self.ODD_TIMES}}
        fields.update({kind: {"created_at": self.ODD_TIMES} for kind in dispatch.WORK_EVENTS})
        cases = [("/issues/28/timeline", kind, key, odd) for kind in fields for key, odds in fields[kind].items() for odd in odds]
        cases += [(where, "a job", key, odd) for where in ("/issues", "/issues/12")
                  for key in ("created_at", "updated_at") for odd in self.ODD_TIMES]
        for where, kind, key, odd in cases:
            with self.subTest(where=where, kind=kind, key=key, odd="missing" if odd is self.GONE else odd):
                self.fake.history[28] = [done.get(kind, done["reviewed"])]

                def change(path, answer):
                    if path.split("?")[0].endswith("Questing" + where):
                        self.broken(answer[0] if isinstance(answer, list) else answer, key, odd)
                    return answer

                self.assertEqual(self.run_with(lambda path, answer: answer)[0], {12, 13})
                wrote, said = self.run_with(change)
                self.assertEqual(wrote, {13}, said)
                self.assertIn("Left issue #12 unreported", said)
                self.assertNotIn("sentinel-7f3a", said)

    def test_a_comment_that_cannot_be_read_holds_the_ask(self):
        """Without its author it would silently not count, and it may be the ask that is already out."""
        self.two_asks()
        self.fake.comments[28] = [ask("duet", 1, "critic, shield and probe")]
        for key in ("author_association", "body", "created_at"):
            for odd in ("missing", None, 0):
                with self.subTest(key=key, odd=odd):
                    def change(path, answer):
                        if "/issues/28/comments" in path:
                            answer[0][key] = odd
                            if odd == "missing":
                                del answer[0][key]
                        return answer
                    self.assertEqual(self.run_with(change)[0], {29})

    def test_a_read_that_goes_wrong_also_stops_the_other_asks_of_that_run(self):
        """Two asks are due. The first can't be read, or may be out, so the second waits for the next run."""
        self.fake.pulls = [self.pull(body="Builder seat: grok\nBuilder provider: grok\nBuilder model: grok-4.7")]
        self.claimed_by("grok", "grok")
        self.fake.comments[28] = []
        two = [{"kind": "ask", "to": to, "roles": [role], "round": 1, "why": "final test", "skip": ()}
               for to, role in (("duet", "critic"), ("dot", "shield"))]
        for posts, error, asked in ((False, dispatch.pr.Refused("read failed"), ["duet"]),
                                    (True, TypeError("odd"), ["duet"]),
                                    (True, dispatch.wake.SeatRefused("no label"), ["duet", "dot"])):
            with self.subTest(posts=posts, error=error):
                self.sent.clear()
                self.fake.comments[28] = []

                def send(args, token):
                    if posts:
                        self.really_ask(args, token)
                    else:
                        self.sent.append(args)
                    if args.to == "duet":
                        raise error

                dispatch.wake.do_send = send
                with mock.patch.object(dispatch, "decide", lambda *_: two):
                    dispatch.main([])
                self.assertEqual([a.to for a in self.sent], asked)

    def test_a_lost_connection_ends_the_run_with_a_clear_message(self):
        self.fake.pulls = [self.pull()]
        self.stuck()
        for error in (OSError("reset"), TimeoutError("slow"), http.client.IncompleteRead(b"")):
            for path in ("base=main", "/check-runs", "/events?"):
                self.fake.lost = (path, error)
                said = io.StringIO()
                with contextlib.redirect_stdout(said):
                    self.assertEqual(dispatch.main([]), 0)
                self.assertIn("lost the connection to GitHub", said.getvalue(), path)

    def test_check_results_are_read_only_when_an_ask_could_go_out(self):
        self.fake.pulls = [self.pull()]
        self.fake.comments[28] = [dict(ask("duet", 1), created_at=ago(1))]
        dispatch.main([])
        self.assertEqual([r for r in self.fake.reads if "/check-runs" in r], [])
        self.fake.comments[28] = []
        dispatch.main([])
        self.assertEqual(len([r for r in self.fake.reads if "/check-runs" in r]), 1)
        self.assertEqual(len(self.sent), 1)

    def test_a_pull_request_that_cannot_be_read_is_named_in_the_log(self):
        self.fake.pulls = [self.pull()]
        self.fake.fail = "/check-runs"
        said = io.StringIO()
        with contextlib.redirect_stdout(said):
            dispatch.main([])
        self.assertIn("PR #28 was left out of this run", said.getvalue())
        self.assertEqual(self.sent, [])

    def test_no_ask_goes_out_until_both_checks_passed(self):
        self.fake.pulls = [self.pull()]
        for index in (0, 1):
            for conclusion in ("failure", None):
                self.fake.checks["check_runs"][index]["conclusion"] = conclusion
                dispatch.main([])
                self.assertEqual(self.sent, [])
            self.fake.checks["check_runs"][index]["conclusion"] = "success"
        dispatch.main([])
        self.assertEqual(len(self.sent), 1)

    def test_a_change_at_the_last_read_before_an_ask_stops_only_that_pull_request(self):
        """The last read of 28 says it is a draft now, or goes into a section. It gets no comment and no label. 29 gets both."""
        self.two_asks()
        reads = []

        def count(path, answer):
            reads.append(path) if path.endswith("/pulls/28") else None
            return answer

        self.assertEqual(self.run_with(count)[0], {28, 29})
        last = len(reads)
        for key, value in (("draft", True), ("base", {"ref": "section/x"})):
            for nth in range(1, last + 1):
                with self.subTest(key=key, read=nth, of=last):
                    seen = []

                    def change(path, answer):
                        if path.endswith("/pulls/28"):
                            seen.append(path)
                            if len(seen) >= nth:
                                answer[key] = value
                        return answer

                    wrote, said = self.run_with(change)
                    self.assertEqual(wrote, {29}, said)

    def test_an_odd_usage_board_keeps_grok_off_and_the_run_goes_on(self):
        """Through the real reader. Anything but readable text counts as no board, and none of it reaches the log."""
        self.two_asks()
        dispatch.read_status = self.old_read_status
        good = base64.encodebytes(UNDER.encode("utf-8")).decode("ascii")  # with line breaks, the way GitHub sends it

        def board(data):
            return lambda path, answer: data if path.endswith("/contents/STATUS.md") else answer

        self.assertEqual(self.read_board(board({"content": good})), UNDER)
        odds = [{"content": odd} for odd in ([], ["sentinel-7f3a"], {}, {"sentinel-7f3a": 1}, None, 0, 7, True, "", " ", "sentinel-7f3a",
                                             "sentinel", "\u00e9", good[:-3], "!" + good, base64.b64encode(b"\xff\xfe").decode("ascii"))]
        for odd in odds + [{}, [], None, "words", 0]:
            with self.subTest(odd=odd):
                self.assertEqual(self.read_board(board(odd)), "")
                wrote, said = self.run_with(board(odd))
                self.assertEqual(wrote, {28, 29}, said)
                self.assertNotIn("sentinel", said)

    def read_board(self, change):
        real = self.fake.api
        with mock.patch.object(dispatch.pr, "api", lambda method, path, *rest: change(path, real(method, path, *rest))):
            return dispatch.read_status("t")

    def test_an_event_with_an_odd_name_holds_only_that_notice(self):
        """An odd name may be the team's work, spelled in a way that the check on its time doesn't know."""
        self.stuck()
        self.fake.issues.append(dict(self.fake.issues[0], number=13))
        self.fake.pulls = [self.pull(body="Fixes #12", updated_at=ago(180))]
        known = ["commented", "reviewed", "line-commented", "labeled", "merged"]
        odds = [None, 0, True, [], {}, "", " ", "sentinel-7f3a!", "Two words"]
        odds += [odd for kind in known for odd in (kind + " ", " " + kind, kind + "\n", kind + "\t", kind.upper(), kind + "_", kind + "\u200b")]
        for where in ("events", "timeline"):
            feed, number = (self.fake.events, 12) if where == "events" else (self.fake.history, 28)
            for odd in odds:
                for event in ({"event": odd}, {"event": odd, "created_at": ago(300)}):
                    with self.subTest(where=where, event=event):
                        feed[number] = [event]
                        wrote, said = self.run_with(lambda path, answer: answer)
                        self.assertEqual(wrote, {13}, said)
                        self.assertIn("Left issue #12 unreported", said)
                        self.assertNotIn("sentinel", said)
            for kind in known:  # the right name, but without its time
                with self.subTest(where=where, kind=kind):
                    feed[number] = [{"event": kind}]
                    self.assertEqual(self.run_with(lambda path, answer: answer)[0], {13})
            for new in ("added_to_project_v2", "project_v2_item_status_changed", "a-new-kind", "copilot_work_started", "x"):
                with self.subTest(where=where, new=new):  # GitHub adds kinds. One nobody knows yet is no reason to stop
                    feed[number] = [{"event": new}]
                    self.assertEqual(self.run_with(lambda path, answer: answer)[0], {12, 13})
            feed[number] = [{"event": "committed"}]

    def test_grok_stays_off_when_the_usage_board_cannot_be_read(self):
        self.fake.pulls = [self.pull()]
        late = ask("duet", 6, "critic, shield and probe")
        late["created_at"] = ago(6)
        self.fake.comments[28] = [late]
        self.fake.fail = "STATUS.md"
        dispatch.main([])
        self.assertEqual(self.sent, [])

    def real_ask(self):
        """A pull request that Grok built, and the real wake tool."""
        dispatch.wake.do_send = self.old_send
        self.fake.pulls = [self.pull(body="Fixes #389\nBuilder seat: grok\nBuilder provider: grok\nBuilder model: grok-4.7\nRisky: yes")]
        self.fake.comments[28] = []
        self.claimed_by("grok", "grok")

    def test_main_posts_through_the_real_wake_send(self):
        self.real_ask()
        dispatch.main([])
        posted = [w for w in self.fake.writes if w[0] == "COMMENT" and w[1] == 28]
        self.assertTrue(posted)
        self.assertIn("[wake ", posted[0][2])
        self.assertIn("critic, shield and probe", posted[0][2])


if __name__ == "__main__":
    unittest.main()
