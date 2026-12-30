"""Offline tests for the Grok starter. Run: python3 tools/post-result/test_start_grok.py

The address is a small server on this machine, so the real web client runs, redirects and lost answers too.
"""
import argparse
import contextlib
import io
import json
import os
import re
import sys
import tempfile
import threading
import unittest
from http.server import BaseHTTPRequestHandler, HTTPServer
from unittest import mock

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import start_grok  # noqa: E402
import test_wake as fake  # noqa: E402
import wake  # noqa: E402

HEAD = "a" * 40
REPO = "Sky-High-Infinite-Techwork/Questing"
KEY = "test-key-not-real"
ROUTINE = "0f0f0f0f-1111-4222-8333-abcdefabcdef"  # not a real one
PLACE = "https://api2.cursor.sh"
PATH = "/automations/webhook/"
STARTED = (200, '{"success":true,"runUuid":"1"}')


def ask_text(roles=("critic", "shield", "probe"), head=HEAD, pr=28, number=1, sign_as=None):
    """The ask that wake.py really writes, so the two can't drift apart."""
    return wake.build_ask(argparse.Namespace(to="grok", sender="duet", pr=pr, sha=head, round=number, roles=list(roles),
                                             details=None), sign_as=sign_as)


class Board(fake.Board):
    """The fake GitHub of wake.py's tests. It can also take the rocket off, and run something when a kind of read comes."""
    then, no_delete = None, False

    def __call__(self, method, path, token, body=None):
        if self.then and self.then[0] in path:
            then, self.then = self.then[1], None
            then()
        if method == "DELETE" and "/reactions/" in path:
            if self.no_delete:
                raise wake.pr.Refused("GitHub answered 502", status=502)
            self.rockets.discard(int(path.split("/")[-3]))
            return None
        return super().__call__(method, path, token, body)


class StartGrok(unittest.TestCase):
    def setUp(self):
        self.received, self.answer = [], STARTED
        case = self

        class Address(BaseHTTPRequestHandler):
            def do_POST(self):
                body = self.rfile.read(int(self.headers["Content-Length"]))
                if self.path.endswith("/reactions"):
                    return self.rocket(int(self.path.split("/")[-2]), json.loads(body))
                case.received.append((self.path, self.headers["Authorization"], json.loads(body)))
                if case.answer is None:  # hang up without an answer
                    return
                status, text = case.answer
                self.send_response(status)
                if 300 <= status < 400:
                    self.send_header("Location", "/elsewhere")
                self.end_headers()
                self.wfile.write(text.encode())

            def rocket(self, comment, body):
                case.assertEqual(("Bearer t", {"content": "rocket"}), (self.headers["Authorization"], body))
                status = case.rocket_answer or (200 if comment in case.board.rockets else 201)
                if status == 201:
                    case.board.rockets.add(comment)
                    case.marked += 1
                    case.while_marking()
                self.send_response(status)
                self.end_headers()
                self.wfile.write(json.dumps({"id": case.rocket_id}).encode())

            def do_GET(self):
                case.received.append((self.path, self.headers["Authorization"], None))
                self.send_response(200)
                self.end_headers()
                self.wfile.write(STARTED[1].encode())

            def log_message(self, *args):
                pass

        server = HTTPServer(("127.0.0.1", 0), Address)
        threading.Thread(target=server.serve_forever, args=(0.01,), daemon=True).start()
        self.addCleanup(server.server_close)
        self.addCleanup(server.shutdown)
        self.local = "http://127.0.0.1:%d" % server.server_port
        self.marked = 0
        self.rocket_answer, self.rocket_id, self.while_marking = None, 5, lambda: None
        self.comment = fake.comment(ask_text())
        self.issue = {"number": 28, "pull_request": {"url": "x"}}
        self.new_board()

    def new_board(self, *others, **fields):
        self.board = Board([self.comment, *others], **fields)
        self.board.rockets = set()

    def run_it(self, **secrets):
        """Runs the whole script. The web client swaps the two outside addresses for the local one."""
        env = {"GROK_WAKE_URL": PLACE + PATH + ROUTINE, "GROK_WAKE_KEY": KEY, "GITHUB_REPOSITORY": REPO,
               "GITHUB_TOKEN": "t", "GH_TOKEN": "", "no_proxy": "127.0.0.1"}
        env.update(secrets)
        real = start_grok.urllib.request.Request

        def local(url, **kwargs):
            for outside in (PLACE, start_grok.pr.API):
                url = url.replace(outside, self.local)
            self.assertTrue(url.startswith(self.local), url)
            return real(url, **kwargs)

        with tempfile.TemporaryDirectory() as folder:
            env["GITHUB_EVENT_PATH"] = os.path.join(folder, "event.json")
            with open(env["GITHUB_EVENT_PATH"], "w", encoding="utf-8") as saved:
                json.dump({"comment": self.comment, "issue": self.issue}, saved)
            out = io.StringIO()
            with mock.patch.dict(os.environ, env), contextlib.redirect_stdout(out), contextlib.redirect_stderr(out), \
                    mock.patch.object(start_grok.urllib.request, "Request", local), \
                    mock.patch.object(start_grok.pr, "api", self.board):
                code = start_grok.main()
        self.assertNotIn(KEY, out.getvalue())
        self.assertNotIn(ROUTINE, out.getvalue())
        return code, out.getvalue()

    def assert_skipped(self, why):
        code, out = self.run_it()
        self.assertEqual((0, []), (code, self.received))
        self.assertIn("Nothing was sent.", out)
        self.assertIn(why, out)

    def assert_failed(self, why, sent=1, **secrets):
        code, out = self.run_it(**secrets)
        self.assertEqual((1, sent), (code, len(self.received)))
        self.assertIn("::error::", out)
        self.assertIn(why, out)

    def test_a_real_ask_sends_the_number_head_and_roles_once(self):
        code, out = self.run_it()
        self.assertEqual(0, code)
        # The address only took the ask, so nothing here may say that a review began.
        self.assertIn("Grok's routine took the ask on PR #28 for critic, shield, probe. Its lease on the pull request shows "
                      "when a review starts.", out)
        self.assertEqual([(PATH + ROUTINE, "Bearer " + KEY, {
            "event": "review_asked", "repo": REPO, "pr": 28, "head": HEAD, "seat": "grok", "round": 1,
            "roles": ["critic", "shield", "probe"],
            "ask": "https://github.com/%s/pull/28#issuecomment-%d" % (REPO, self.comment["id"])})], self.received)

    def test_an_ask_for_one_role_names_only_that_role(self):
        self.comment["body"] = ask_text(["probe"])
        self.run_it()
        self.assertEqual(["probe"], self.received[0][2]["roles"])

    def test_nothing_is_sent_while_a_secret_is_missing(self):
        for name in ("GROK_WAKE_URL", "GROK_WAKE_KEY"):
            with self.subTest(name):
                code, out = self.run_it(**{name: " "})
                self.assertEqual((0, []), (code, self.received))
                self.assertIn("not both set", out)

    def test_an_outside_comment_starts_nobody(self):
        for who in ("NONE", "CONTRIBUTOR", "FIRST_TIME_CONTRIBUTOR", None):
            with self.subTest(who):
                self.comment["author_association"] = who
                self.assert_skipped("not from an owner")

    def test_a_quote_or_another_seats_ask_starts_nobody(self):
        for body in ("> " + ask_text(), "Look:\n" + ask_text(), ask_text().replace("[wake grok]", "[wake dot]"), None):
            with self.subTest(body and body[:20]):
                self.comment["body"] = body
                self.assert_skipped("doesn't start with [wake grok]")

    def test_an_ask_on_an_issue_starts_nobody(self):
        del self.issue["pull_request"]
        self.assert_skipped("on an issue")

    def test_a_comment_that_wake_py_did_not_write_for_this_pull_request_starts_nobody(self):
        real = ask_text()
        for body in ("[wake grok] please", ask_text(head="a" * 39), real.replace("probe roles", "boss roles"),
                     real.replace(" Head ", "\n Head "),  # only the first line counts
                     ask_text(pr=29), real.replace("provider grok", "provider gpt"),
                     real.replace("Round 1.", "Round 0."), real.replace("Round 1.", "Round 7."),
                     real.replace("Round 1.", "Round 01."), ask_text(["critic", "critic"]),
                     real.replace("marked final", "marked final or not"), real.replace("green on this head.", "red."),
                     real.split("\n")[0], real.replace(wake.ask_marker("grok", HEAD), wake.ask_marker("dot", HEAD)),
                     real.replace(wake.ask_marker("grok", HEAD), wake.ask_marker("grok", "b" * 40))):
            with self.subTest(body[:150]):
                self.comment["body"] = body
                self.assert_skipped("not an ask that tools/post-result/wake.py wrote")

    def test_an_ask_that_names_the_wrong_seat_for_this_pull_request_starts_nobody(self):
        for seat in ("grok-2", "dot"):
            with self.subTest(seat):
                self.comment["body"] = ask_text(sign_as=seat)
                self.assert_skipped("a seat that can't review")

    def test_the_same_event_again_sends_nothing(self):
        self.run_it()
        self.received.clear()
        self.assert_skipped("already sent once")

    def test_an_unclear_answer_keeps_the_mark_and_a_refusal_takes_it_off(self):
        self.answer = None
        self.run_it()
        self.received.clear()
        self.assert_skipped("already sent once")
        self.new_board()
        self.answer = (401, "")
        self.assert_failed("Fix that, then run this again.")
        self.answer = STARTED
        self.assertEqual(0, self.run_it()[0])
        self.assertEqual(2, len(self.received))

    def test_a_mark_that_stays_after_a_refusal_is_told(self):
        self.answer, self.board.no_delete = (401, ""), True
        self.assert_failed("The rocket is still on the ask")

    def test_no_mark_means_no_send(self):
        for status in (403, 500):
            with self.subTest(status):
                self.rocket_answer = status
                self.assert_failed("GitHub answered %d when the ask was marked" % status, sent=0)

    def test_a_changed_or_deleted_ask_starts_nobody(self):
        for now in ([], [dict(self.comment, body=ask_text(["probe"]))]):
            with self.subTest(len(now)):
                self.board.comments = now
                self.assert_skipped("changed or deleted")

    def test_an_old_ask_starts_nobody(self):
        self.comment["created_at"] = fake.ago(121)
        self.assert_skipped("moved to the next seat")

    def test_a_newer_ask_takes_over_only_the_roles_it_names(self):
        self.new_board(fake.comment(ask_text(["critic", "shield"])))
        self.run_it()
        self.assertEqual(["probe"], self.received[0][2]["roles"])
        self.received.clear()
        self.new_board(fake.comment(ask_text()))
        self.assert_skipped("in a newer ask")

    def test_an_ask_with_another_round_than_the_first_starts_nobody(self):
        first = self.comment
        self.comment = fake.comment(ask_text(number=2))
        self.new_board()
        self.board.comments.insert(0, first)
        self.assert_skipped("another round")

    def test_more_asks_than_wake_py_allows_start_nobody(self):
        for earlier, sent in ((1, 1), (2, 0)):
            with self.subTest(earlier):
                self.received.clear()
                before = [fake.comment(ask_text(), 60) for _ in range(earlier)]
                self.comment = fake.comment(ask_text())
                self.new_board()
                self.board.comments[:0] = before
                self.run_it()
                self.assertEqual(sent, len(self.received))

    def test_a_role_that_is_taken_is_left_out(self):
        for what in (fake.lease("grok"), fake.lease("dot"), fake.result("dot", 1)):  # its own, and another seat's
            with self.subTest(what["body"][:80]):
                self.received.clear()
                self.new_board(what)
                self.run_it()
                self.assertEqual(["shield", "probe"], self.received[0][2]["roles"])
        self.received.clear()
        self.comment["body"] = ask_text(["critic"])
        self.new_board(fake.result("dot", 1))
        self.assert_skipped("Every role in the ask is taken")

    def test_a_risky_pull_request_has_two_places(self):
        self.new_board(fake.result("dot", 1), risky=True)
        self.run_it()
        self.assertEqual(["critic", "shield", "probe"], self.received[0][2]["roles"])
        self.received.clear()
        self.new_board(fake.lease("grok"), risky=True)  # a place is free, but Grok has this role already
        self.run_it()
        self.assertEqual(["shield", "probe"], self.received[0][2]["roles"])
        self.received.clear()
        failed = fake.result("dot", 1)
        failed["body"] = failed["body"].replace("Verdict: pass", "Verdict: fail")
        self.new_board(failed, risky=True)
        self.run_it()
        self.assertEqual(["shield", "probe"], self.received[0][2]["roles"])

    def test_a_seat_that_is_off_or_built_it_starts_nobody(self):
        for change, risky in (({"available": False}, False), ({"may_review": False}, False), ({"may_review_risky": False}, True)):
            with self.subTest(change), mock.patch.dict(wake.SEATS["grok"], change):
                self.new_board(risky=risky)
                self.assert_skipped("Grok may not take this now")
        built = "Builder seat: grok\nBuilder provider: grok\nBuilder model: grok-4.7"
        self.new_board(body=built, claim=built)
        self.assert_failed("seat grok built this PR", sent=0)

    def test_pause_all_and_checks_that_are_not_green_start_nobody(self):
        self.new_board(paused=[9])
        self.assert_failed("pause-all", sent=0)
        self.new_board(checks=fake.GREEN[:1])
        self.assert_skipped("haven't passed on this head: full-checks")
        self.new_board(checks=[fake.GREEN[0], dict(fake.GREEN[1], conclusion="failure")])
        self.assert_failed("full-checks ended with failure", sent=0)

    def test_a_pull_request_with_no_known_builder_starts_nobody(self):
        self.new_board(claim=None)
        self.assert_failed("PR #28 has no linked job issue with a claim", sent=0)

    def test_the_same_builder_check_as_every_review_is_run(self):
        with mock.patch.object(start_grok.pr, "check_not_builder", side_effect=start_grok.pr.Refused("It built this.")):
            self.assert_failed("It built this.", sent=0)

    def test_words_from_outside_cannot_start_a_line_in_the_log(self):
        name = "evil\n::error::made up\r::stop-commands::x\u2028::error::50%"
        self.new_board(checks=[*fake.GREEN, {**fake.GREEN[1], "name": name, "status": "in_progress", "conclusion": None}])
        for kind, error in (("notice", None), ("error", start_grok.pr.Refused(name))):
            with self.subTest(kind), mock.patch.object(wake, "unfinished_checks", side_effect=error, return_value=([name], [])):
                out = self.run_it()[1]
                self.assertEqual(1, len(out.splitlines()), out)
                self.assertTrue(out.startswith("::%s::" % kind), out)
                self.assertIn("evil ::error::made up ::stop-commands::x ::error::50%25", out)

    def test_a_push_or_a_close_while_it_checks_starts_nobody(self):
        for change, why in (({"head": {"sha": "b" * 40, "ref": "work"}}, "older head"), ({"state": "closed"}, "closed")):
            with self.subTest(why):
                self.new_board()
                self.board.then = ("/issues/28/comments", lambda change=change: self.board.pull.update(change))
                self.assert_skipped(why)
                self.assertEqual(0, self.marked)  # an ask that can't be sent is never marked

    def test_what_changes_while_the_ask_is_being_marked_counts(self):
        def push():
            self.board.pull["head"] = {"sha": "b" * 40, "ref": "work"}

        for change, why in ((push, "older head"), (lambda: self.board.pull.update(state="closed"), "closed"),
                            (lambda: self.board.comments.clear(), "changed or deleted"),
                            (lambda: self.board.comments.extend(fake.result("dot", 1, role) for role in ("critic", "shield", "probe")),
                             "Every role in the ask is taken")):
            with self.subTest(why):
                self.new_board()
                self.while_marking = change
                self.assert_skipped(why)
                self.assertEqual(set(), self.board.rockets)
        self.new_board()  # and a push in the middle of that second look
        self.while_marking = lambda: setattr(self.board, "then", ("/issues/28/comments", push))
        self.assert_skipped("older head")
        self.new_board()
        self.while_marking = lambda: self.board.paused.append(9)
        self.board.paused = []
        self.assert_failed("pause-all", sent=0)
        self.assertEqual(set(), self.board.rockets)
        self.new_board()
        self.while_marking = lambda: self.board.comments.append(fake.lease("dot"))
        self.assertEqual(0, self.run_it()[0])
        self.assertEqual(["shield", "probe"], self.received[0][2]["roles"])

    def test_a_mark_without_an_id_sends_nothing(self):
        # Without its id the mark can't be taken off again.
        self.rocket_id = None
        self.assert_failed("GitHub gave no clear answer when the ask was marked as sent. Grok was not started.", sent=0)

    def test_the_key_goes_to_no_other_address(self):
        good = PLACE + PATH + ROUTINE
        start_grok.check_address(good)
        for url in ("http" + good[5:], good[8:], "https://other.cursor.sh" + PATH + ROUTINE, "https://cursor.sh" + PATH + ROUTINE,
                    "https://x.ai", "https://grok.com:/", "https://api2.cursor.sh.evil.test" + PATH + ROUTINE,
                    "https://api2xcursor.sh" + PATH + ROUTINE, "https://evil.test/" + good, "https://api2.cursor.sh@evil.test" + PATH + ROUTINE,
                    "https://me:pw@api2.cursor.sh" + PATH + ROUTINE, PLACE + ":" + PATH + ROUTINE, PLACE + ":443" + PATH + ROUTINE,
                    PLACE + ":8443" + PATH + ROUTINE, PLACE, PLACE + PATH, PLACE + "/unrelated", PLACE + "/v1" + PATH + ROUTINE,
                    PLACE + "/automations/" + ROUTINE, good + "/", good + "/x", good + "0", good[:-1], good + "?a=1", good + "?", good + "#a",
                    good + "#", PLACE + PATH + "../" + ROUTINE, PLACE + PATH + "g" + ROUTINE[1:], good.replace("cursor", "cur\tsor"),
                    good.replace("cursor", "cur\nsor"), good + "\nx", good.replace("0f", "\u0660f", 1)):
            with self.subTest(url), mock.patch.object(start_grok, "send") as sender:
                self.assert_failed("is not the address of a Grok Bot routine", sent=0, GROK_WAKE_URL=url)
                sender.assert_not_called()
                self.assertEqual((set(), 0), (self.board.rockets, self.marked))

    def test_a_pull_request_that_needs_no_review_starts_nobody(self):
        for change in ({"state": "closed"}, {"draft": True}, {"base": {"ref": "section/posting"}}):
            with self.subTest(change), mock.patch.dict(self.board.pull, change):
                self.assert_skipped("closed, a draft, or doesn't go into main")

    def test_an_ask_for_an_older_head_starts_nobody(self):
        self.board.pull["head"]["sha"] = "b" * 40
        self.assert_skipped("older head")

    def test_a_refusal_fails_and_says_grok_was_not_started(self):
        for status, why in ((400, "its routine is switched off, or didn't accept the ask"), (401, "the key is wrong"),
                            (403, "the key may not start it"), (404, "there is no routine at this address"), (429, "it had too many asks this hour")):
            with self.subTest(status):
                self.received.clear()
                self.answer = (status, "Automation %s is disabled" % ROUTINE)
                self.board.rockets.clear()
                self.assert_failed("answered %d: %s. Grok was not started." % (status, why))
                self.assertEqual(set(), self.board.rockets)

    def test_an_unclear_answer_fails_says_so_and_is_not_sent_again(self):
        # A 303 can mean "taken, look over there", and a 408 or 409 can come after the work began. No redirect is followed.
        for answer in (None, *((status, "x") for status in (202, 204, 301, 302, 303, 307, 308, 402, 408, 409, 418, 500, 503))):
            with self.subTest(answer):
                self.received.clear()
                self.new_board()
                self.answer = answer
                self.assert_failed("Grok may have started.")
                self.received.clear()
                self.assert_skipped("already sent once")

    def test_a_secret_written_wrong_fails_without_sending(self):
        self.assert_failed("is not written right", sent=0, GROK_WAKE_KEY="two\nlines")

    def test_github_refusing_the_read_fails_without_sending(self):
        with mock.patch.object(self, "board", side_effect=start_grok.pr.Refused("GitHub answered 502")):
            self.assert_failed("GitHub answered 502", sent=0)


class Workflow(unittest.TestCase):
    def test_it_runs_mains_code_and_can_write_only_the_rocket(self):
        with open(os.path.join(HERE, "..", "..", ".github", "workflows", "start-grok.yml"), encoding="utf-8") as file:
            text = file.read()
        self.assertIn("ref: main\n", text)
        self.assertIn("persist-credentials: false\n", text)
        # The ask is a pull request's comment. Tried on GitHub: `issues: write` gets a 403 for a rocket there.
        self.assertIn("\npermissions:\n  contents: read\n  pull-requests: write\n  issues: read\n  checks: read\n\n", text)
        self.assertEqual(1, text.count("permissions:"))
        # Only a new comment starts it, and only one from the team on a pull request.
        self.assertIn("on:\n  issue_comment:\n    types: [created]\n\n", text)
        condition = " ".join(text.split("    if: >-\n")[1].split("    runs-on:")[0].split())
        self.assertEqual("github.repository == 'Sky-High-Infinite-Techwork/Questing' && github.event.issue.pull_request && "
                         "startsWith(github.event.comment.body, '[wake grok]') && contains(fromJSON('[\"OWNER\", \"MEMBER\", "
                         "\"COLLABORATOR\"]'), github.event.comment.author_association)", condition)
        # A comment's words may only be compared, never put into a command.
        self.assertEqual([], re.findall(r"\$\{\{(?! secrets\.GROK_WAKE_(?:URL|KEY) | github\.token | github\.event\.comment\.id ).*", text))


if __name__ == "__main__":
    unittest.main()
