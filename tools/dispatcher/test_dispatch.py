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
    return {"id": 50, "body": "%s\nSeat: %s\nProvider: %s" % (
        dispatch.pr.lease_marker(role, HEAD), seat, dispatch.SEAT_PROVIDER[seat]),
            "created_at": stamp(1), "author_association": "MEMBER"}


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
        self.checks = {"check_runs": [
            {"name": "soft-checks", "conclusion": "success"},
            {"name": "full-checks", "conclusion": "success"}]}
        self.paused = []
        self.writes = []
        self.fail_delete = False

    def api(self, method, path, token, body=None):
        if method != "GET":
            self.writes.append((method, path, body))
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
            return self.pulls if "page=1" in path else []
        if "/issues?" in path and "labels=claimed" in path:
            return self.issues if "page=1" in path else []
        if "/check-runs" in path:
            return self.checks
        if path.endswith("/contents/STATUS.md"):
            return {}
        raise AssertionError(path)

    def comments_for(self, repo, number, token):
        return list(self.comments.get(number, []))

    def post(self, repo, number, token, body):
        self.writes.append(("COMMENT", number, body))
        self.comments.setdefault(number, []).append(
            {"id": len(self.writes), "body": body, "created_at": stamp(0), "author_association": "MEMBER"})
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


if __name__ == "__main__":
    unittest.main()
