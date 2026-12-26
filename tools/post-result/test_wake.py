"""Offline tests for wake.py. Run: python3 tools/post-result/test_wake.py"""
import contextlib
import http.client
import io
import itertools
import os
import sys
import unittest
from datetime import datetime, timedelta, timezone
from unittest import mock

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import wake  # noqa: E402

HEAD = "a" * 40


def ago(minutes):
    return (datetime.now(timezone.utc) - timedelta(minutes=minutes)).strftime("%Y-%m-%dT%H:%M:%SZ")


GREEN = [{"name": n, "status": "completed", "conclusion": "success", "completed_at": ago(m)}
         for n, m in (("soft-checks", 130), ("full-checks", 120))]


IDS = itertools.count(1)


def comment(body, minutes_ago=0, who="MEMBER"):
    return {"id": next(IDS), "body": body, "author_association": who, "created_at": ago(minutes_ago)}


def lease(seat, minutes_ago=0):
    return comment("%s\nSeat: %s\nProvider: gpt" % (wake.pr.lease_marker("critic", HEAD), seat), minutes_ago)


def result(seat, minutes_ago=60, role="critic"):
    return comment("%s\nSeat: %s\nProvider: gpt\nModel: gpt-6\nVerdict: pass" %
                   (wake.pr.result_marker(role, HEAD, seat), seat), minutes_ago)


DOT_BUILT = {"body": "Builder seat: dot", "claim": "Builder seat: dot"}
ASK = "[wake dot] Please review PR #28 as seat dot, provider gpt, for the critic role. Head %s. Round 1." % HEAD


class Board:
    """A fake GitHub that remembers every change, in order."""

    def __init__(self, comments=(), labels=(), checks=GREEN, base="main", draft=False, state="open", paused=(),
                 body="Builder seat: duet\nBuilder provider: claude", claim="Builder seat: duet", risky=False):
        self.claims = [comment("[claim]\n" + claim)] if claim else []
        self.comments, self.checks, self.paused, self.changes = list(comments), checks, paused, []
        self.pull = {"head": {"sha": HEAD}, "base": {"ref": base}, "state": state, "merged": False, "draft": draft,
                     "body": body + ("\nRisky: yes" if risky else "") + "\n\nFixes #5",
                     "labels": [{"name": n} for n in labels]}

    def __call__(self, method, path, token, body=None):
        if path == "/graphql":
            raise wake.pr.Refused("blocked", status=403)
        if method != "GET":
            self.changes.append((method, path.split("/issues/28/")[1], body))
            return {"html_url": "https://example.test/1", "id": 2}
        if "labels=pause-all" in path:
            return [{"number": n} for n in self.paused]
        if "/check-runs" in path:
            return {"check_runs": self.checks}
        if "/issues/5/comments" in path:
            return self.claims
        if path.endswith("/issues/5"):
            return {"number": 5, "body": "", "labels": []}
        if "/timeline" in path or "/files" in path:
            return []
        if "/comments" in path:
            return self.comments
        if path.endswith("/pulls/28"):
            return self.pull
        raise AssertionError("unexpected call " + path)


class Live(Board):
    """A board where changes stick, and one chosen step breaks once: (step, error, whether it went through anyway)."""
    fail = None

    def __call__(self, method, path, token, body=None):
        if method == "GET" or path == "/graphql":
            return super().__call__(method, path, token, body)
        broken = self.fail if self.fail and self.fail[0] == len(self.changes) else None
        if broken:
            self.fail = None
        if not broken or broken[2]:
            answer = super().__call__(method, path, token, body)
            if path.endswith("/comments"):
                self.comments.append(comment(body["body"]))
            elif method == "DELETE":
                self.pull["labels"] = [n for n in self.pull["labels"] if n["name"] != "wake:duet"]
            else:
                self.pull["labels"] = self.pull["labels"] + [{"name": n} for n in body["labels"]]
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
        board = Board(labels=["wake:duet"], **DOT_BUILT)
        self.assertEqual(send(board, to="duet", sender="dot")[0], 0)
        self.assertEqual([c[:2] for c in board.changes],
                         [("DELETE", "labels/wake%3Aduet"), ("POST", "comments"), ("POST", "labels")])

    def test_a_failed_step_is_reported_and_a_retry_finishes_the_job(self):
        """Break each step in turn, both when GitHub refuses it and when it goes through but the answer is lost."""
        for to, labels in (("duet", ["wake:duet"]), ("duet", []), ("dot", []), ("grok", [])):
            sender, built = ("dot", DOT_BUILT) if to == "duet" else ("duet", {})
            clean = Board(labels=labels, **built)
            self.assertEqual(send(clean, to=to, sender=sender)[0], 0)
            for step in range(len(clean.changes)):
                for error, applied, says in ((wake.pr.Refused("no", status=403), False, "failed (GitHub answered 403)"),
                                             (wake.pr.Refused("no", status=502), True, "may not have gone through"),
                                             (TimeoutError("slow"), True, "may not have gone through")):
                    with self.subTest(to=to, labels=labels, step=step, says=says, applied=applied):
                        board = Live(labels=labels, **built)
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
        self.assertEqual(wake.Work(posted, "dot", HEAD).taken, {})

    def test_grok_needs_only_the_comment(self):
        board = Board()
        self.assertEqual(send(board, to="grok")[0], 0)
        self.assertEqual([c[1] for c in board.changes], ["comments"])

    def test_every_field_is_required(self):
        for field in ("pr", "sha", "to", "from", "round"):
            self.refused(Board(), "--" + field, **{field: None} if field != "from" else {"sender": None})

    def test_bad_fields(self):
        self.refused(Board(), "round must be", round="7")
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
        self.refused(Board(checks=GREEN[1:]), "soft-checks")
        self.assertEqual(send(Board(), round="6")[0], 0)

    def test_a_push_during_the_checks_stops_the_ask(self):
        class Moves(Board):
            def __call__(self, method, path, token, body=None):
                answer = super().__call__(method, path, token, body)
                if "/check-runs" in path:
                    self.pull["head"] = {"sha": "b" * 40}
                return answer
        self.refused(Moves(), "not the head")

    def test_a_pr_that_can_not_be_reviewed(self):
        self.refused(Board(draft=True), "draft")
        self.refused(Board(state="closed"), "not open")
        self.refused(Board(base="section/accounts"), "part PR")
        self.refused(Board(paused=[9]), "pause-all")
        self.refused(Board(body="Builder seat: dot-2"), "built this PR")

    def test_who_built_it_comes_from_the_job_claim_like_the_lease(self):
        self.refused(Board(claim="Builder seat: dot"), "built PR #28")
        self.refused(Board(claim="Builder seat: dot-2"), "built this PR")
        self.refused(Board(claim=None), "Nothing was posted")

    def test_one_checker_does_not_fill_both_places_on_a_risky_pr(self):
        one = [lease("duet-5")]
        two = one + [lease("grok")]
        self.assertEqual(send(Board(one, risky=True))[0], 0)
        self.refused(Board(two, risky=True), "every critic place on this head is taken (duet-5, grok)")
        self.assertEqual(send(Board(two, risky=True), roles="shield,probe")[0], 0)
        self.refused(Board(one), "every critic place on this head is taken (duet-5)")
        shield = [dict(c, body=c["body"].replace("role=critic", "role=shield")) for c in two]
        self.refused(Board(shield, risky=True), "every shield place on this head is taken")

    def test_a_result_fills_the_only_place_after_its_lease_ran_out(self):
        self.refused(Board([result("duet-5")]), "already has 1 critic result")
        self.assertEqual(send(Board([result("duet-5")], risky=True))[0], 0)

    def test_an_empty_answer_is_a_named_step(self):
        class Empty(Board):
            def __call__(self, method, path, token, body=None):
                answer = super().__call__(method, path, token, body)
                return None if method == "POST" else answer
        code, out = send(Empty(), to="grok")
        self.assertEqual(code, 1)
        self.assertIn("Posting the ask may not have gone through", out)

    def test_a_failed_head_is_not_reviewed_again(self):
        failed = result("duet-5")
        failed["body"] = failed["body"].replace("Verdict: pass", "Verdict: fail")
        self.refused(Board([failed], risky=True), "Review the fix on a new head")

    def test_no_second_ask_for_the_same_head(self):
        self.refused(Board([comment(ASK, 90)], labels=["wake:dot"]), "already has a complete ask")
        self.refused(Board([lease("dot")]), "already has this head")
        self.refused(Board([result("dot-2")]), "already has this head")

    def test_an_ask_that_could_not_start_anyone_does_not_block(self):
        bad = [comment(ASK.replace(old, new)) for old, new in (
            (" Round 1.", ""), ("Round 1", "Round 0"), ("Round 1", "Round 7"), ("Round 1", "Round 12"),
            ("#28", "#281"), (HEAD, "b" * 40), (HEAD, HEAD + "a"), ("the critic role", "review"),
            ("as seat dot, ", ""), ("seat dot", "seat grok"), (", provider gpt", ""),
            ("provider gpt", "provider grok"))]
        bad += [comment(ASK, who="NONE"), comment("This did not work:\n" + ASK), comment(ASK, 121)]
        for old in bad:
            with self.subTest(old["body"], at=old["created_at"]):
                self.assertEqual(send(Board([old], labels=["wake:dot"]))[0], 0)
                code, out = run(Board([old], labels=["wake:dot"]), "status", "--pr", "28", "--to", "dot")
                self.assertEqual((code, out[:9]), (1, "Not asked"))

    def test_an_ask_without_the_label_does_not_block(self):
        board = Board([comment(ASK, 3)])
        self.assertEqual(run(board, "status", "--pr", "28", "--to", "dot")[0], 1)
        self.assertEqual(send(board)[0], 0)
        self.assertEqual([c[1] for c in board.changes], ["labels", "comments"])

    def test_a_role_the_seat_left_can_be_asked_for_again_but_only_once(self):
        """Dot posted one of three results on PR 157, and its other leases ran out."""
        board = Live([comment(ASK, 70), lease("dot", 65), result("dot")], labels=["wake:dot"], risky=True)
        self.refused(board, "critic result by dot")
        self.assertEqual(send(board, roles="shield,probe")[0], 0)
        self.assertEqual([c[1] for c in board.changes], ["comments"])
        board.changes = []
        self.refused(board, "already has a complete ask", roles="shield,probe")
        self.refused(board, "already has a complete ask", roles="probe")

    def test_a_seat_that_is_still_working_is_left_alone(self):
        for busy in ([lease("dot", 20)], [lease("dot", 40), result("dot", 3)]):
            self.refused(Board([comment(ASK, 50)] + busy, risky=True), "still working", roles="shield,probe")

    def test_sending_twice_never_wakes_twice(self):
        old = [[], [comment(ASK, 125)], [comment(ASK, 50), lease("dot", 45)], [comment(ASK, 50), result("dot", 40)]]
        for comments, labels, to in itertools.product(old, ([], ["wake:dot", "wake:duet"]), sorted(wake.SEATS)):
            with self.subTest(to=to, labels=labels, comments=len(comments)):
                built = DOT_BUILT if to == "duet" else {}
                board = Live(comments, labels=labels, risky=True, **built)
                sender = "dot" if to == "duet" else "duet"
                self.assertEqual(send(board, to=to, sender=sender, roles="shield,probe")[0], 0)
                board.changes = []
                self.refused(board, "already has a complete ask", to=to, sender=sender, roles="shield,probe")

    def test_an_ask_from_the_second_the_checks_went_green_counts(self):
        ask = dict(comment(ASK), created_at=GREEN[1]["completed_at"])
        self.refused(Board([ask], labels=["wake:dot"]), "already has a complete ask")

    def test_running_a_check_again_does_not_make_the_ask_early(self):
        again = GREEN + [dict(GREEN[1], completed_at=ago(5))]
        self.refused(Board([comment(ASK, 30)], labels=["wake:dot"], checks=again), "already has a complete ask")

    def test_a_lost_connection_while_reading_posts_nothing(self):
        for error in (TimeoutError("slow"), http.client.IncompleteRead(b"")):
            class Lost(Board):
                def __call__(self, method, path, token, body=None):
                    if "/issues/28/comments" in path:
                        raise error
                    return super().__call__(method, path, token, body)
            self.refused(Lost(), "lost the connection")

    def test_a_hand_written_ask_counts_wherever_its_fields_are(self):
        """The shape dot's listener accepted on PR 142."""
        by_hand = ("[wake dot] Please code review this pull request as seat dot, provider gpt.\n\n"
                   "- PR: #28, into main.\n- Commit: %s\n- Roles: critic, shield, probe.\n- **Round:** 1" % HEAD)
        self.refused(Board([comment(by_hand)], labels=["wake:dot"]), "already has a complete ask")
        for missing in ("#28", HEAD, "critic, shield, probe", "**Round:** 1"):
            self.assertEqual(send(Board([comment(by_hand.replace(missing, "?"))], labels=["wake:dot"]))[0], 0, missing)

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
        self.refused(Board([posted], labels=["wake:dot"]), "already has a complete ask")


class StatusTests(unittest.TestCase):
    def status(self, *comments, **more):
        roles = ("--roles", more["roles"]) if more else ()
        return run(Board(comments, labels=["wake:dot"], risky=True), "status", "--pr", "28", "--to", "dot", *roles)

    def test_accepted(self):
        for taken in (lease("dot"), lease("dot-2"), result("dot", 2)):
            code, out = self.status(comment(ASK, 40), taken)
            self.assertEqual(code, 0)
            self.assertIn("Accepted: critic", out)
            self.assertIn("Not taken yet: shield, probe.", out)
        done = [result("dot", 30, role) for role in ("critic", "shield", "probe")]
        self.assertEqual(self.status(comment(ASK, 40), *done), (0, "Accepted: critic result by dot, shield result by "
                                                                "dot, probe result by dot on aaaaaaaa.\n"))
        self.assertEqual(self.status(comment(ASK, 40), done[0], roles="critic")[0], 0)

    def test_a_seat_that_left_some_roles_is_not_waited_for(self):
        part = [comment(ASK, 60), result("dot", 40)]
        code, out = self.status(*part)
        self.assertEqual(code, 1)
        self.assertIn("Partly done: critic result by dot on aaaaaaaa. Not taken: shield, probe.", out)
        self.assertIn("Not asked", out)
        self.assertEqual(self.status(*part, comment(ASK, 2))[0], 0)
        self.assertEqual(self.status(*part, comment(ASK, 6))[0], 1)

    def test_grok_needs_no_label(self):
        ask = ASK.replace("dot", "grok").replace("gpt", "grok")
        self.assertEqual(run(Board([comment(ask, 2)]), "status", "--pr", "28", "--to", "grok")[0], 0)

    def test_just_asked(self):
        code, out = self.status(comment(ASK, 2))
        self.assertEqual(code, 0)
        self.assertIn("Starting", out)

    def test_do_not_wait(self):
        for comments, says in (([], "Not asked"), ([comment(ASK, 6)], "Not accepted"),
                               ([comment(ASK, 60), lease("dot", 45)], "Not asked"),
                               ([comment(ASK, 6), lease("grok")], "Not accepted"),
                               ([comment(ASK, 1, who="NONE")], "Not asked"),
                               ([comment(ASK, 6), dict(lease("dot"), author_association="NONE")], "Not accepted"),
                               ([comment(ASK.replace(" Round 1.", ""))], "Not asked")):
            code, out = self.status(*comments)
            self.assertEqual(code, 1)
            self.assertIn(says, out)


if __name__ == "__main__":
    unittest.main()
