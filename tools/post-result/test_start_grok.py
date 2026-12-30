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
import wake  # noqa: E402

HEAD = "a" * 40
REPO = "Sky-High-Infinite-Techwork/Questing"
KEY = "test-key-not-real"
ROUTINE = "routine-id-not-real"
STARTED = (200, '{"success":true,"runUuid":"1"}')


def ask_text(roles=("critic", "shield", "probe"), head=HEAD):
    """The ask that wake.py really writes, so the two can't drift apart."""
    return wake.build_ask(argparse.Namespace(to="grok", sender="duet", pr=28, sha=head, round=1, roles=list(roles),
                                             details=None))


class StartGrok(unittest.TestCase):
    def setUp(self):
        self.received, self.answer = [], STARTED
        case = self

        class Address(BaseHTTPRequestHandler):
            def do_POST(self):
                body = self.rfile.read(int(self.headers["Content-Length"]))
                case.received.append((self.path, self.headers["Authorization"], json.loads(body)))
                if case.answer is None:  # hang up without an answer
                    return
                status, text = case.answer
                self.send_response(status)
                if status == 302:
                    self.send_header("Location", "/elsewhere")
                self.end_headers()
                self.wfile.write(text.encode())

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
        self.url = "http://127.0.0.1:%d/%s" % (server.server_port, ROUTINE)
        self.comment = {"id": 7, "body": ask_text(), "author_association": "MEMBER"}
        self.issue = {"number": 28, "pull_request": {"url": "x"}}
        self.pull = {"state": "open", "draft": False, "base": {"ref": "main"}, "head": {"sha": HEAD}}

    def run_it(self, **secrets):
        """Runs the whole script. The https check is met by a name that the web client swaps for the local address."""
        env = {"GROK_WAKE_URL": "https://grok.test/" + ROUTINE, "GROK_WAKE_KEY": KEY, "GITHUB_REPOSITORY": REPO,
               "GITHUB_TOKEN": "t", "GH_TOKEN": "", "no_proxy": "127.0.0.1"}
        env.update(secrets)
        real = start_grok.urllib.request.Request

        def local(url, **kwargs):
            return real(url.replace("https://grok.test/" + ROUTINE, self.url), **kwargs)

        with tempfile.TemporaryDirectory() as folder:
            env["GITHUB_EVENT_PATH"] = os.path.join(folder, "event.json")
            with open(env["GITHUB_EVENT_PATH"], "w", encoding="utf-8") as saved:
                json.dump({"comment": self.comment, "issue": self.issue}, saved)
            out = io.StringIO()
            with mock.patch.dict(os.environ, env), contextlib.redirect_stdout(out), contextlib.redirect_stderr(out), \
                    mock.patch.object(start_grok.urllib.request, "Request", local), \
                    mock.patch.object(start_grok.pr, "get_pull", side_effect=self.get_pull):
                code = start_grok.main()
        self.assertNotIn(KEY, out.getvalue())
        self.assertNotIn(ROUTINE, out.getvalue())
        return code, out.getvalue()

    def get_pull(self, repo, number, token):
        self.assertEqual((REPO, 28, "t"), (repo, number, token))
        return self.pull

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
        self.assertIn("Grok started on PR #28 for critic, shield, probe.", out)
        self.assertEqual([("/" + ROUTINE, "Bearer " + KEY, {
            "event": "review_asked", "repo": REPO, "pr": 28, "head": HEAD, "roles": ["critic", "shield", "probe"],
            "ask": "https://github.com/%s/pull/28#issuecomment-7" % REPO})], self.received)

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

    def test_an_ask_without_a_full_head_or_known_roles_starts_nobody(self):
        for body in ("[wake grok] please", ask_text(head="a" * 39), ask_text().replace("probe roles", "boss roles"),
                     ask_text().replace(" Head ", "\n Head ")):  # only the first line counts
            with self.subTest(body[:60]):
                self.comment["body"] = body
                self.assert_skipped("no full head or no known roles")

    def test_a_pull_request_that_needs_no_review_starts_nobody(self):
        for change in ({"state": "closed"}, {"draft": True}, {"base": {"ref": "section/posting"}}):
            with self.subTest(change), mock.patch.dict(self.pull, change):
                self.assert_skipped("closed, a draft, or doesn't go into main")

    def test_an_ask_for_an_older_head_starts_nobody(self):
        self.pull["head"]["sha"] = "b" * 40
        self.assert_skipped("older head")

    def test_a_refusal_fails_and_says_grok_was_not_started(self):
        for status, why in ((400, "its routine is switched off, or didn't accept the ask"), (401, "the key is wrong"),
                            (404, "it refused the ask"), (429, "it had too many asks this hour")):
            with self.subTest(status):
                self.received.clear()
                self.answer = (status, "Automation %s is disabled" % ROUTINE)
                self.assert_failed("answered %d: %s. Grok was not started." % (status, why))

    def test_a_redirect_is_not_followed(self):
        self.answer = (302, "")
        self.assert_failed("Grok was not started")

    def test_an_unclear_answer_fails_says_so_and_is_not_sent_again(self):
        for answer in (None, (500, "x"), (202, "")):
            with self.subTest(answer):
                self.received.clear()
                self.answer = answer
                self.assert_failed("Grok may have started.")

    def test_a_secret_written_wrong_fails_without_sending(self):
        self.assert_failed("not an https address", sent=0, GROK_WAKE_URL="http://grok.test/" + ROUTINE)
        self.assert_failed("is not written right", sent=0, GROK_WAKE_KEY="two\nlines")

    def test_github_refusing_the_read_fails_without_sending(self):
        with mock.patch.object(self, "get_pull", side_effect=start_grok.pr.Refused("GitHub answered 502")):
            self.assert_failed("GitHub answered 502", sent=0)


class Workflow(unittest.TestCase):
    def test_it_runs_mains_code_with_read_only_access(self):
        with open(os.path.join(HERE, "..", "..", ".github", "workflows", "start-grok.yml"), encoding="utf-8") as file:
            text = file.read()
        self.assertIn("ref: main\n", text)
        self.assertIn("persist-credentials: false\n", text)
        self.assertNotIn("write", text.split("permissions:")[1])
        # A comment's words may only be compared, never put into a command.
        self.assertEqual([], re.findall(r"\$\{\{(?! secrets\.GROK_WAKE_(?:URL|KEY) | github\.token ).*", text))


if __name__ == "__main__":
    unittest.main()
