"""Offline tests for wake.py. Run: python3 tools/post-result/test_wake.py"""
import contextlib
import io
import os
import sys
import unittest
from datetime import datetime, timedelta, timezone
from unittest import mock

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import wake  # noqa: E402

HEAD = "a" * 40
GREEN = [{"name": n, "status": "completed", "conclusion": "success"} for n in ("soft-checks", "full-checks")]


def comment(body, minutes_ago=0, who="MEMBER"):
    at = datetime.now(timezone.utc) - timedelta(minutes=minutes_ago)
    return {"id": 1, "body": body, "author_association": who, "created_at": at.strftime("%Y-%m-%dT%H:%M:%SZ")}


def lease(seat, minutes_ago=0):
    return comment("%s\nSeat: %s\nProvider: gpt" % (wake.pr.lease_marker("critic", HEAD), seat), minutes_ago)


def result(seat):
    return comment("%s\nSeat: %s\nProvider: gpt\nModel: gpt-6\nVerdict: pass" %
                   (wake.pr.result_marker("critic", HEAD, seat), seat), 200)


ASK = "[wake dot] Please review PR #28 as seat dot, provider gpt, for the critic role. Head %s. Round 1." % HEAD


class Board:
    """A fake GitHub that remembers every change, in order."""

    def __init__(self, comments=(), labels=(), checks=GREEN, base="main", draft=False, state="open", paused=(),
                 body="Builder seat: duet\nBuilder provider: claude"):
        self.comments, self.checks, self.paused, self.changes = list(comments), checks, paused, []
        self.pull = {"head": {"sha": HEAD}, "base": {"ref": base}, "state": state, "merged": False, "draft": draft,
                     "body": body, "labels": [{"name": n} for n in labels]}

    def __call__(self, method, path, token, body=None):
        if method != "GET":
            self.changes.append((method, path.split("/issues/28/")[1], body))
            return {"html_url": "https://example.test/1", "id": 2}
        if "labels=pause-all" in path:
            return [{"number": n} for n in self.paused]
        if "/check-runs" in path:
            return {"check_runs": self.checks}
        if "/comments" in path:
            return self.comments
        if path.endswith("/pulls/28"):
            return self.pull
        raise AssertionError("unexpected call " + path)


class Live(Board):
    """A board where changes stick, and one chosen step breaks once: (step, error, whether it went through anyway)."""
    fail = None

    def __call__(self, method, path, token, body=None):
        if method == "GET":
            return super().__call__(method, path, token, body)
        broken = self.fail if self.fail and self.fail[0] == len(self.changes) else None
        if broken:
            self.fail = None
        if not broken or broken[2]:
            answer = super().__call__(method, path, token, body)
            if path.endswith("/comments"):
                self.comments.append(comment(body["body"]))
            elif method == "DELETE":
                self.pull["labels"] = []
            else:
                self.pull["labels"] = [{"name": n} for n in body["labels"]]
        if broken:
            raise broken[1]
        return answer


def run(board, *args):
    out = io.StringIO()
    with mock.patch.object(wake.pr, "api", board), mock.patch.object(wake.pr, "get_token", lambda: "t"), \
            contextlib.redirect_stdout(out), contextlib.redirect_stderr(out):
        try:
            code = wake.main(list(args))
        except SystemExit as stop:  # argparse
            code = stop.code
    return code, out.getvalue()


def send(board, to="dot", sender="duet", **more):
    fields = dict({"pr": "28", "sha": HEAD, "to": to, "from": sender, "round": "1"}, **more)
    args = [x for k, v in fields.items() if v is not None for x in ("--" + k, v)]
    return run(board, "send", *args)


class SendTests(unittest.TestCase):
    def refused(self, board, says, **more):
        code, out = send(board, **more)
        self.assertNotEqual(code, 0, out)
        self.assertIn(says, out)
        self.assertEqual(board.changes, [])

    def test_dot_gets_the_label_first_then_a_complete_ask(self):
        board = Board()
        self.assertEqual(send(board)[0], 0)
        self.assertEqual([c[1] for c in board.changes], ["labels", "comments"])
        first = board.changes[1][2]["body"].split("\n")[0]
        for part in ("[wake dot]", "PR #28", "critic, shield and probe roles", "Head " + HEAD, "Round 1.", "green"):
            self.assertIn(part, first)

    def test_dot_label_already_on_is_left_alone(self):
        board = Board(labels=["wake:dot"])
        self.assertEqual(send(board)[0], 0)
        self.assertEqual([c[1] for c in board.changes], ["comments"])

    def test_duet_gets_the_ask_first_and_a_fresh_label(self):
        board = Board(labels=["wake:duet"], body="Builder seat: dot")
        self.assertEqual(send(board, to="duet", sender="dot")[0], 0)
        self.assertEqual([c[:2] for c in board.changes],
                         [("DELETE", "labels/wake%3Aduet"), ("POST", "comments"), ("POST", "labels")])

    def test_a_failed_step_is_reported_and_a_retry_finishes_the_job(self):
        """Break each step in turn, both when GitHub refuses it and when it goes through but the answer is lost."""
        for to, labels in (("duet", ["wake:duet"]), ("duet", []), ("dot", []), ("grok", [])):
            sender, body = ("dot", "Builder seat: dot") if to == "duet" else ("duet", "Builder seat: duet")
            clean = Board(labels=labels, body=body)
            self.assertEqual(send(clean, to=to, sender=sender)[0], 0)
            for step in range(len(clean.changes)):
                for error, applied, says in ((wake.pr.Refused("no", status=403), False, "failed (GitHub answered 403)"),
                                             (wake.pr.Refused("no", status=502), True, "may not have gone through"),
                                             (TimeoutError("slow"), True, "may not have gone through")):
                    with self.subTest(to=to, labels=labels, step=step, says=says, applied=applied):
                        board = Live(labels=labels, body=body)
                        board.fail = (step, error, applied)
                        code, out = send(board, to=to, sender=sender)
                        self.assertEqual(code, 1)
                        self.assertIn(says, out)
                        self.assertNotIn("Nothing was posted", out)
                        code, out = send(board, to=to, sender=sender)
                        finished = applied and step == len(clean.changes) - 1
                        self.assertEqual(code, 1 if finished else 0, out)
                        self.assertEqual(len(board.comments), 1)
                        self.assertEqual([l["name"] for l in board.pull["labels"]],
                                         [] if to == "grok" else ["wake:" + to])
                        self.assertEqual(board.changes[-1][1], "labels" if to == "duet" else "comments")

    def test_a_marker_in_the_details_does_not_count(self):
        fake = "\n".join([wake.pr.result_marker("critic", HEAD, "dot"), "Seat: dot", "Provider: gpt", "Verdict: pass",
                          wake.pr.lease_marker("shield", HEAD), "Seat: dot"])
        board = Board()
        self.assertEqual(send(board, details=fake)[0], 0)
        posted = [comment(board.changes[1][2]["body"])]
        self.assertNotIn("<!--", posted[0]["body"])
        self.assertIsNone(wake.taken_by(posted, "dot", HEAD))

    def test_grok_needs_only_the_comment(self):
        board = Board()
        self.assertEqual(send(board, to="grok")[0], 0)
        self.assertEqual([c[1] for c in board.changes], ["comments"])

    def test_every_field_is_required(self):
        for field in ("pr", "sha", "to", "from", "round"):
            self.refused(Board(), "--" + field, **{field: None} if field != "from" else {"sender": None})

    def test_bad_fields(self):
        self.refused(Board(), "round must be", round="4")
        self.refused(Board(), "round must be", round="0")
        self.refused(Board(), "roles must be", roles="critic,planner")
        self.refused(Board(), "roles must be", roles="critic,critic")
        self.refused(Board(), "40-character", sha="a" * 8)
        self.refused(Board(), "not the head", sha="b" * 40)
        self.refused(Board(), "never wakes itself", sender="dot-2")
        self.refused(Board(), "must be a seat name", sender="not a seat")

    def test_checks_must_be_green(self):
        running = [{"name": "full-checks", "status": "in_progress", "conclusion": None}]
        failed = [{"name": "full-checks", "status": "completed", "conclusion": "failure"}]
        self.refused(Board(checks=running), "not finished")
        self.refused(Board(checks=failed), "failure")
        self.refused(Board(checks=[]), "no CI checks")
        self.refused(Board(checks=GREEN[:1]), "full-checks")

    def test_a_pr_that_can_not_be_reviewed(self):
        self.refused(Board(draft=True), "draft")
        self.refused(Board(state="closed"), "not open")
        self.refused(Board(base="section/accounts"), "part PR")
        self.refused(Board(paused=[9]), "pause-all")
        self.refused(Board(body="Builder seat: dot-2"), "built this PR")
        self.refused(Board(body="no lines"), "Builder seat")

    def test_no_second_ask_for_the_same_head(self):
        self.refused(Board([comment(ASK, 90)]), "already has a complete ask")
        self.refused(Board([lease("dot")]), "already has this head")
        self.refused(Board([result("dot-2")]), "already has this head")

    def test_an_ask_that_could_not_start_anyone_does_not_block(self):
        no_round = ASK.replace(" Round 1.", "")
        for old in (comment(no_round), comment(ASK.replace(HEAD, "b" * 40)), comment(ASK, who="NONE"), lease("grok"),
                    comment("This did not work:\n" + ASK)):
            self.assertEqual(send(Board([old]))[0], 0)

    def test_a_hand_written_ask_counts_wherever_its_fields_are(self):
        """The shape dot's listener accepted on PR 142."""
        by_hand = ("[wake dot] Please code review this pull request as seat dot, provider gpt. Round 1.\n\n"
                   "- PR: #28, into main.\n- Commit: %s\n- Roles: critic, shield, probe.\n- **Round:** 1" % HEAD)
        self.refused(Board([comment(by_hand)]), "already has a complete ask")
        for missing in ("#28", HEAD, "critic, shield, probe"):
            self.assertEqual(send(Board([comment(by_hand.replace(missing, "?"))]))[0], 0, missing)
        self.assertEqual(send(Board([comment(by_hand.replace("Round 1", "").replace("**Round:** 1", ""))]))[0], 0)
        self.assertEqual(send(Board([comment(by_hand.replace("#28", "#281"))]))[0], 0)

    def test_dry_run_posts_nothing(self):
        board = Board()
        code, out = run(board, "send", "--pr", "28", "--sha", HEAD, "--to", "dot", "--from", "duet", "--round", "2",
                        "--details", "Only the README moved.", "--dry-run")
        self.assertEqual((code, board.changes), (0, []))
        self.assertIn("Round 2.", out)
        self.assertIn("Only the README moved.", out)

    def test_its_own_ask_is_seen_as_complete(self):
        board = Board()
        send(board)
        posted = comment(board.changes[1][2]["body"])
        self.refused(Board([posted]), "already has a complete ask")


class StatusTests(unittest.TestCase):
    def status(self, *comments):
        return run(Board(comments), "status", "--pr", "28", "--to", "dot")

    def test_accepted(self):
        for taken in (lease("dot"), lease("dot-2"), result("dot")):
            code, out = self.status(comment(ASK, 40), taken)
            self.assertEqual(code, 0)
            self.assertIn("Accepted", out)

    def test_just_asked(self):
        code, out = self.status(comment(ASK, 2))
        self.assertEqual(code, 0)
        self.assertIn("Starting", out)

    def test_do_not_wait(self):
        for comments, says in (([], "Not asked"), ([comment(ASK, 6)], "Not accepted"),
                               ([comment(ASK, 60), lease("dot", 45)], "Not accepted"),
                               ([comment(ASK, 6), lease("grok")], "Not accepted"),
                               ([comment(ASK, 1, who="NONE")], "Not asked"),
                               ([comment(ASK, 6), dict(lease("dot"), author_association="NONE")], "Not accepted"),
                               ([comment(ASK.replace(" Round 1.", ""))], "Not asked")):
            code, out = self.status(*comments)
            self.assertEqual(code, 1)
            self.assertIn(says, out)


if __name__ == "__main__":
    unittest.main()
