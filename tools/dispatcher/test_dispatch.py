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
            "state": "open", "checks_green": True}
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
        self.assertEqual(backup, [{"kind": "ask", "to": "grok", "roles": ["probe"],
                                   "why": "30-minute full-test backup"}])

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
        issue = {"number": 12, "labels": ["claimed", "who:dot"], "updated_at": stamp(121),
                 "body": "Builder seat: duet\nBuilder provider: claude", "status_text": UNDER}
        action = dispatch.stuck_claim(issue, NOW)
        self.assertEqual(action["kind"], "release")
        self.assertEqual(action["next"], "duet")
        fresh = dict(issue, updated_at=stamp(30))
        self.assertIsNone(dispatch.stuck_claim(fresh, NOW))

    def test_final_test_is_asked_without_waiting_for_the_heartbeat(self):
        actions = dispatch.decide(state([]), NOW, UNDER)
        self.assertEqual(actions[0]["why"], "final test")
        self.assertEqual(actions[0]["roles"], ["probe"])
        self.assertNotEqual(actions[0]["to"], "duet")

    def test_decide_is_stable_when_run_twice(self):
        board = state([ask("dot", 6)])
        self.assertEqual(dispatch.decide(board, NOW, UNDER), dispatch.decide(board, NOW, UNDER))


if __name__ == "__main__":
    unittest.main()
