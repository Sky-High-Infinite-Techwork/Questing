"""Offline tests for the daily delay check. Run: python3 tools/daily-delay/test_delay_check.py"""
import os
import sys
import unittest
from datetime import datetime, timezone

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
sys.path.insert(0, os.path.join(HERE, "..", "post-result"))
import delay_check  # noqa: E402
import usage  # noqa: E402

DAY = "2026-12-28"
MORNING = datetime(2026, 12, 28, 13, 5, tzinfo=timezone.utc)  # 6:05 AM MT
NOON = datetime(2026, 12, 28, 19, 0, tzinfo=timezone.utc)  # noon MT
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


def reply(tag, text="Slow reviews."):
    return {"id": 9, "body": "[%s] %s" % (tag, text), "author_association": "MEMBER"}


class FakeGitHub:
    def __init__(self, status=UNDER):
        self.status = status
        self.issues = []
        self.comments = {}
        self.labels = {}
        self.paused = []
        self.writes = []
        self.next_number = 50

    def api(self, method, path, token, body=None):
        if method != "GET":
            self.writes.append((method, path, body))
            if method == "POST" and path.endswith("/issues"):
                number = self.next_number
                self.next_number += 1
                item = {"number": number, "title": body["title"], "body": body["body"],
                        "labels": [], "state": "open"}
                self.issues.append(item)
                self.comments[number] = []
                self.labels[number] = []
                return item
            if method == "POST" and path.endswith("/labels"):
                number = int(path.split("/issues/")[1].split("/")[0])
                self.labels.setdefault(number, [])
                self.labels[number].extend(body.get("labels") or [])
                return {}
            if method == "DELETE" and "/labels/" in path:
                number = int(path.split("/issues/")[1].split("/")[0])
                label = path.rsplit("/", 1)[1]
                self.labels[number] = [n for n in self.labels.get(number, []) if n != label]
                return {}
            return {}
        if "labels=pause-all" in path:
            return [{"number": n} for n in self.paused]
        if path.endswith("/contents/STATUS.md"):
            import base64
            raw = base64.b64encode(self.status.encode()).decode()
            return {"content": raw}
        if "/issues?" in path:
            state = "closed" if "state=closed" in path else "open"
            if "page=1" not in path:
                return []
            return [i for i in self.issues if i.get("state", "open") == state]
        raise AssertionError(path)

    def comments_for(self, repo, number, token):
        return list(self.comments.get(number, []))

    def post(self, repo, number, token, body):
        self.writes.append(("COMMENT", number, body))
        self.comments.setdefault(number, []).append(
            {"id": len(self.writes), "body": body, "author_association": "MEMBER"})
        return len(self.writes)


class Tests(unittest.TestCase):
    def setUp(self):
        self.fake = FakeGitHub()
        self.old_api = delay_check.pr.api
        self.old_comments = delay_check.pr.list_comments
        self.old_post = delay_check.pr.post_comment
        self.old_pause = delay_check.pr.pause_all_issues
        delay_check.pr.api = self.fake.api
        delay_check.pr.list_comments = self.fake.comments_for
        delay_check.pr.post_comment = self.fake.post
        delay_check.pr.pause_all_issues = lambda repo, token: list(self.fake.paused)
        os.environ["DELAY_CHECK_BOT_TOKEN"] = "test-token"
        os.environ.pop("OPENROUTER_API_KEY", None)

    def tearDown(self):
        delay_check.pr.api = self.old_api
        delay_check.pr.list_comments = self.old_comments
        delay_check.pr.post_comment = self.old_post
        delay_check.pr.pause_all_issues = self.old_pause
        os.environ.pop("DELAY_CHECK_BOT_TOKEN", None)
        os.environ.pop("OPENROUTER_API_KEY", None)

    def run_at(self, when):
        return delay_check.run(now=when, repo="Sky-High-Infinite-Techwork/Questing",
                               token="test-token")

    def comments(self):
        return self.fake.comments.get(50, [])

    def bodies(self):
        return [c.get("body") or "" for c in self.comments()]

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
        self.assertIn("[wake duet]", joined)
        self.assertIn("[wake dot]", joined)
        self.assertIn("[wake grok]", joined)
        self.run_at(MORNING)
        self.assertEqual(len(self.fake.issues), 1)

    def test_grok_skipped_at_95_percent(self):
        self.fake.status = GROK_OVER
        self.assertTrue(usage.grok_capped(GROK_OVER))
        self.run_at(MORNING)
        joined = "\n".join(self.bodies())
        self.assertIn("[wake duet]", joined)
        self.assertIn("[wake dot]", joined)
        self.assertNotIn("[wake grok]", joined)
        self.assertIn("Grok sat out", joined)

    def test_both_near_limit_skips_the_day(self):
        self.fake.status = BOTH_NEAR
        self.assertTrue(usage.both_near_limit(BOTH_NEAR))
        self.run_at(MORNING)
        joined = "\n".join(self.bodies())
        self.assertIn("Skipped today", joined)
        self.assertNotIn("[wake duet]", joined)
        self.assertNotIn(delay_check.ROUND2, joined)

    def test_round_two_when_every_woken_seat_has_answered(self):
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
        self.assertNotIn(delay_check.ROUND2, "\n".join(self.bodies()))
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
        self.assertIn("[wake duet]", "\n".join(self.bodies()))


if __name__ == "__main__":
    unittest.main()
