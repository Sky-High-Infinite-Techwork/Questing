"""Offline tests for the job dispatcher. Run: python3 tools/dispatcher/test_dispatch.py"""
import os
import sys
import unittest
from datetime import datetime, timedelta, timezone

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
sys.path.insert(0, os.path.join(HERE, "..", "post-result"))
import dispatch  # noqa: E402
import wake  # noqa: E402

RELEASE_MARK = "questing-release"

HEAD = "a" * 40
NOW = datetime(2026, 12, 28, 14, 0, tzinfo=timezone.utc)
UNDER = "| Grok | available | x | y | z |\n| Grok, weekly, shared plan | 6.3% | later | now |"
OVER = "| Grok | capped | x | y | z |\n| Grok, weekly, shared plan | 95% | later | now |"
CLAUDE_BUILT = "Builder seat: duet\nBuilder provider: claude\nRisky: yes"
GPT_BUILT = "Builder seat: dot\nBuilder provider: gpt"


def stamp(minutes_ago):
    return (NOW - timedelta(minutes=minutes_ago)).strftime("%Y-%m-%dT%H:%M:%SZ")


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

    def test_two_hour_claim_is_released(self):
        issue = {"number": 12, "labels": ["claimed", "orch:dot"], "updated_at": stamp(121),
                 "body": "Builder seat: duet\nBuilder provider: claude", "status_text": UNDER}
        action = dispatch.stuck_claim(issue, NOW)
        self.assertEqual(action["kind"], "release")
        self.assertEqual(action["next"], "duet")
        self.assertNotEqual(action["next"], "dot")
        fresh = dict(issue, updated_at=stamp(30))
        self.assertIsNone(dispatch.stuck_claim(fresh, NOW))

    def test_person_claim_and_review_wait_are_left_alone(self):
        person = {"number": 12, "labels": ["claimed", "who:human"], "updated_at": stamp(180),
                  "body": "", "status_text": UNDER}
        waiting = {"number": 13, "labels": ["claimed", "orch:dot", "review"], "updated_at": stamp(180),
                   "body": "", "status_text": UNDER}
        self.assertIsNone(dispatch.stuck_claim(person, NOW))
        self.assertIsNone(dispatch.stuck_claim(waiting, NOW))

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


class FakeGitHub:
    """A fake GitHub for main(). Records writes. No network."""

    def __init__(self):
        self.pulls = []
        self.issues = []
        self.comments = {}
        self.labels = {}
        self.checks = {"total_count": 2, "check_runs": [
            {"name": "soft-checks", "status": "completed", "conclusion": "success"},
            {"name": "full-checks", "status": "completed", "conclusion": "success"}]}
        self.paused = []
        self.writes = []
        self.fail_delete = False
        self.fail_at = 0
        self.updated = stamp(180)
        self.events = {}
        self.clock = NOW

    def now_stamp(self):
        return self.clock.strftime("%Y-%m-%dT%H:%M:%SZ")

    def api(self, method, path, token, body=None):
        if method == "POST" and path == "/graphql":
            repo = dispatch.pr.DEFAULT_REPO
            return {"data": {"repository": {"pullRequest": {
                "closingIssuesReferences": {"nodes": [{"number": 389, "repository": {"nameWithOwner": repo}}],
                                            "pageInfo": {"hasNextPage": False}},
                "timelineItems": {"nodes": [], "pageInfo": {"hasNextPage": False}}}}}}
        if method != "GET":
            self.writes.append((method, path, body))
            self.touch()
            if self.fail_at and len(self.writes) == self.fail_at:
                self.fail_at = 0
                raise dispatch.pr.Refused("write failed once")
            if self.fail_delete and method == "DELETE" and "/labels/" in path:
                self.fail_delete = False
                raise dispatch.pr.Refused("label delete failed")
            if method == "DELETE" and "/labels/" in path:
                number = int(path.split("/issues/")[1].split("/")[0])
                label = path.rsplit("/", 1)[1]
                self.labels[number] = [n for n in self.labels.get(number, []) if n != label]
            if method == "POST" and path.endswith("/labels"):
                number = int(path.split("/issues/")[1].split("/")[0])
                self.labels.setdefault(number, [])
                self.labels[number].extend(body.get("labels") or [])
            return {}
        if "labels=pause-all" in path:
            return [{"number": n} for n in self.paused]
        if "/pulls?" in path:
            if "state=closed" in path:
                return []
            return self.pulls if "page=1" in path else []
        if "/issues?" in path and "labels=claimed" in path:
            return self.issues if "page=1" in path else []
        if "/events?" in path:
            number = int(path.split("/issues/")[1].split("/")[0])
            return self.events.get(number, []) if "page=1" in path else []
        if path.endswith("/pulls/28"):
            pull = self.pulls[0] if self.pulls else {}
            head = dict(pull.get("head") or {"sha": HEAD})
            head.setdefault("ref", "work")
            head.setdefault("repo", {"full_name": dispatch.pr.DEFAULT_REPO, "id": 1})
            return dict(pull, labels=pull.get("labels") or [], changed_files=0, head=head,
                        base=pull.get("base") or {"ref": "main"}, merged_at=None)
        if "/issues/389/comments" in path:
            return self.comments.get(389, []) if "page=1" in path or "page=" not in path else []
        if path.endswith("/issues/389"):
            return {"number": 389, "body": "", "labels": [{"name": "claimed"}, {"name": "orch:grok"}],
                    "state": "open"}
        if "/issues/" in path and path.rsplit("/", 1)[-1].isdigit() and "/comments" not in path and "/events" not in path:
            number = int(path.rsplit("/", 1)[-1])
            issue = next((item for item in self.issues if item.get("number") == number), {"number": number, "body": ""})
            labels = self.labels.get(number, [lb.get("name") for lb in issue.get("labels") or [] if isinstance(lb, dict)])
            return dict(issue, labels=[{"name": name} for name in labels],
                        state=issue.get("state") or "open",
                        updated_at=issue.get("updated_at") or self.updated)
        if "/check-runs" in path:
            return self.checks
        if path.endswith("/contents/STATUS.md"):
            return {}
        raise AssertionError(path)

    def touch(self):
        self.clock = self.clock + timedelta(seconds=1)
        self.updated = self.now_stamp()
        for issue in self.issues:
            issue["updated_at"] = self.updated

    def comments_for(self, repo, number, token):
        return list(self.comments.get(number, []))

    def post(self, repo, number, token, body):
        self.writes.append(("COMMENT", number, body))
        self.touch()
        self.comments.setdefault(number, []).append(
            {"id": len(self.writes), "body": body, "created_at": self.now_stamp(), "author_association": "MEMBER"})
        return {"id": len(self.writes)}


class MainTests(unittest.TestCase):
    def setUp(self):
        self.fake = FakeGitHub()
        self.old_api = dispatch.pr.api
        self.old_comments = dispatch.pr.list_comments
        self.old_post = dispatch.pr.post_comment
        self.old_pause = dispatch.pr.pause_all_issues
        self.old_send = dispatch.wake.do_send
        self.sent = []
        dispatch.pr.api = self.fake.api
        dispatch.pr.list_comments = self.fake.comments_for
        dispatch.pr.post_comment = self.fake.post
        dispatch.pr.pause_all_issues = lambda repo, token: list(self.fake.paused)
        dispatch.wake.do_send = lambda args, token: self.sent.append(args) or 0
        os.environ["DISPATCHER_BOT_TOKEN"] = "test-token"

    def tearDown(self):
        dispatch.pr.api = self.old_api
        dispatch.pr.list_comments = self.old_comments
        dispatch.pr.post_comment = self.old_post
        dispatch.pr.pause_all_issues = self.old_pause
        dispatch.wake.do_send = self.old_send
        os.environ.pop("DISPATCHER_BOT_TOKEN", None)

    def pull(self, **extra):
        item = {"number": 28, "body": GPT_BUILT, "draft": False, "state": "open",
                "author_association": "MEMBER",
                "head": {"sha": HEAD, "repo": {"full_name": dispatch.pr.DEFAULT_REPO}},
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

    def test_main_skips_an_outside_author(self):
        self.fake.pulls = [self.pull(author_association="NONE")]
        dispatch.main([])
        self.assertEqual(self.sent, [])

    def test_main_does_not_crash_on_a_bad_check_answer(self):
        self.fake.pulls = [self.pull()]
        self.fake.checks = {}
        self.assertEqual(dispatch.main([]), 0)
        self.assertEqual(self.sent, [])

    def test_pause_all_stops_asks_and_releases(self):
        self.fake.paused = [1]
        self.fake.pulls = [self.pull()]
        self.fake.issues = [{"number": 12, "labels": [{"name": "claimed"}, {"name": "orch:dot"}],
                             "updated_at": stamp(180), "body": ""}]
        dispatch.main([])
        self.assertEqual(self.sent, [])
        self.assertEqual(self.fake.writes, [])

    def test_release_uses_real_labels_and_finishes_after_a_failed_delete(self):
        self.fake.issues = [{"number": 12, "labels": [{"name": "claimed"}, {"name": "orch:dot"}],
                             "updated_at": stamp(180), "body": "Builder seat: grok\nBuilder provider: grok"}]
        self.fake.labels[12] = ["claimed", "orch:dot"]
        self.fake.fail_delete = True
        dispatch.main([])
        self.assertTrue(any(RELEASE_MARK in (c.get("body") or "") or "questing-release" in (c.get("body") or "")
                            for c in self.fake.comments.get(12, [])))
        self.fake.issues[0]["labels"] = [{"name": n} for n in self.fake.labels[12]]
        dispatch.main([])
        self.assertNotIn("claimed", self.fake.labels[12])
        self.assertNotIn("orch:dot", self.fake.labels[12])
        self.assertIn("ready", self.fake.labels[12])

    def test_human_claim_is_not_released_by_main(self):
        self.fake.issues = [{"number": 12, "labels": [{"name": "claimed"}, {"name": "who:human"}],
                             "updated_at": stamp(180), "body": ""}]
        self.fake.labels[12] = ["claimed", "who:human"]
        dispatch.main([])
        self.assertEqual(self.fake.labels[12], ["claimed", "who:human"])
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

    def test_each_release_write_can_fail_once_and_the_next_run_finishes(self):
        for fail_at in (1, 2, 3, 4):
            self.fake = FakeGitHub()
            dispatch.pr.api = self.fake.api
            dispatch.pr.list_comments = self.fake.comments_for
            dispatch.pr.post_comment = self.fake.post
            self.fake.issues = [{"number": 12, "labels": [{"name": "claimed"}, {"name": "orch:dot"}],
                                 "updated_at": stamp(180), "body": ""}]
            self.fake.labels[12] = ["claimed", "orch:dot"]
            self.fake.fail_at = fail_at
            dispatch.main([])
            self.fake.issues[0]["labels"] = [{"name": n} for n in self.fake.labels.get(12, ["claimed", "orch:dot"])]
            dispatch.main([])
            labels = self.fake.labels.get(12, [])
            self.assertNotIn("claimed", labels, fail_at)
            self.assertNotIn("orch:dot", labels, fail_at)
            self.assertIn("ready", labels, fail_at)
            marks = [c for c in self.fake.comments.get(12, []) if "questing-release" in (c.get("body") or "")]
            self.assertEqual(len(marks), 1, fail_at)

    def test_a_claim_after_a_release_is_kept(self):
        self.fake.issues = [{"number": 12, "labels": [{"name": "claimed"}, {"name": "orch:dot"}],
                             "updated_at": stamp(180), "body": ""}]
        self.fake.labels[12] = ["claimed", "orch:dot"]
        dispatch.main([])
        self.assertIn("ready", self.fake.labels[12])
        later = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
        self.fake.comments.setdefault(12, []).append({
            "id": 90, "author_association": "MEMBER", "created_at": later,
            "body": "[duet] Claim\nBuilder seat: duet\nBuilder provider: claude"})
        self.fake.labels[12] = ["claimed", "orch:duet"]
        self.fake.issues[0]["labels"] = [{"name": "claimed"}, {"name": "orch:duet"}]
        self.fake.issues[0]["updated_at"] = later
        self.fake.writes.clear()
        dispatch.main([])
        self.assertEqual(self.fake.labels[12], ["claimed", "orch:duet"])
        self.assertEqual(self.fake.writes, [])

    def test_labels_before_the_claim_comment_keep_the_claim(self):
        self.fake.issues = [{"number": 12, "labels": [{"name": "claimed"}, {"name": "orch:dot"}],
                             "updated_at": stamp(180), "body": ""}]
        self.fake.labels[12] = ["claimed", "orch:dot"]
        dispatch.main([])
        later = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
        self.fake.labels[12] = ["claimed", "orch:duet"]
        self.fake.issues[0]["labels"] = [{"name": "claimed"}, {"name": "orch:duet"}]
        self.fake.issues[0]["updated_at"] = later
        self.fake.events[12] = [{"event": "labeled", "created_at": later, "label": {"name": "claimed"}}]
        self.fake.writes.clear()
        dispatch.main([])
        self.assertEqual(self.fake.labels[12], ["claimed", "orch:duet"])
        self.assertEqual(self.fake.writes, [])

    def test_a_second_release_posts_its_own_comment_and_can_finish_after_a_failed_write(self):
        for fail in ("owner", "claimed"):
            self.fake = FakeGitHub()
            dispatch.pr.api = self.fake.api
            dispatch.pr.list_comments = self.fake.comments_for
            dispatch.pr.post_comment = self.fake.post
            self.fake.issues = [{"number": 12, "labels": [{"name": "claimed"}, {"name": "orch:dot"}],
                                 "updated_at": stamp(180), "body": ""}]
            self.fake.labels[12] = ["claimed", "orch:dot"]
            dispatch.main([])
            later = self.fake.now_stamp()
            self.fake.clock = self.fake.clock + timedelta(seconds=30)
            self.fake.comments[12].append({
                "id": 91, "author_association": "MEMBER", "created_at": later,
                "body": "[duet] Claim\nBuilder seat: duet\nBuilder provider: claude"})
            self.fake.labels[12] = ["claimed", "orch:duet"]
            self.fake.issues[0]["labels"] = [{"name": "claimed"}, {"name": "orch:duet"}]
            self.fake.issues[0]["updated_at"] = stamp(190)
            self.fake.events[12] = [{"event": "labeled", "created_at": later, "label": {"name": "claimed"}}]
            # Comment, ready, owner label, claimed label. Earlier writes stay in the log.
            self.fake.fail_at = len(self.fake.writes) + (3 if fail == "owner" else 4)
            dispatch.main([])
            self.fake.issues[0]["labels"] = [{"name": n} for n in self.fake.labels[12]]
            self.fake.issues[0]["updated_at"] = self.fake.now_stamp()
            dispatch.main([])
            marks = [c for c in self.fake.comments[12] if (c.get("body") or "").startswith("<!-- questing-release")]
            self.assertEqual(len(marks), 2, fail)
            self.assertNotIn("claimed", self.fake.labels[12], fail)
            self.assertNotIn("orch:duet", self.fake.labels[12], fail)
            self.assertIn("ready", self.fake.labels[12], fail)

    def test_a_released_job_waiting_on_a_check_keeps_its_new_claim(self):
        self.fake.comments[12] = [{"id": 1, "author_association": "MEMBER", "created_at": stamp(10),
                                   "body": "<!-- questing-release -->\nReleased."}]
        self.fake.comments[12].append({
            "id": 2, "author_association": "MEMBER", "created_at": stamp(1),
            "body": "[dot] Claim\nBuilder seat: dot\nBuilder provider: gpt"})
        self.fake.issues = [{"number": 12, "labels": [{"name": "claimed"}, {"name": "orch:dot"}, {"name": "review"}],
                             "updated_at": stamp(1), "body": ""}]
        self.fake.labels[12] = ["claimed", "orch:dot", "review"]
        dispatch.main([])
        self.assertEqual(self.fake.labels[12], ["claimed", "orch:dot", "review"])
        self.assertEqual(self.fake.writes, [])

    def test_open_pr_activity_keeps_the_claim(self):
        self.fake.issues = [{"number": 389, "labels": [{"name": "claimed"}, {"name": "orch:grok"},
                                                       {"name": "ready"}, {"name": "speed-fix"}],
                             "updated_at": stamp(180), "body": ""}]
        self.fake.labels[389] = ["claimed", "orch:grok", "ready", "speed-fix"]
        recent = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
        self.fake.pulls = [self.pull(body="Fixes #389\n" + GPT_BUILT, updated_at=recent)]
        dispatch.main([])
        self.assertIn("claimed", self.fake.labels[389])
        self.assertIn("orch:grok", self.fake.labels[389])

    def test_a_release_stops_when_the_claim_changes_during_the_read(self):
        def start():
            self.fake.issues = [{"number": 12, "labels": [{"name": "claimed"}, {"name": "orch:dot"}],
                                 "updated_at": stamp(180), "body": ""}]
            self.fake.labels[12] = ["claimed", "orch:dot"]

        start()
        old = self.fake.comments_for
        def checkin(repo, number, token):
            self.fake.comments[12] = [{"id": 7, "author_association": "MEMBER",
                                       "created_at": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
                                       "body": "[dot] Check-in: still working"}]
            return old(repo, number, token)
        dispatch.pr.list_comments = checkin
        dispatch.main([])
        self.assertEqual(self.fake.labels[12], ["claimed", "orch:dot"])
        self.assertEqual(self.fake.writes, [])

        self.fake = FakeGitHub()
        dispatch.pr.api = self.fake.api
        dispatch.pr.list_comments = self.fake.comments_for
        dispatch.pr.post_comment = self.fake.post
        start()
        def pause_now(repo, number, token):
            self.fake.paused = [9]
            return self.fake.comments_for(repo, number, token)
        dispatch.pr.list_comments = pause_now
        dispatch.main([])
        self.assertEqual(self.fake.labels[12], ["claimed", "orch:dot"])
        self.assertEqual(self.fake.writes, [])

        self.fake = FakeGitHub()
        dispatch.pr.api = self.fake.api
        dispatch.pr.post_comment = self.fake.post
        start()
        def human_now(repo, number, token):
            self.fake.labels[12] = ["claimed", "orch:dot", "who:human"]
            self.fake.issues[0]["labels"] = [{"name": name} for name in self.fake.labels[12]]
            return self.fake.comments_for(repo, number, token)
        dispatch.pr.list_comments = human_now
        dispatch.main([])
        self.assertIn("claimed", self.fake.labels[12])
        self.assertIn("who:human", self.fake.labels[12])
        self.assertNotIn("ready", self.fake.labels[12])
        self.assertEqual(self.fake.writes, [])

        self.fake = FakeGitHub()
        dispatch.pr.api = self.fake.api
        dispatch.pr.list_comments = self.fake.comments_for
        dispatch.pr.post_comment = self.fake.post
        self.fake.issues = [{"number": 12, "labels": [{"name": "claimed"}, {"name": "orch:dot"}, {"name": "blocked"}],
                             "updated_at": stamp(180), "body": ""}]
        self.fake.labels[12] = ["claimed", "orch:dot", "blocked"]
        dispatch.main([])
        self.assertEqual(self.fake.labels[12], ["claimed", "orch:dot", "blocked"])
        self.assertEqual(self.fake.writes, [])

    def stuck_dot(self, extra=()):
        labels = ["claimed", "orch:dot"] + list(extra)
        self.fake.issues = [{"number": 12, "labels": [{"name": name} for name in labels],
                             "updated_at": stamp(180), "body": ""}]
        self.fake.labels[12] = list(labels)

    def test_evaluation_claim_is_not_released(self):
        self.stuck_dot(["evaluation"])
        dispatch.main([])
        self.assertEqual(self.fake.labels[12], ["claimed", "orch:dot", "evaluation"])
        self.assertEqual(self.fake.writes, [])

    def test_a_change_after_the_release_comment_stops_the_rest(self):
        def after_comment(change):
            self.fake = FakeGitHub()
            dispatch.pr.api = self.fake.api
            dispatch.pr.list_comments = self.fake.comments_for
            dispatch.pr.post_comment = self.fake.post
            dispatch.pr.pause_all_issues = lambda repo, token: list(self.fake.paused)
            self.stuck_dot()
            old = self.fake.post

            def post(repo, number, token, body):
                result = old(repo, number, token, body)
                if "questing-release" in body:
                    change()
                return result

            dispatch.pr.post_comment = post
            dispatch.main([])

        def checkin():
            self.fake.comments.setdefault(12, []).append({
                "id": 99, "author_association": "MEMBER",
                "created_at": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
                "body": "[dot] Check-in: still working"})

        after_comment(checkin)
        self.assertIn("claimed", self.fake.labels[12])
        self.assertIn("orch:dot", self.fake.labels[12])
        self.assertNotIn("ready", self.fake.labels[12])
        self.assertEqual([w[0] for w in self.fake.writes], ["COMMENT"])

        after_comment(lambda: setattr(self.fake, "paused", [9]))
        self.assertEqual(self.fake.labels[12], ["claimed", "orch:dot"])
        self.assertEqual([w[0] for w in self.fake.writes], ["COMMENT"])

        def human():
            self.fake.labels[12] = ["claimed", "orch:dot", "who:human"]
            self.fake.issues[0]["labels"] = [{"name": name} for name in self.fake.labels[12]]

        after_comment(human)
        self.assertIn("claimed", self.fake.labels[12])
        self.assertIn("who:human", self.fake.labels[12])
        self.assertNotIn("ready", self.fake.labels[12])
        self.assertEqual([w[0] for w in self.fake.writes], ["COMMENT"])

        def evaluation():
            self.fake.labels[12] = ["claimed", "orch:dot", "evaluation"]
            self.fake.issues[0]["labels"] = [{"name": name} for name in self.fake.labels[12]]

        after_comment(evaluation)
        self.assertIn("claimed", self.fake.labels[12])
        self.assertIn("evaluation", self.fake.labels[12])
        self.assertNotIn("ready", self.fake.labels[12])
        self.assertEqual([w[0] for w in self.fake.writes], ["COMMENT"])

    def test_a_retry_stops_when_the_claim_changes_after_a_partial_release(self):
        self.stuck_dot()
        self.fake.fail_at = 2
        dispatch.main([])
        self.assertIn("claimed", self.fake.labels[12])
        self.fake.comments.setdefault(12, []).append({
            "id": 99, "author_association": "MEMBER",
            "created_at": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
            "body": "[dot] Check-in: still working"})
        self.fake.writes.clear()
        dispatch.main([])
        self.assertIn("claimed", self.fake.labels[12])
        self.assertIn("orch:dot", self.fake.labels[12])
        self.assertEqual(self.fake.writes, [])

        self.fake = FakeGitHub()
        dispatch.pr.api = self.fake.api
        dispatch.pr.list_comments = self.fake.comments_for
        dispatch.pr.post_comment = self.fake.post
        self.stuck_dot()
        self.fake.fail_at = 2
        dispatch.main([])
        self.fake.labels[12] = ["claimed", "orch:dot", "evaluation"]
        self.fake.issues[0]["labels"] = [{"name": name} for name in self.fake.labels[12]]
        self.fake.writes.clear()
        dispatch.main([])
        self.assertIn("claimed", self.fake.labels[12])
        self.assertIn("evaluation", self.fake.labels[12])
        self.assertEqual(self.fake.writes, [])

    def test_closed_ambiguous_and_needs_skyy_claims_are_not_released(self):
        self.stuck_dot()
        self.fake.issues[0]["state"] = "closed"
        dispatch.main([])
        self.assertEqual(self.fake.labels[12], ["claimed", "orch:dot"])
        self.assertEqual(self.fake.writes, [])

        self.fake = FakeGitHub()
        dispatch.pr.api = self.fake.api
        dispatch.pr.list_comments = self.fake.comments_for
        dispatch.pr.post_comment = self.fake.post
        self.stuck_dot(["needs-skyy"])
        dispatch.main([])
        self.assertEqual(self.fake.labels[12], ["claimed", "orch:dot", "needs-skyy"])
        self.assertEqual(self.fake.writes, [])

        self.fake = FakeGitHub()
        dispatch.pr.api = self.fake.api
        dispatch.pr.list_comments = self.fake.comments_for
        dispatch.pr.post_comment = self.fake.post
        self.stuck_dot(["orch:duet"])
        dispatch.main([])
        self.assertEqual(self.fake.labels[12], ["claimed", "orch:dot", "orch:duet"])
        self.assertEqual(self.fake.writes, [])

    def test_a_same_second_change_stops_before_the_label_writes(self):
        def release_stamp():
            release = [c for c in self.fake.comments[12] if "questing-release" in (c.get("body") or "")][-1]
            return release

        def after_comment(change):
            self.fake = FakeGitHub()
            dispatch.pr.api = self.fake.api
            dispatch.pr.list_comments = self.fake.comments_for
            self.stuck_dot()
            old = self.fake.post

            def post(repo, number, token, body):
                result = old(repo, number, token, body)
                if "questing-release" in body:
                    change()
                return result

            dispatch.pr.post_comment = post
            dispatch.main([])
            self.assertEqual([w[0] for w in self.fake.writes], ["COMMENT"])

        def checkin():
            release = release_stamp()
            self.fake.comments[12].append({
                "id": 99, "author_association": "MEMBER", "created_at": release["created_at"],
                "body": "[dot] Check-in: still working"})

        after_comment(checkin)
        self.assertEqual(self.fake.labels[12], ["claimed", "orch:dot"])

        def claimed_event():
            release = release_stamp()
            self.fake.events[12] = [{"event": "labeled", "created_at": release["created_at"],
                                     "label": {"name": "claimed"}}]

        after_comment(claimed_event)
        self.assertEqual(self.fake.labels[12], ["claimed", "orch:dot"])

        def second_owner():
            self.fake.labels[12] = ["claimed", "orch:dot", "orch:duet"]
            self.fake.issues[0]["labels"] = [{"name": name} for name in self.fake.labels[12]]

        after_comment(second_owner)
        self.assertEqual(self.fake.labels[12], ["claimed", "orch:dot", "orch:duet"])
        self.assertNotIn("ready", self.fake.labels[12])

        def close_issue():
            self.fake.issues[0]["state"] = "closed"

        after_comment(close_issue)
        self.assertEqual(self.fake.labels[12], ["claimed", "orch:dot"])

        def hold_for_skyy():
            self.fake.labels[12] = ["claimed", "orch:dot", "needs-skyy"]
            self.fake.issues[0]["labels"] = [{"name": name} for name in self.fake.labels[12]]

        after_comment(hold_for_skyy)
        self.assertEqual(self.fake.labels[12], ["claimed", "orch:dot", "needs-skyy"])

    def test_a_retry_stops_on_a_same_second_check_in(self):
        self.stuck_dot()
        self.fake.fail_at = 2
        dispatch.main([])
        release = [c for c in self.fake.comments[12] if "questing-release" in (c.get("body") or "")][-1]
        self.fake.comments[12].append({
            "id": 99, "author_association": "MEMBER", "created_at": release["created_at"],
            "body": "[dot] Check-in: still working"})
        self.fake.writes.clear()
        dispatch.main([])
        self.assertEqual(self.fake.labels[12], ["claimed", "orch:dot"])
        self.assertEqual(self.fake.writes, [])

        self.fake = FakeGitHub()
        dispatch.pr.api = self.fake.api
        dispatch.pr.list_comments = self.fake.comments_for
        dispatch.pr.post_comment = self.fake.post
        self.stuck_dot()
        self.fake.fail_at = 2
        dispatch.main([])
        release = [c for c in self.fake.comments[12] if "questing-release" in (c.get("body") or "")][-1]
        self.fake.events[12] = [{"event": "labeled", "created_at": release["created_at"],
                                 "label": {"name": "claimed"}}]
        self.fake.issues[0]["updated_at"] = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
        self.fake.writes.clear()
        dispatch.main([])
        self.assertIn("claimed", self.fake.labels[12])
        self.assertEqual(self.fake.writes, [])

    def test_main_posts_through_the_real_wake_send(self):
        dispatch.wake.do_send = self.old_send
        self.fake.pulls = [self.pull(body="Fixes #389\nBuilder seat: grok\nBuilder provider: grok\nBuilder model: grok-4.7\nRisky: yes")]
        self.fake.comments[28] = []
        self.fake.comments[389] = [{"id": 1, "author_association": "MEMBER",
                                    "body": "Builder seat: grok\nBuilder provider: grok\nBuilder model: grok-4.7",
                                    "created_at": stamp(10)}]
        dispatch.main([])
        posted = [w for w in self.fake.writes if w[0] == "COMMENT" and w[1] == 28]
        self.assertTrue(posted)
        self.assertIn("[wake ", posted[0][2])
        self.assertIn("critic, shield and probe", posted[0][2])


if __name__ == "__main__":
    unittest.main()
