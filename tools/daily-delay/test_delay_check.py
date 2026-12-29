"""Offline tests for the daily delay check. Run: python3 tools/daily-delay/test_delay_check.py"""
import io
import os
import sys
import unittest
from contextlib import redirect_stderr, redirect_stdout
from datetime import datetime, timezone

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
sys.path.insert(0, os.path.join(HERE, "..", "post-result"))
sys.path.insert(0, os.path.join(HERE, "..", "cheap-ask"))
import cheap_ask_mcp  # noqa: E402
import delay_check  # noqa: E402
import usage  # noqa: E402

DAY = "2026-12-28"
MORNING = datetime(2026, 12, 28, 13, 5, tzinfo=timezone.utc)  # 6:05 AM MT
NOON = datetime(2026, 12, 28, 19, 0, tzinfo=timezone.utc)  # noon MT
AFTERNOON = datetime(2026, 12, 28, 21, 0, tzinfo=timezone.utc)  # 2 PM MT
SUMMER = datetime(2026, 7, 15, 12, 5, tzinfo=timezone.utc)  # 6:05 AM MDT
UNDER = (
    "| Claude | available | x | y | z |\n"
    "| GPT | available | x | y | z |\n"
    "| Grok | available | x | y | z |\n"
    "| Claude, weekly, all models | 40% | later | now |\n"
    "| GPT, weekly, Codex | 16% | later | now |\n"
    "| Grok, weekly, shared plan | 6.3% | later | now |"
)
GROK_OVER = UNDER.replace("6.3%", "95%").replace("| Grok | available |", "| Grok | capped |")
BOTH_NEAR = (
    "| Claude | capped | x | y | z |\n"
    "| GPT | capped | x | y | z |\n"
    "| Grok | available | x | y | z |\n"
    "| Claude, weekly, all models | 96% | later | now |\n"
    "| GPT, weekly, Codex | 95% | later | now |\n"
    "| Grok, weekly, shared plan | 6.3% | later | now |"
)


def reply(tag, text="Slow reviews.", who="MEMBER"):
    return {"id": 9, "body": "[%s] %s" % (tag, text), "author_association": who,
            "created_at": "2026-12-28T13:10:00Z"}


class FakeGitHub:
    def __init__(self, status=UNDER):
        self.status = status
        self.status_raw = None
        self.issues = []
        self.comments = {}
        self.paused = []
        self.writes = []
        self.next_number = 50
        self.fail_on_write = None
        self.write_count = 0
        self.pause_fail = False
        self.stamp = "2026-12-28T13:05:00Z"

    def api(self, method, path, token, body=None):
        if method != "GET":
            self.write_count += 1
            if self.fail_on_write and self.write_count == self.fail_on_write:
                self.fail_on_write = None
                raise delay_check.pr.Refused("GitHub answered 502", status=502)
            self.writes.append((method, path, body))
            if method == "POST" and path.endswith("/issues") and "/comments" not in path:
                number = self.next_number
                self.next_number += 1
                item = {"number": number, "title": body["title"], "body": body["body"],
                        "labels": [], "state": "open", "author_association": "MEMBER"}
                self.issues.append(item)
                self.comments[number] = []
                return item
            if method == "POST" and path.endswith("/comments"):
                number = int(path.split("/issues/")[1].split("/")[0])
                item = {"id": len(self.writes), "body": body["body"], "author_association": "MEMBER",
                        "created_at": self.stamp}
                self.comments.setdefault(number, []).append(item)
                return item
            return {}
        if "labels=pause-all" in path:
            if self.pause_fail:
                raise delay_check.pr.Refused("pause check failed")
            return [{"number": n} for n in self.paused]
        if path.endswith("/contents/STATUS.md"):
            if self.status_raw is not None:
                return self.status_raw
            import base64
            raw = base64.b64encode(self.status.encode()).decode()
            return {"content": raw}
        if "/comments?" in path:
            number = int(path.split("/issues/")[1].split("/")[0])
            page = 2 if "page=2" in path else 1
            items = self.comments.get(number, [])
            start = (page - 1) * 100
            return items[start:start + 100]
        if "/issues?" in path:
            state = "closed" if "state=closed" in path else "open"
            page = 2 if "page=2" in path else 1
            items = [i for i in self.issues if i.get("state", "open") == state]
            start = (page - 1) * 100
            return items[start:start + 100]
        raise AssertionError(path)


class Tests(unittest.TestCase):
    def setUp(self):
        self.fake = FakeGitHub()
        self.old_api = delay_check.pr.api
        self.old_pause = delay_check.pr.pause_all_issues
        delay_check.pr.api = self.fake.api
        delay_check.pr.pause_all_issues = lambda repo, token: (
            (_ for _ in ()).throw(delay_check.pr.Refused("pause check failed"))
            if self.fake.pause_fail else list(self.fake.paused))
        os.environ["DELAY_CHECK_BOT_TOKEN"] = "test-token"
        os.environ.pop("OPENROUTER_API_KEY", None)
        self.old_cheap = delay_check.ask_cheap

    def tearDown(self):
        delay_check.pr.api = self.old_api
        delay_check.pr.pause_all_issues = self.old_pause
        delay_check.ask_cheap = self.old_cheap
        os.environ.pop("DELAY_CHECK_BOT_TOKEN", None)
        os.environ.pop("OPENROUTER_API_KEY", None)

    def run_at(self, when):
        self.fake.stamp = when.strftime("%Y-%m-%dT%H:%M:%SZ")
        self.stdout = io.StringIO()
        with redirect_stdout(self.stdout):
            return delay_check.run(now=when, repo="Sky-High-Infinite-Techwork/Questing",
                                   token="test-token")

    def comments(self, number=50):
        return self.fake.comments.get(number, [])

    def bodies(self, number=50):
        return [c.get("body") or "" for c in self.comments(number)]

    def test_missing_token_does_nothing(self):
        os.environ.pop("DELAY_CHECK_BOT_TOKEN", None)
        self.assertIsNone(delay_check.token_or_stop())
        self.assertEqual(delay_check.run(now=MORNING), 0)
        self.assertEqual(self.fake.writes, [])

    def test_opens_one_issue_and_asks_q1(self):
        self.assertEqual(self.run_at(MORNING), 0)
        self.assertEqual(len(self.fake.issues), 1)
        self.assertEqual(self.fake.issues[0]["title"], "Daily delay check 2026-12-28")
        joined = "\n".join(self.bodies())
        self.assertIn(delay_check.Q1, joined)
        self.assertIn("Ask for Duet", joined)
        self.assertIn("Ask for Dot", joined)
        self.assertIn("Ask for Grok", joined)
        self.assertNotIn("wake:dot", joined)
        self.run_at(MORNING)
        self.assertEqual(len(self.fake.issues), 1)

    def test_grok_skipped_at_95_percent(self):
        self.fake.status = GROK_OVER
        self.assertTrue(usage.grok_capped(GROK_OVER))
        self.run_at(MORNING)
        joined = "\n".join(self.bodies())
        self.assertIn("Ask for Duet", joined)
        self.assertIn("Ask for Dot", joined)
        self.assertNotIn("Ask for Grok", joined)
        self.assertIn("One asked seat sat out.", joined)
        self.assertNotIn("95%", joined)
        self.assertNotIn("Grok sat out", joined)
        self.assertNotIn("95%", self.stdout.getvalue())
        self.assertNotIn("capped", self.stdout.getvalue().lower())

    def test_both_near_limit_skips_the_day(self):
        self.fake.status = BOTH_NEAR
        self.assertTrue(usage.both_near_limit(BOTH_NEAR))
        self.run_at(MORNING)
        joined = "\n".join(self.bodies())
        self.assertIn("Skipped today.", joined)
        self.assertNotIn("Claude", joined)
        self.assertNotIn("GPT", joined)
        self.assertNotIn("near their limits", joined)
        self.assertNotIn("Ask for Duet", joined)
        self.assertNotIn(delay_check.ROUND2, joined)
        out = self.stdout.getvalue()
        self.assertIn("Skipped today.", out)
        self.assertNotIn("Claude", out)
        self.assertNotIn("GPT", out)
        self.assertNotIn("near their limits", out)
        self.assertNotIn("95%", out)

    def test_round_two_when_every_asked_seat_has_answered(self):
        self.run_at(MORNING)
        for tag in ("Duet", "Dot", "Grok"):
            self.fake.comments[50].append(reply(tag))
        self.run_at(MORNING)
        joined = "\n".join(self.bodies())
        self.assertIn(delay_check.ROUND2, joined)
        self.assertIn(delay_check.Q2, joined)
        self.assertIn("> [Duet] Slow reviews.", joined)
        self.assertIn(delay_check.CHECKLIST, joined)
        self.assertIn("time map", joined)

    def test_round_two_at_noon_even_if_someone_is_silent(self):
        self.run_at(MORNING)
        self.fake.comments[50].append(reply("Duet"))
        self.run_at(MORNING)
        self.assertFalse(any(b.startswith(delay_check.ROUND2) for b in self.bodies()))
        self.run_at(NOON)
        joined = "\n".join(self.bodies())
        self.assertIn(delay_check.ROUND2, joined)
        self.assertIn(delay_check.Q2, joined)

    def test_pause_all_posts_nothing(self):
        self.fake.paused = [1]
        self.run_at(MORNING)
        self.assertEqual(self.fake.writes, [])
        self.assertEqual(self.fake.issues, [])

    def test_one_side_near_limit_does_not_skip_the_day(self):
        self.fake.status = BOTH_NEAR.replace("| GPT | capped |", "| GPT | available |").replace(
            "| GPT, weekly, Codex | 95%", "| GPT, weekly, Codex | 16%")
        self.assertFalse(usage.both_near_limit(self.fake.status))
        self.run_at(MORNING)
        self.assertIn("Ask for Duet", "\n".join(self.bodies()))

    def test_untrusted_issue_with_todays_title_is_ignored(self):
        self.fake.issues.append({
            "number": 7, "title": "Daily delay check 2026-12-28", "body": "spam",
            "state": "open", "author_association": "NONE"})
        self.fake.comments[7] = []
        self.run_at(MORNING)
        self.assertEqual(self.fake.issues[-1]["number"], 50)
        self.assertEqual(self.comments(7), [])
        self.assertIn("Ask for Duet", "\n".join(self.bodies(50)))

    def test_untrusted_reply_is_not_counted_or_quoted(self):
        self.run_at(MORNING)
        self.fake.comments[50].append(reply("Duet", who="NONE"))
        self.fake.comments[50].append(reply("Dot"))
        self.fake.comments[50].append(reply("Grok"))
        self.run_at(MORNING)
        self.assertFalse(any(b.startswith(delay_check.ROUND2) for b in self.bodies()))
        self.run_at(NOON)
        joined = "\n".join(self.bodies())
        self.assertNotIn("> [Duet]", joined)

    def test_round_one_failure_is_finished_on_the_next_run(self):
        self.fake.fail_on_write = 3
        with self.assertRaises(delay_check.pr.Refused):
            self.run_at(MORNING)
        self.run_at(MORNING)
        joined = "\n".join(self.bodies())
        self.assertIn("Ask for Duet", joined)
        self.assertIn("Ask for Dot", joined)
        self.assertIn("Ask for Grok", joined)
        self.assertTrue(any(b.startswith(delay_check.ROUND1) for b in self.bodies()))
        self.assertEqual(sum(1 for b in self.bodies() if "questing-delay-ask seat=duet round=1" in b), 1)

    def test_round_two_failure_is_finished_on_the_next_run(self):
        self.run_at(MORNING)
        for tag in ("Duet", "Dot", "Grok"):
            self.fake.comments[50].append(reply(tag))
        self.fake.fail_on_write = self.fake.write_count + 2
        with self.assertRaises(delay_check.pr.Refused):
            self.run_at(MORNING)
        self.run_at(MORNING)
        joined = "\n".join(self.bodies())
        self.assertIn("Ask for Duet. Daily delay check 2026-12-28. Round 2.", joined)
        self.assertIn(delay_check.CHECKLIST, joined)
        self.assertEqual(sum(1 for b in self.bodies() if b.startswith(delay_check.ROUND2)), 1)

    def test_late_first_run_skips_the_day(self):
        self.run_at(AFTERNOON)
        self.assertEqual(len(self.fake.issues), 1)
        joined = "\n".join(self.bodies())
        self.assertIn("less than 60 minutes before noon MT", joined)
        self.assertNotIn("Ask for Duet", joined)
        self.assertFalse(any(b.startswith(delay_check.ROUND2) for b in self.bodies()))

    def test_round_two_never_goes_out_in_the_round_one_run(self):
        self.run_at(MORNING)
        self.assertFalse(any(b.startswith(delay_check.ROUND2) for b in self.bodies()))

    def test_quoted_checklist_mark_does_not_stop_the_day(self):
        self.run_at(MORNING)
        self.fake.comments[50].append(reply("Duet", "See " + delay_check.CHECKLIST))
        self.fake.comments[50].append(reply("Dot"))
        self.fake.comments[50].append(reply("Grok"))
        self.run_at(MORNING)
        self.assertTrue(any(b.startswith(delay_check.ROUND2) for b in self.bodies()))

    def test_cheap_ask_answer_and_sat_out(self):
        os.environ["OPENROUTER_API_KEY"] = "test-key"
        delay_check.ask_cheap = lambda question, context="": "Queues are the delay."
        self.run_at(MORNING)
        self.assertTrue(any((delay_check.CHEAP % 1) in b for b in self.bodies()))
        delay_check.ask_cheap = lambda question, context="": None
        self.fake.issues = []
        self.fake.comments = {}
        self.fake.next_number = 50
        self.run_at(MORNING)
        self.assertTrue(any(b.startswith(delay_check.CHEAP_OUT % 1) for b in self.bodies()))
        for tag in ("Duet", "Dot", "Grok"):
            self.fake.comments[50].append(reply(tag))
        self.run_at(MORNING)
        self.assertTrue(any(b.startswith(delay_check.ROUND2) for b in self.bodies()))

    def test_unreadable_status_keeps_claude_and_gpt(self):
        self.fake.status_raw = {"content": "%%%"}
        self.run_at(MORNING)
        joined = "\n".join(self.bodies())
        self.assertIn("Ask for Duet", joined)
        self.assertIn("Ask for Dot", joined)
        self.assertNotIn("Ask for Grok", joined)

    def test_summer_morning_opens_the_issue(self):
        self.run_at(SUMMER)
        self.assertEqual(self.fake.issues[0]["title"], "Daily delay check 2026-07-15")

    def test_pause_check_failure_says_it_could_not_be_checked(self):
        self.fake.pause_fail = True
        self.run_at(MORNING)
        self.assertEqual(self.fake.writes, [])

    def test_pages_of_issues_are_read(self):
        for n in range(100):
            self.fake.issues.append({
                "number": n + 1, "title": "other %d" % n, "state": "open",
                "author_association": "MEMBER"})
        self.fake.issues.append({
            "number": 200, "title": "Daily delay check 2026-12-28", "state": "open",
            "author_association": "MEMBER", "body": ""})
        self.fake.comments[200] = []
        self.fake.next_number = 201
        self.run_at(MORNING)
        self.assertIn("Ask for Duet", "\n".join(self.bodies(200)))
        self.assertEqual(len([i for i in self.fake.issues if i["title"].startswith("Daily")]), 1)

    def test_start_just_before_noon_skips_the_day(self):
        late = datetime(2026, 12, 28, 18, 40, tzinfo=timezone.utc)  # 11:40 AM MT
        self.run_at(late)
        joined = "\n".join(self.bodies())
        self.assertIn("less than 60 minutes before noon MT", joined)
        self.assertNotIn("Ask for Duet", joined)
        self.run_at(NOON)
        self.assertFalse(any(b.startswith(delay_check.ROUND2) for b in self.bodies()))

    def test_failed_late_skip_comment_still_skips_on_rerun(self):
        self.fake.fail_on_write = 2
        with self.assertRaises(delay_check.pr.Refused):
            self.run_at(AFTERNOON)
        self.run_at(AFTERNOON)
        joined = "\n".join(self.bodies())
        self.assertIn("less than 60 minutes before noon MT", joined)
        self.assertNotIn("Ask for Duet", joined)
        self.run_at(AFTERNOON)
        self.assertFalse(any(b.startswith(delay_check.ROUND2) for b in self.bodies()))

    def test_replies_before_the_round_one_line_are_quoted(self):
        self.fake.fail_on_write = 5
        with self.assertRaises(delay_check.pr.Refused):
            self.run_at(MORNING)
        for tag in ("Duet", "Dot", "Grok"):
            self.fake.comments[50].append(reply(tag))
        later = datetime(2026, 12, 28, 13, 25, tzinfo=timezone.utc)
        self.run_at(later)
        self.run_at(later)
        joined = "\n".join(self.bodies())
        self.assertTrue(any(b.startswith(delay_check.ROUND2) for b in self.bodies()))
        self.assertIn("> [Duet] Slow reviews.", joined)
        self.assertIn("> [Dot] Slow reviews.", joined)
        self.assertIn("> [Grok] Slow reviews.", joined)

    def test_cheap_ask_round_one_answer_is_quoted(self):
        os.environ["OPENROUTER_API_KEY"] = "test-key"
        delay_check.ask_cheap = lambda question, context="": "Review wait is the delay."
        self.run_at(MORNING)
        for tag in ("Duet", "Dot", "Grok"):
            self.fake.comments[50].append(reply(tag))
        self.run_at(MORNING)
        joined = "\n".join(self.bodies())
        self.assertIn("> [cheap-ask] Review wait is the delay.", joined)

    def test_expired_snapshots_do_not_skip_after_reset(self):
        # Available rows stay. Expired high snapshots remain after the reset.
        self.fake.status = (
            "| Claude | available | x | y | z |\n"
            "| GPT | available | x | y | z |\n"
            "| Grok | available | x | y | z |\n"
            "| Claude, weekly, all models | 96% | 2026-12-25 15:00 | 2026-12-24 13:18 |\n"
            "| GPT, weekly, Codex | 97% | 2026-12-25 23:00 | 2026-12-24 15:57 |\n"
            "| Grok, weekly, shared plan | 6.3% | later | now |"
        )
        self.assertFalse(usage.both_near_limit(self.fake.status, MORNING))
        self.run_at(MORNING)
        self.assertIn("Ask for Duet", "\n".join(self.bodies()))
        self.assertFalse(any(b.startswith(delay_check.SKIP) for b in self.bodies()))

    def test_stopped_seat_does_not_get_round_two(self):
        self.run_at(MORNING)
        self.fake.status = GROK_OVER
        for tag in ("Duet", "Dot", "Grok"):
            self.fake.comments[50].append(reply(tag))
        self.run_at(MORNING)
        joined = "\n".join(self.bodies())
        self.assertIn("Ask for Duet. Daily delay check 2026-12-28. Round 2.", joined)
        self.assertNotIn("Ask for Grok. Daily delay check 2026-12-28. Round 2.", joined)
        self.assertIn("> [Grok] Slow reviews.", joined)
        self.run_at(NOON)
        self.assertEqual(sum(1 for b in self.bodies() if b.startswith(delay_check.ROUND2)), 1)

    def test_stopped_seat_is_skipped_on_the_noon_round_two(self):
        self.run_at(MORNING)
        self.fake.status = GROK_OVER
        self.run_at(NOON)
        joined = "\n".join(self.bodies())
        self.assertIn("Ask for Duet. Daily delay check 2026-12-28. Round 2.", joined)
        self.assertIn("Ask for Dot. Daily delay check 2026-12-28. Round 2.", joined)
        self.assertNotIn("Ask for Grok. Daily delay check 2026-12-28. Round 2.", joined)

    def board_with_claude_rows(self, first, second):
        return (
            "| Claude | available | x | y | z |\n"
            "| GPT | available | x | y | z |\n"
            "| Grok | available | x | y | z |\n"
            "%s\n"
            "%s\n"
            "| GPT, weekly, Codex | 97%% | later | now |\n"
            "| Grok, weekly, shared plan | 6.3%% | later | now |"
            % (first, second)
        )

    def test_provider_wide_row_wins_in_either_order(self):
        wide = "| Claude, weekly, all models | 96% | later | now |"
        model = "| Claude, weekly, Sonnet | 10% | later | now |"
        for first, second in ((wide, model), (model, wide)):
            status = self.board_with_claude_rows(first, second)
            self.assertTrue(usage.both_near_limit(status, MORNING))
            self.fake = FakeGitHub(status)
            delay_check.pr.api = self.fake.api
            self.run_at(MORNING)
            joined = "\n".join(self.bodies())
            self.assertIn("Skipped today.", joined)
            self.assertNotIn("Ask for Duet", joined)

    def test_cheap_ask_failure_logs_no_helper_details(self):
        os.environ["OPENROUTER_API_KEY"] = "test-key"
        old = cheap_ask_mcp.run_ask
        sentinel = "SENTINEL the key has $12.3400 left"

        def boom(*_args, **_kwargs):
            raise cheap_ask_mcp.Refused(sentinel)

        cheap_ask_mcp.run_ask = boom
        self.stderr = io.StringIO()
        try:
            with redirect_stderr(self.stderr):
                self.run_at(MORNING)
        finally:
            cheap_ask_mcp.run_ask = old
        log = self.stdout.getvalue() + self.stderr.getvalue()
        joined = "\n".join(self.bodies())
        self.assertIn("Cheap ask skipped.", log)
        self.assertNotIn("SENTINEL", log)
        self.assertNotIn("$12.3400", log)
        self.assertNotIn("SENTINEL", joined)
        self.assertNotIn("$12.3400", joined)

    def test_capped_claude_or_gpt_does_not_get_round_two(self):
        cases = (
            ("Duet", UNDER.replace("| Claude | available |", "| Claude | capped |").replace(
                "| Claude, weekly, all models | 40%", "| Claude, weekly, all models | 96%")),
            ("Dot", UNDER.replace("| GPT | available |", "| GPT | capped |").replace(
                "| GPT, weekly, Codex | 16%", "| GPT, weekly, Codex | 96%")),
        )
        for tag, status in cases:
            self.fake = FakeGitHub()
            delay_check.pr.api = self.fake.api
            self.run_at(MORNING)
            self.fake.status = status
            for name in ("Duet", "Dot", "Grok"):
                self.fake.comments[50].append(reply(name))
            self.run_at(MORNING)
            joined = "\n".join(self.bodies())
            self.assertNotIn("Ask for %s. Daily delay check 2026-12-28. Round 2." % tag, joined)
            self.assertIn("> [%s] Slow reviews." % tag, joined)
            other = "Dot" if tag == "Duet" else "Duet"
            self.assertIn("Ask for %s. Daily delay check 2026-12-28. Round 2." % other, joined)

    def test_delayed_recovery_waits_after_the_last_round_one_ask(self):
        self.fake.fail_on_write = 3
        with self.assertRaises(delay_check.pr.Refused):
            self.run_at(MORNING)
        self.run_at(NOON)
        self.run_at(NOON)
        self.assertFalse(any(b.startswith(delay_check.ROUND2) for b in self.bodies()))
        later = datetime(2026, 12, 28, 20, 5, tzinfo=timezone.utc)  # 1:05 PM MT
        self.run_at(later)
        self.assertTrue(any(b.startswith(delay_check.ROUND2) for b in self.bodies()))


if __name__ == "__main__":
    unittest.main()
