"""Offline tests for the check that a seat can really reach GitHub: real git, and a server here with a certificate that
nobody trusts. Run: python3 tools/post-result/test_network.py"""
import contextlib
import http.client
import http.server
import io
import os
import re
import shutil
import socket
import ssl
import stat
import subprocess
import sys
import tempfile
import threading
import unittest
import urllib.error
from datetime import datetime, timedelta, timezone
from email.utils import format_datetime
from unittest import mock

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import test_post_result as t  # noqa: E402
import wake  # noqa: E402

pr = t.pr
REAL_ANSWER = pr.api_answer
LEASE = t.L("critic", "dot", "gpt")
BAD = "fatal: unable to access 'https://github.com/a/b.git/': SSL certificate problem: self-signed certificate"
RISKY = ["src/auth/login.ts"]  # two seats check it
MAIN = "d" * 40 + "\trefs/heads/main\n"  # git's answer when all is well
RESET = "fatal: unable to access 'https://github.com/a/b.git/': Connection reset by peer"


class Base(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.root = os.path.realpath(folder.name)
        t.safe_above(self, self.root)
        self.put(FETCH_WAIT=0, get_token=lambda: "test-token", check_git_trust=t.REAL_GIT_TRUST)

    def put(self, **parts):
        for name, value in parts.items():
            patch = mock.patch.object(pr, name, value)
            patch.start()
            self.addCleanup(patch.stop)

    def untrusted_server(self):
        """The address of a server here that shows a certificate it made itself."""
        cert, key = os.path.join(self.root, "cert"), os.path.join(self.root, "key")
        subprocess.run(["openssl", "req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "1", "-subj", "/CN=localhost",
                        "-addext", "subjectAltName=DNS:localhost", "-keyout", key, "-out", cert],
                       check=True, capture_output=True)
        context = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
        context.load_cert_chain(cert, key)
        quiet = type("Quiet", (http.server.BaseHTTPRequestHandler,), {"log_message": lambda *_: None})
        server = http.server.ThreadingHTTPServer(("localhost", 0), quiet)
        server.handle_error = lambda *_: None  # each visitor hangs up, which is the point
        server.socket = context.wrap_socket(server.socket, server_side=True)
        threading.Thread(target=server.serve_forever, daemon=True).start()
        self.addCleanup(server.server_close)
        self.addCleanup(server.shutdown)
        patch = mock.patch.dict(os.environ, {"NO_PROXY": "localhost", "no_proxy": "localhost"})
        patch.start()
        self.addCleanup(patch.stop)
        return "https://localhost:%d" % server.server_port

    def git_answers(self, said, code=128, out=""):
        """Put this in git's place, and count how often it is asked."""
        git = mock.Mock(return_value=subprocess.CompletedProcess([], code, out.encode(), said.encode()))
        self.put(plain_git=git)
        return git

    def git_works(self):
        return self.git_answers("", 0, MAIN)

    def run_tool(self, fake, *args):
        self.put(api=fake, api_answer=getattr(fake, "answer", REAL_ANSWER))
        out, err = io.StringIO(), io.StringIO()
        with contextlib.redirect_stdout(out), contextlib.redirect_stderr(err):
            code = pr.main(list(args))
        return code, out.getvalue(), err.getvalue()

    def lease(self, fake, *more):
        return self.run_tool(fake, *LEASE, "--no-settle", *more)


class GitHub(t.FakeGitHub):
    """The stand-in for GitHub, with reactions on comments. As on GitHub, one login has one reaction of a kind on a comment:
    the first POST gets 201, and a later one gets 200 and the same reaction. All sessions here use one login."""

    def __init__(self, **kw):
        super().__init__(**kw)
        self.claims, self.now, self.lock, self.refuses = {}, datetime.now(timezone.utc).replace(microsecond=0), threading.Lock(), {}

    def __call__(self, method, path, token, body=None):
        with self.lock:
            for (verb, part), error in list(self.refuses.items()):
                if method == verb and part in path:
                    raise error
            found = re.search(r"/issues/comments/(\d+)/reactions/(\d+)$", path)
            if found and method == "DELETE":
                if self.claims.get(int(found.group(1)), {}).get("id") != int(found.group(2)):
                    raise pr.Refused("GitHub answered 404", status=404)
                del self.claims[int(found.group(1))]
                return None
            if method == "GET" and path == "/repos/" + pr.DEFAULT_REPO:
                return {"full_name": pr.DEFAULT_REPO}
            return super().__call__(method, path, token, body)

    def answer(self, method, path, token, body=None):
        ask_id = int(re.search(r"/issues/comments/(\d+)/reactions$", path).group(1))
        assert (method, body) == ("POST", {"content": "confused"})
        with self.lock:
            new = ask_id not in self.claims
            if new:
                self.next_id += 1
                self.claims[ask_id] = {"id": self.next_id, "content": "confused", "created_at": self.now.strftime("%Y-%m-%dT%H:%M:%SZ")}
            return 201 if new else 200, dict(self.claims[ask_id]), self.now

    def notes(self):
        return [c for c in self.comments if "questing-no-connection" in c["body"]]


def comment(number, body):
    return {"id": number, "body": body, "created_at": t.now_iso(), "author_association": "OWNER"}


def ask(number, seat="dot", sha=t.HEAD, roles=("critic",)):
    body = wake.build_ask(wake.argparse.Namespace(
        to=seat, pr=24, sha=sha, roles=list(roles), round=1, sender="duet", details=None))
    return dict(comment(number, body), created_at=t.now_iso(1))


class LeaseTests(Base):
    def test_an_untrusted_certificate_gives_one_note_and_no_lease(self):
        self.put(HISTORY_URL=self.untrusted_server() + "/%s.git")
        fake = GitHub(comments=[ask(1)])
        for _ in range(2):
            code, _, err = self.lease(fake)
            self.assertEqual(code, 1)
            self.assertIn("show your seat as out", err)
        self.assertEqual(len(fake.posted), 1)
        note = fake.posted[0]["body"]
        self.assertTrue(note.startswith("[dot] I can't check this PR now"))
        self.assertEqual(len(note.splitlines()), 1)
        self.assertEqual(pr.leases_for(fake.comments, "critic", t.HEAD), [])

    def test_the_note_hands_the_review_to_the_next_seat_at_once(self):
        self.git_answers(BAD)
        fake = GitHub(comments=[ask(1)])
        asked = wake.argparse.Namespace(pr=24, roles=["critic"])
        built_by_claude = ({"claude-2"}, {"claude"}, set(), False)

        def says():
            return wake.next_step(asked, built_by_claude, False, fake.comments, t.HEAD, {"labels": []})
        self.assertIn("Next: dot", says())
        self.lease(fake)
        self.assertNotIn("Next: dot", says())
        self.assertIn("Next: grok", says())

    def broken_leases(self, fake, *seats, role="critic"):
        self.git_answers(BAD)
        for seat in seats:
            self.assertEqual(self.run_tool(fake, *t.L(role, seat, "gpt"), "--no-settle")[0], 1)
        return [re.search(r"ask=(\w+)", c["body"]).group(1) for c in fake.notes()]

    def test_each_ask_gets_one_answer_from_all_sessions_of_a_seat(self):
        fake = GitHub(comments=[ask(1)])
        self.assertEqual(self.broken_leases(fake, "dot", "dot-2", "dot"), ["1"])
        fake.comments.append(ask(5000))
        self.assertEqual(self.broken_leases(fake, "dot-2", "dot"), ["1", "5000"])

    def test_one_ask_for_two_roles_gets_one_answer(self):
        fake = GitHub(comments=[ask(1, roles=("critic", "shield", "probe"))])
        for role in ("critic", "shield", "probe"):
            self.assertEqual(self.broken_leases(fake, "dot", role=role), ["1"])

    def test_only_an_ask_for_this_seat_head_and_role_is_answered(self):
        others = [comment(5000, "[wake dot] Any news?"), ask(5001, seat="grok"), ask(5002, sha="c" * 40),
                  ask(5003, roles=("shield",)), comment(5004, "> " + ask(1)["body"]),
                  dict(ask(5005), author_association="NONE")]
        fake = GitHub(comments=[ask(1)])
        self.broken_leases(fake, "dot")
        fake.comments += others
        self.assertEqual(self.broken_leases(fake, "dot"), ["1"])

    def test_a_copied_ask_that_names_something_else_is_no_ask(self):
        whole = ask(1)["body"]
        for old, new in (("PR #24", "PR #25"), ("as seat dot", "as seat grok"), ("Head " + t.HEAD, "Head " + "c" * 40),
                         ("provider gpt", "provider claude"), ("seat=dot", "seat=grok"), ("[wake dot]", "[wake grok]"),
                         ("for the critic", "for the builder"), ("[wake dot]", "Look: [wake dot]"),
                         ("<!-- questing-wake", "<!-- questing-wake seat=dot sha=%s -->\n<!-- questing-wake" % t.HEAD)):
            with self.subTest(new):
                self.assertIn(old, whole)
                copy = comment(1, whole.replace(old, new, 1))
                fake = GitHub(comments=[copy])
                self.assertEqual(self.broken_leases(fake, "dot"), [])
                self.assertEqual(fake.claims, {})
                self.assertEqual(wake.tool_asks([copy], "dot", t.HEAD, 24), [])
        other_pr = comment(1, whole.replace("PR #24", "PR #25", 1))
        self.assertEqual(wake.Asks([other_pr], "dot", t.HEAD, {"number": 24, "labels": []}).count, 0)
        elsewhere = dict(ask(1), issue_url="https://api.github.com/repos/a/b/issues/25")
        self.assertEqual(self.broken_leases(GitHub(comments=[elsewhere]), "dot"), [])

    def test_without_an_ask_nothing_is_posted(self):
        fake = GitHub()
        self.assertEqual(self.broken_leases(fake, "dot", "dot-2"), [])
        self.assertEqual((fake.posted, fake.claims), ([], {}))

    def test_an_answer_to_one_ask_leaves_the_other_open(self):
        fake = GitHub(comments=[ask(1), ask(2, roles=("shield",))])
        self.assertEqual(self.broken_leases(fake, "dot"), ["1"])
        fake.comments[-1]["created_at"] = t.now_iso()  # after both asks

        def declined(role):
            return wake.Asks(fake.comments, "dot", t.HEAD, {"number": 24, "labels": []}, role=role).declined
        self.assertEqual((declined("critic"), declined("shield")), (True, False))
        self.assertEqual(self.broken_leases(fake, "dot", role="shield"), ["1", "2"])
        self.assertTrue(declined("shield"))

    def test_sessions_at_the_same_moment_post_one_line(self):
        fake, together = GitHub(comments=[ask(1)]), threading.Barrier(4)
        real = fake.answer

        def answer(*call):
            together.wait(10)  # all of them have read the PR and saw no line
            return real(*call)
        self.put(api=fake, api_answer=answer)
        told = []

        def session(seat):
            told.append(pr.hand_on(pr.argparse.Namespace(repo=pr.DEFAULT_REPO, pr=24, sha=t.HEAD, seat=seat, provider="gpt"),
                                   ("critic",), "test-token"))
        sessions = [threading.Thread(target=session, args=(seat,)) for seat in ("dot", "dot-2", "dot-3", "dot-4")]
        for each in sessions:
            each.start()
        for each in sessions:
            each.join(20)
        self.assertEqual(sorted(told), [False, False, False, True])
        self.assertEqual(len(fake.posted), 1)

    def test_a_claim_of_a_session_that_stopped_runs_out(self):
        for minutes, lines in ((9, []), (10, ["1"])):
            with self.subTest(minutes):
                fake = GitHub(comments=[ask(1)])
                fake.answer("POST", "/issues/comments/1/reactions", "x", {"content": "confused"})
                fake.now += timedelta(minutes=minutes)
                self.assertEqual(self.broken_leases(fake, "dot"), lines)

    def test_a_claim_that_another_session_took_over_is_left_alone(self):
        fake = GitHub(comments=[ask(1)])
        fake.answer("POST", "/issues/comments/1/reactions", "x", {"content": "confused"})
        fake.now += timedelta(minutes=10)
        fake.refuses["DELETE", "/reactions/"] = pr.Refused("GitHub answered 404", status=404)
        self.git_answers(BAD)
        self.assertIn("Another session of this seat is posting", self.lease(fake)[2])
        self.assertEqual(fake.posted, [])

    def test_a_claim_is_given_back_only_when_there_is_surely_no_line(self):
        for error, kept in ((pr.Refused("GitHub answered 403", status=403), False),
                            (pr.Refused("GitHub answered 502", status=502), True),
                            (pr.Refused("Could not reach GitHub"), True), (TimeoutError("slow"), True)):
            with self.subTest(error):
                fake = GitHub(comments=[ask(1)])
                fake.refuses["POST", "/issues/24/comments"] = error
                self.git_answers(BAD)
                code, _, err = self.lease(fake)
                self.assertEqual((code, list(fake.claims)), (1, [1] if kept else []))
                self.assertIn("show your seat as out", err)

    def test_what_went_wrong_is_told_when_the_claim_can_not_be_given_back(self):
        fake = GitHub(comments=[ask(1)])
        fake.refuses["POST", "/issues/24/comments"] = pr.Refused("GitHub answered 403", status=403)
        fake.refuses["DELETE", "/reactions/"] = pr.Refused("GitHub answered 500", status=500)
        self.git_answers(BAD)
        self.assertIn("answered 403", self.lease(fake)[2])

    def test_an_odd_answer_to_the_claim_is_no_claim(self):
        now = datetime.now(timezone.utc)
        good = {"id": 5, "content": "confused", "created_at": t.now_iso()}
        self.git_answers(BAD)
        for status, held in ((202, good), (204, None), (201, None), (201, [good]), (201, {}), (201, dict(good, id="5")),
                             (201, dict(good, id=True)), (201, dict(good, content="eyes")), (200, dict(good, created_at=None)),
                             (200, dict(good, created_at=7))):
            with self.subTest(status=status, held=held):
                fake = GitHub(comments=[ask(1)])
                fake.answer = lambda *_: (status, held, now)
                code, _, err = self.lease(fake)
                self.assertEqual((code, fake.posted), (1, []))
                self.assertIn("show your seat as out", err)
                if status != 200:  # a real 200 says that another session has it
                    self.assertIn("answer to the claim on the ask could not be read", err)

    def test_a_slow_session_does_not_post_after_its_claim(self):
        fake, clock = GitHub(comments=[ask(1)]), iter((0, pr.CLAIM_MINUTES * 60))
        self.git_answers(BAD)
        with mock.patch.object(pr.time, "monotonic", lambda: next(clock)):
            _, _, err = self.lease(fake)
        self.assertIn("too slow", err)
        self.assertEqual((fake.posted, fake.claims), ([], {}))

    def test_a_note_is_not_posted_while_another_session_of_the_seat_checks(self):
        fake = GitHub(comments=[ask(1), t.lease_comment(2, "critic", t.HEAD, "dot-2", "gpt")], files=RISKY)
        self.assertEqual(self.broken_leases(fake, "dot"), [])

    def test_what_changes_while_git_tries_is_seen_before_anything_is_posted(self):
        def new_head(fake):
            fake.head = "c" * 40

        def closed(fake):
            fake.state = "closed"

        def paused(fake):
            fake.paused_issues = [7]

        def taken(fake):
            fake.comments.append(t.lease_comment(2, "critic", t.HEAD, "grok", "grok"))
        for change in (new_head, closed, paused, taken):
            for says in (BAD, ""):
                with self.subTest(change.__name__, says=says):
                    fake = GitHub(comments=[ask(1)])
                    git = self.git_answers("")

                    def slow(*_, **__):
                        if git.call_count == 1:
                            change(fake)
                        return subprocess.CompletedProcess([], 128 if says else 0, b"" if says else MAIN.encode(), says.encode())
                    git.side_effect = slow
                    self.assertEqual(self.lease(fake)[0], 1)
                    self.assertEqual(fake.posted, [])

    def test_what_changes_just_before_the_line_stops_it(self):
        def new_head(fake):
            fake.head = "c" * 40

        def paused(fake):
            fake.paused_issues = [7]

        def built_it(fake):
            fake.body = fake.body.replace("Builder seat: claude-2", "Builder seat: dot").replace(
                "Builder provider: claude", "Builder provider: gpt").replace("Builder model: sonnet", "Builder model: gpt-6")

        def leased(fake):
            fake.comments.append(t.lease_comment(900, "critic", t.HEAD, "dot-2", "gpt"))

        def checked(fake):
            fake.comments.append(t.result_comment(900, "critic", t.HEAD, "dot-2", "gpt", "pass"))

        def asked_again(fake):
            fake.comments.append(ask(900))

        def taken(fake):
            fake.comments.append(t.lease_comment(900, "critic", t.HEAD, "grok", "grok"))

        def done(fake):
            fake.comments.append(t.result_comment(900, "critic", t.HEAD, "grok", "grok", "pass"))
        for change in (new_head, paused, built_it, leased, checked, asked_again, taken, done):
            with self.subTest(change.__name__):
                fake = GitHub(comments=[ask(1)])
                self.git_answers(BAD)
                before, real = fake.body, fake.answer

                def late(*call):
                    change(fake)
                    return real(*call)
                fake.answer = late
                code, _, err = self.lease(fake)
                self.assertEqual((code, fake.posted, fake.claims), (1, [], {}))
                self.assertIn("show your seat as out", err)
                self.assertEqual(fake.body != before, change is built_it)

    def test_nothing_is_written_when_the_line_is_not_needed(self):
        grok = t.lease_comment(2, "critic", t.HEAD, "grok", "grok")
        passed = t.result_comment(2, "critic", t.HEAD, "grok", "grok", "pass")
        failed = t.result_comment(2, "critic", t.HEAD, "grok", "grok", "fail")
        third = t.lease_comment(3, "critic", t.HEAD, "duet-9", "claude")
        for name, writes, found in (
                ("paused", False, {"paused_issues": [7]}), ("new head", False, {"head": "c" * 40}), ("closed", False, {"state": "closed"}),
                ("held", False, {"comments": [grok]}), ("done", False, {"comments": [passed]}),
                ("the second place is free", True, {"comments": [grok], "files": RISKY}),
                ("the second place is free, one done", True, {"comments": [passed], "files": RISKY}),
                ("both places are held", False, {"comments": [grok, third], "files": RISKY}),
                ("a fail blocks this head", False, {"comments": [failed], "files": RISKY})):
            with self.subTest(name):
                fake = GitHub(**dict({k: v for k, v in found.items() if k in ("comments", "files")}))
                fake.comments = [ask(1)] + fake.comments
                for part in ("paused_issues", "head", "state"):
                    if part in found:
                        setattr(fake, part, found[part])
                fake.answer = mock.Mock(side_effect=fake.answer)
                self.git_answers(BAD)
                code, _, err = self.run_tool(fake, *NetworkTests.WITH_PR)
                self.assertEqual((code, fake.answer.call_count, len(fake.posted)), (1, writes, writes))
                self.assertIn("show your seat as out", err)

    def test_a_finished_role_does_not_hold_up_the_others(self):
        for verdict in ("pass", "fail"):
            with self.subTest(verdict):
                done = t.result_comment(3, "critic", t.HEAD, "grok", "grok", verdict)
                fake = GitHub(comments=[ask(1), ask(2, roles=("shield",)), done])
                self.git_answers(BAD)
                self.run_tool(fake, *NetworkTests.WITH_PR)
                self.assertEqual([re.search(r"ask=(\d+)", c["body"]).group(1) for c in fake.notes()], ["2"])

    def test_a_builder_says_nothing(self):
        fake = GitHub(comments=[ask(1)], body="Builder seat: dot\nBuilder provider: gpt\nBuilder model: gpt-5\nRisky: no")
        self.git_answers(BAD)
        _, _, err = self.run_tool(fake, *NetworkTests.WITH_PR)
        self.assertIn("could not be posted on the PR: Seat dot", err)
        self.assertEqual((fake.posted, fake.claims), ([], {}))

    def test_an_answer_without_a_number_may_still_be_a_line(self):
        for answer in (None, [], {}, {"id": None}, {"id": "7"}, {"id": True}, {"id": 0}):
            with self.subTest(answer=answer):
                fake = GitHub(comments=[ask(1)])

                def api(method, path, token, body=None):
                    said = fake(method, path, token, body)
                    return answer if path.endswith("/issues/24/comments") and method == "POST" else said
                api.answer = fake.answer
                self.git_answers(BAD)
                code, _, err = self.lease(api)
                self.assertEqual((code, len(fake.posted), list(fake.claims)), (1, 1, [1]))
                self.assertIn("may have gone through", err)
                self.assertIn("show your seat as out", err)
                fake.now += timedelta(minutes=pr.CLAIM_MINUTES)
                self.lease(api)
                self.assertEqual(len(fake.posted), 1)  # the next session finds the line

    def test_the_seat_hears_it_is_out_whatever_github_answers(self):
        fake = GitHub(comments=[ask(1)])
        fake.answer = lambda *_: (201, {"id": "x"}, None)
        self.git_answers(BAD)
        self.assertIn("show your seat as out", self.lease(fake)[2])
        with mock.patch.object(pr, "list_comments", side_effect=KeyError("id")):
            self.assertIn("show your seat as out", self.run_tool(fake, *NetworkTests.WITH_PR)[2])
        self.assertEqual(fake.posted, [])

    def test_in_the_same_second_the_number_says_what_came_first(self):
        now = t.now_iso()
        self.git_answers(BAD)
        fake = GitHub(comments=[dict(ask(1), created_at=now)])
        self.lease(fake)
        fake.comments[-1]["created_at"] = now

        def asks(role="critic"):
            return wake.Asks(fake.comments, "dot", t.HEAD, {"number": 24, "labels": []},
                             wake.Work(fake.comments, "dot", t.HEAD), role)
        self.assertTrue(asks().declined)
        fake.comments.append(dict(ask(5000), created_at=now))
        self.assertEqual((asks().declined, asks().count), (False, 2))
        fake.comments.append(dict(t.lease_comment(5001, "critic", t.HEAD, "dot", "gpt"), created_at=now))
        self.assertEqual(asks().count, 0)
        fake.comments.append(dict(ask(5002), created_at=now))
        self.assertEqual(asks().count, 1)

    def test_a_check_that_can_not_finish_gives_no_lease_and_no_line(self):
        for said, code, out in ((RESET, 128, ""), ("", 0, ""), ("", 0, "nothing useful"), ("fatal: bad", 128, MAIN),
                                ("", 0, "d" + MAIN), ("", 0, MAIN[1:]), ("", 0, "junk\n" + MAIN), ("", 0, MAIN + "junk"),
                                ("", 0, MAIN.replace("main", "main2")), ("", 0, MAIN.replace("refs/", "refs/heads/x/refs/"))):
            with self.subTest(said=said, out=out):
                fake = GitHub(comments=[ask(1)])
                self.git_answers(said, code, out)
                code, _, err = self.lease(fake)
                self.assertEqual((code, fake.posted, fake.claims), (1, [], {}))
                self.assertIn("could not finish", err)
                self.assertNotIn("show your seat as out", err)

    def test_a_seat_that_holds_the_lease_is_told_too(self):
        fake = GitHub(comments=[ask(1), t.lease_comment(2, "critic", t.HEAD, "dot", "gpt")])
        self.assertEqual(self.broken_leases(fake, "dot"), [])

    def test_no_lease_while_the_api_can_not_be_reached(self):
        self.git_works()
        code, _, err = self.lease(mock.Mock(side_effect=pr.Refused("Could not reach GitHub (no such host).")))
        self.assertEqual(code, 1)
        self.assertNotIn("seat as out", err)

    def test_a_working_network_changes_nothing(self):
        git = self.git_works()
        fake = GitHub(comments=[ask(1)])
        code, out, _ = self.lease(fake)
        self.assertEqual(code, 0)
        self.assertIn("Lease won", out)
        self.assertEqual(len(fake.posted), 1)
        self.assertEqual(git.call_count, 1)

    def test_a_dry_run_posts_no_note(self):
        git = self.git_answers(BAD)
        fake = GitHub()
        self.assertEqual(self.lease(fake, "--dry-run")[0], 0)
        self.assertEqual((fake.posted, git.call_count), ([], 0))


OLDER = "b" * 40


def new_head(fake):
    fake.head = "c" * 40


def paused(fake):
    fake.paused_issues = [7]


def built_it(fake):
    fake.body = fake.body.replace("Builder seat: claude-2", "Builder seat: dot").replace(
        "Builder provider: claude", "Builder provider: gpt").replace("Builder model: sonnet", "Builder model: gpt-6")


def taken(fake):
    fake.comments.append(t.lease_comment(900, "critic", t.HEAD, "grok", "grok"))


def failed(fake):
    fake.comments.append(t.result_comment(900, "critic", t.HEAD, "grok", "grok", "fail"))


class SlowHistoryTests(Base):
    """Looking up older reviews takes minutes. What changes on the PR in that time must stop every write."""

    def github(self, change, *comments, at=1):
        """A PR with a review of an older commit. The change happens during look number at into the history."""
        fake, looks = GitHub(comments=[t.result_comment(3, "critic", OLDER, "grok", "grok", "pass"), *comments]), []
        fake.answer = mock.Mock(side_effect=fake.answer)

        def judge(repo, head, older, token):
            looks.append(older)
            if change and len(looks) == at:
                change(fake)
            return {old: ("none", "it is another change") for old in older}
        self.put(judge_older=judge)
        self.looks = looks
        return fake

    def assert_nothing_written(self, fake):
        self.assertEqual((fake.posted, fake.answer.call_count, fake.claims), ([], 0, {}))

    def test_a_lease(self):
        for change in (new_head, paused, built_it, taken, failed):
            for git in (self.git_works, lambda: self.git_answers(BAD)):
                with self.subTest(change.__name__, git=git):
                    git()
                    fake = self.github(change, ask(1))
                    self.assertEqual(self.lease(fake)[0], 1)
                    self.assertEqual(len(self.looks), 1)
                    self.assert_nothing_written(fake)

    def test_the_line_of_the_network_check(self):
        for change in (new_head, paused, built_it, taken, failed):
            with self.subTest(change.__name__):
                self.git_answers(BAD)
                fake = self.github(change, ask(1))
                code, _, err = self.run_tool(fake, *NetworkTests.WITH_PR)
                self.assertEqual((code, len(self.looks)), (1, 1))
                self.assertIn("show your seat as out", err)
                self.assert_nothing_written(fake)

    def test_a_result(self):
        for change in (new_head, paused, built_it, failed):
            with self.subTest(change.__name__):
                fake = self.github(change, t.lease_comment(4, "critic", t.HEAD, "dot", "gpt"))
                code = self.run_tool(fake, *t.R("critic", "dot", "gpt", "pass"))[0]
                self.assertEqual((code, len(fake.posted)), (0, 1) if change is paused else (1, 0))  # a pause lets work end

    def test_a_review_that_is_new_in_the_second_read_is_looked_up_too(self):
        def another_review(fake):
            fake.comments.append(t.result_comment(5, "shield", "d" * 40, "grok", "grok", "pass"))
        for git, posted in ((self.git_works, "questing-lease"), (lambda: self.git_answers(BAD), "questing-no-connection")):
            git()
            fake = self.github(another_review, ask(1))
            self.lease(fake)
            self.assertEqual(self.looks, [[OLDER], ["d" * 40]])  # each only once, by the lease and the line together
            self.assertEqual(len(fake.posted), 1)
            self.assertIn(posted, fake.posted[0]["body"])

    def test_a_change_right_after_the_last_look_stops_the_lease(self):
        real = pr.settled
        for change in (new_head, paused):
            with self.subTest(change.__name__):
                self.git_works()
                fake = self.github(None)

                def late(look, known):
                    found = real(look, known)
                    change(fake)
                    return found
                with mock.patch.object(pr, "settled", late):
                    self.assertEqual(self.lease(fake)[0], 1)
                self.assert_nothing_written(fake)

    def test_a_lease_that_was_first_is_seen_even_during_the_last_look(self):
        """After the lease is up, the tool looks who was first. A review that shows up only then makes that look slow too."""
        self.git_works()
        fake = self.github(taken)
        old = fake.comments.pop()

        def api(method, path, token, body=None):
            said = fake(method, path, token, body)
            if fake.posted and old not in fake.comments:
                fake.comments.append(old)
            return said
        code, out, _ = self.lease(api)
        self.assertEqual((code, len(self.looks), len(fake.posted)), (1, 1, 1))
        self.assertNotIn("Lease won", out)

    def test_who_built_it_is_read_again_when_the_last_look_was_slow(self):
        """The lease is up already then, so the seat is told not to start."""
        self.git_works()
        fake = self.github(built_it)
        old = fake.comments.pop()

        def api(method, path, token, body=None):
            said = fake(method, path, token, body)
            if fake.posted and old not in fake.comments:
                fake.comments.append(old)
            return said
        code, out, err = self.lease(api)
        self.assertEqual((code, len(self.looks), len(fake.posted)), (1, 1, 1))
        self.assertIn("don't start", err)
        self.assertIn("Seat dot built PR #24", err)
        self.assertNotIn("Lease won", out)

    def test_with_no_change_the_lease_goes_out(self):
        self.git_works()
        fake = self.github(None)
        code, out, err = self.lease(fake)
        self.assertEqual((code, len(fake.posted)), (0, 1), err)
        self.assertIn("Lease won", out)


class LostAnswerTests(Base):
    """GitHub took the comment, and the answer never came back."""
    LOST = ((lambda: pr.Uncertain("GitHub answered 502", 502)), (lambda: pr.Uncertain("The connection broke")))

    def loses(self, error):
        fake = GitHub(comments=[ask(1)])

        def api(method, path, token, body=None):
            said = fake(method, path, token, body)
            if path.endswith("/issues/24/comments") and method == "POST":
                raise error()
            return said
        api.answer = fake.answer
        return fake, api

    def test_the_line_is_never_said_to_be_missing_and_goes_out_once(self):
        for error in self.LOST:
            fake, api = self.loses(error)
            self.git_answers(BAD)
            code, _, err = self.lease(api)
            self.assertEqual((code, len(fake.posted), list(fake.claims)), (1, 1, [1]))
            for words in ("may be on the PR or not", "Check the PR before you retry", "show your seat as out"):
                self.assertIn(words, err)
            for words in ("Nothing was posted", "could not be posted"):
                self.assertNotIn(words, err)
            fake.now += timedelta(minutes=pr.CLAIM_MINUTES)
            self.lease(api)
            self.assertEqual(len(fake.posted), 1)

    def test_a_lease_and_a_result(self):
        for error in self.LOST:
            self.git_works()
            for command in (t.L("critic", "dot", "gpt") + ["--no-settle"], t.R("critic", "dot", "gpt", "fail")):
                fake, api = self.loses(error)
                if command[0] == "result":
                    fake.comments.append(t.lease_comment(4, "critic", t.HEAD, "dot", "gpt"))
                code, _, err = self.run_tool(api, *command)
                self.assertEqual((code, len(fake.posted)), (1, 1))
                self.assertIn("Check the PR before you retry", err)
                self.assertNotIn("Nothing was posted", err)

    def test_a_lease_that_can_not_be_confirmed_is_said_to_be_there(self):
        for error in (pr.Refused("GitHub answered 502. Nothing was posted.", 502), http.client.RemoteDisconnected("gone"),
                      TypeError("an odd answer"), new_head):
            with self.subTest(error):
                self.git_works()
                fake = GitHub()

                def api(method, path, token, body=None):
                    if fake.posted and error is not new_head:
                        raise error
                    said = fake(method, path, token, body)
                    if fake.posted:
                        new_head(fake)
                    return said
                code, out, err = self.lease(api)
                self.assertEqual((code, len(fake.posted)), (1, 1))
                self.assertIn("lease comment (id %d) is on the PR" % fake.posted[0]["id"], err)
                self.assertNotIn("Nothing was posted", err)
                self.assertNotIn("Lease won", out)

    def test_a_first_look_that_breaks_is_one_plain_line(self):
        self.git_works()
        for error in (http.client.RemoteDisconnected("gone"), http.client.IncompleteRead(b""), TimeoutError(), KeyError("head")):
            with self.subTest(error):
                code, _, err = self.lease(mock.Mock(side_effect=error))
                self.assertEqual(code, 1)
                self.assertRegex(err, r"\ARefused: .*Nothing was posted\.\n\Z")


class GitTests(Base):
    def test_every_way_git_says_it_counts(self):
        for said in ("server certificate verification failed. CAfile: none CRLfile: none",
                     "server verification failed: certificate signer not trusted. (CAfile: /etc/ca.crt CRLfile: none)",
                     "SSL certificate problem: self-signed certificate in certificate chain",
                     "SSL certificate problem: certificate has expired",
                     "error setting certificate file: /etc/none.crt",
                     "error setting certificate verify locations:\n  CAfile: /etc/none.crt",
                     "Problem with the SSL CA cert (path? access rights?)",
                     "SSL: no alternative certificate subject name matches target host name 'github.com'",
                     "schannel: next InitializeSecurityContext failed: SEC_E_UNTRUSTED_ROOT (0x80090325)"):
            with self.subTest(said):
                git = self.git_answers("fatal: unable to access 'https://github.com/a/b.git/': " + said)
                with self.assertRaises(pr.NoTrust):
                    pr.check_git_trust("a/b")
                self.assertEqual(git.call_count, 2)

    def test_a_connection_that_breaks_off_is_not_a_certificate_problem(self):
        for said in ("OpenSSL SSL_connect: Connection reset by peer in connection to github.com:443",
                     "OpenSSL SSL_connect: SSL_ERROR_SYSCALL in connection to github.com:443",
                     "gnutls_handshake() failed: The TLS connection was non-properly terminated.",
                     "TLS connect error: error:0A000126:SSL routines::unexpected eof while reading",
                     "schannel: next InitializeSecurityContext failed: CRYPT_E_REVOCATION_OFFLINE (0x80092013) - The "
                     "revocation function was unable to check revocation because the revocation server was offline.",
                     "schannel: CertGetCertificateChain trust error CERT_TRUST_IS_OFFLINE_REVOCATION",
                     "Could not resolve host: github.com"):
            with self.subTest(said):
                self.git_answers("warning: certificate problem\n"
                                 "fatal: unable to access 'https://github.com/a/certificate problem.git/': " + said)
                with self.assertRaises(pr.Unfinished):
                    pr.check_git_trust("a/b")

    def test_another_fault_that_talks_of_certificates_does_not_count(self):
        self.git_answers("fatal: 'certificate problem' does not appear to be a git repository")
        with self.assertRaises(pr.Unfinished):
            pr.check_git_trust("a/b")

    def test_git_that_can_not_run_says_nothing_about_this_computer(self):
        git = self.git_answers("")
        for error in (FileNotFoundError("git"), subprocess.TimeoutExpired("git", 60)):
            with self.subTest(error):
                git.side_effect = error
                with self.assertRaises(pr.Unfinished):
                    pr.check_git_trust("a/b")

    def test_a_good_answer_in_every_shape(self):
        other = MAIN.replace("refs/", "refs/heads/x/refs/")
        for said in (MAIN, "e" * 24 + MAIN, other + MAIN, MAIN + other):
            with self.subTest(said):
                self.git_answers("", 0, said)
                pr.check_git_trust("a/b")

    def test_one_slip_is_forgiven(self):
        git = self.git_answers("")
        git.side_effect = [subprocess.CompletedProcess([], 128, b"", BAD.encode()), subprocess.CompletedProcess([], 0, MAIN.encode(), b"")]
        pr.check_git_trust("a/b")
        self.assertEqual(git.call_count, 2)

    def test_nothing_git_says_is_shown_or_posted(self):
        self.git_answers("fatal: unable to access 'https://me:hunter2@github.com/a/b.git/': SSL certificate problem: x\n"
                         "Authorization: Basic hunter2")
        fake = GitHub(comments=[ask(1)])
        _, out, err = self.lease(fake)
        self.assertNotIn("hunter2", out + err + fake.posted[0]["body"])


class RealGitTests(Base):
    """Real git, with settings on this computer that must or must not reach it."""

    def setUp(self):
        super().setUp()
        self.config, self.seen = os.path.join(self.root, "config"), os.path.join(self.root, "seen")
        # Git finds the settings for the whole computer by itself. This one stands in the way, and writes down all it was given.
        git = os.path.join(self.root, "bin", "git")
        os.mkdir(os.path.dirname(git))
        with open(git, "w", encoding="utf-8") as fh:
            fh.write('#!/bin/sh\n{ echo "RUN $*"; env; } >> "%s"\nGIT_CONFIG_SYSTEM="%s" exec "%s" "$@"\n'
                     % (self.seen, self.config, shutil.which("git")))
        os.chmod(git, 0o755)
        patch = mock.patch.dict(os.environ, {"PATH": os.path.dirname(git) + os.pathsep + os.environ["PATH"]})
        patch.start()
        self.addCleanup(patch.stop)
        for name in pr.TRUST_NEEDS:
            os.environ.pop(name, None)  # the patch puts them back

    def settings(self, *pairs):
        for name, value in pairs:
            subprocess.run(["git", "config", "--file", self.config, name, value], check=True)

    def test_a_check_that_is_turned_off_or_sent_elsewhere_is_still_done(self):
        address = self.untrusted_server()
        self.put(HISTORY_URL=address + "/%s.git")
        subprocess.run(["git", "init", "-q", "--bare", os.path.join(self.root, "a", "b.git")], check=True)
        self.settings(("http.sslVerify", "false"), ("url.%s/.insteadOf" % self.root, address + "/"))
        with mock.patch.dict(os.environ, {"GIT_SSL_NO_VERIFY": "1"}), self.assertRaises(pr.NoTrust):
            pr.check_git_trust("a/b")

    def test_a_setting_that_is_no_trusted_path_or_known_name_is_left_out(self):
        self.settings(("http.sslCAInfo", "ca.crt"), ("http.sslCAPath", "../certs"), ("http.sslBackend", "x\ny"))
        self.assertEqual(pr.trust_settings(self.root), [])
        self.settings(("http.sslCAInfo", self.config), ("http.sslBackend", "GnuTLS"))
        self.assertEqual(pr.trust_settings(self.root), ["http.sslCAInfo=" + self.config, "http.sslBackend=GnuTLS"])

    def test_only_a_list_that_nobody_else_can_change_is_trusted(self):
        good, repo = os.path.join(self.root, "ca.crt"), os.path.join(self.root, "repo")
        os.makedirs(os.path.join(repo, ".git"))
        os.mkdir(os.path.join(repo, "certs"))
        inside, link = os.path.join(repo, "certs", "ca.crt"), os.path.join(self.root, "link")
        for path in (good, inside):
            with open(path, "w", encoding="utf-8"):
                pass
            os.chmod(path, 0o644)
        os.symlink(inside, link)
        for path in (good, os.path.dirname(good)):
            self.assertEqual(pr.trusted_path(path), path)
        for path in ("", "ca.crt", good + ".gone", good + "\0", inside, os.path.dirname(inside), link):
            with self.subTest(path):
                self.assertIsNone(pr.trusted_path(path))
        for mode in (0o664, 0o646):
            os.chmod(good, mode)
            self.assertIsNone(pr.trusted_path(good))

    def certificates(self, *folders):
        """A list of who to trust, in these folders inside each other. Only its owner can change it."""
        path = self.root
        for name in folders:
            path = os.path.join(path, name)
            os.mkdir(path, 0o755)
        path = os.path.join(path, "ca.crt")
        shutil.copy(__file__, path)
        os.chmod(path, 0o644)
        return path

    def owned_by_somebody_else(self, place):
        real = os.lstat

        def lstat(path, **kw):
            found = real(path, **kw)
            return os.stat_result(found[:4] + (os.geteuid() + 1,) + found[5:10]) if path == place else found
        return mock.patch.object(os, "lstat", lstat)

    def assert_reaches_git(self, path, wanted):
        """Both ways in: the settings for the whole computer, and the environment."""
        self.settings(("http.sslCAInfo", path))
        self.assertEqual(pr.trust_settings(self.root), ["http.sslCAInfo=" + wanted] if wanted else [])
        with mock.patch.dict(os.environ, {"GIT_SSL_CAINFO": path}), mock.patch.object(pr.subprocess, "run") as ran:
            pr.plain_git(self.root, "version", fetching=True)
        self.assertEqual(ran.call_args.kwargs["env"].get("GIT_SSL_CAINFO"), wanted)

    def test_every_folder_on_the_way_counts(self):
        path = self.certificates("a", "b")
        self.assert_reaches_git(path, path)
        for step in (path, os.path.dirname(path), os.path.join(self.root, "a"), self.root, os.path.dirname(self.root), os.sep):
            with self.subTest(step), self.owned_by_somebody_else(step):
                self.assert_reaches_git(path, None)
        for mode in (0o775, 0o757, 0o777):
            with self.subTest(oct(mode)):
                os.chmod(os.path.join(self.root, "a"), mode)
                self.assert_reaches_git(path, None)

    def test_a_shared_folder_is_fine_on_the_way_but_is_no_list_itself(self):
        path = self.certificates("shared", "mine")
        shared = os.path.join(self.root, "shared")
        os.chmod(shared, 0o1720)  # others may write, and only the owner of a thing in it can swap that thing, like /tmp
        self.assertTrue(os.lstat(shared).st_mode & stat.S_ISVTX)
        self.assert_reaches_git(path, path)
        self.assert_reaches_git(shared, None)
        with self.owned_by_somebody_else(os.path.dirname(path)):
            self.assert_reaches_git(path, None)

    def test_a_link_counts_with_the_folder_it_is_in(self):
        path = self.certificates("real")
        for folder, target in (("links", path), ("more", os.path.join(os.pardir, "links", "ca")), ("open", path)):
            os.mkdir(os.path.join(self.root, folder), 0o755)
            os.symlink(target, os.path.join(self.root, folder, "ca"))
        first, second, unsafe = (os.path.join(self.root, folder, "ca") for folder in ("links", "more", "open"))
        self.assert_reaches_git(first, path)  # git gets the real place, so changing the link later does nothing
        self.assert_reaches_git(second, path)
        with self.owned_by_somebody_else(first):
            self.assert_reaches_git(first, None)
            self.assert_reaches_git(second, None)
        os.chmod(os.path.dirname(unsafe), 0o720)
        self.assert_reaches_git(unsafe, None)
        os.chmod(os.path.dirname(first), 0o720)
        self.assert_reaches_git(second, None)  # the link in the middle can be swapped
        os.symlink("round", os.path.join(self.root, "round"))
        self.assert_reaches_git(os.path.join(self.root, "round"), None)

    def test_a_link_to_a_folder_and_a_way_back_up(self):
        path = self.certificates("real", "certs")
        os.symlink(os.path.join("real", "certs"), os.path.join(self.root, "link"))
        self.assert_reaches_git(os.path.join(self.root, "link", os.pardir, "certs", "", os.curdir, "ca.crt"), path)

    def test_on_windows_a_repo_still_does_not_count(self):
        good, inside = self.certificates("real"), self.certificates("repo", "certs")
        os.mkdir(os.path.join(self.root, "repo", ".git"))
        os.symlink(good, os.path.join(self.root, "link"))
        with mock.patch.object(os, "geteuid"):
            del os.geteuid  # Windows doesn't have it
            os.chmod(good, 0o620)  # and has no modes that mean something here
            self.assertEqual(pr.trusted_path(good), good)
            self.assertEqual(pr.trusted_path(os.path.join(self.root, "link")), good)
            for path in (inside, os.path.dirname(inside), good + ".gone"):
                self.assertIsNone(pr.trusted_path(path))

    def test_settings_of_a_user_or_the_environment_choose_nobody_to_trust(self):
        cert, own = os.path.join(self.root, "ca.crt"), os.path.join(self.root, ".gitconfig")
        shutil.copy(__file__, cert)
        subprocess.run(["git", "config", "--file", own, "http.sslCAInfo", cert], check=True)
        repo = os.path.join(self.root, "own.git")
        subprocess.run(["git", "init", "--quiet", "--bare", repo], check=True)
        subprocess.run(["git", "config", "--file", os.path.join(repo, "config"), "http.sslCAInfo", cert], check=True)
        with mock.patch.dict(os.environ, {"HOME": self.root, "XDG_CONFIG_HOME": self.root, "GIT_CONFIG_GLOBAL": own}):
            self.assertEqual(pr.trust_settings(repo), [])

    def test_the_certificates_this_computer_chose_are_used(self):
        address = self.untrusted_server()
        self.put(HISTORY_URL=address + "/%s.git")
        cert = os.path.join(self.root, "cert")
        for way in ("setting", "environment"):
            with self.subTest(way), mock.patch.dict(os.environ, {"GIT_SSL_CAINFO": cert} if way == "environment" else {}):
                if way == "setting":
                    self.settings(("http.sslCAInfo", cert))
                else:
                    os.remove(self.config)
                with self.assertRaises(pr.Unfinished):  # it trusts the server, which holds no repo
                    pr.check_git_trust("a/b")

    def test_no_login_and_no_setting_from_the_environment_reaches_git(self):
        self.put(HISTORY_URL=os.path.join(self.root, "%s.git"))
        self.settings(("http.extraHeader", "Authorization: Basic hunter2"), ("credential.helper", "!echo hunter2"))
        secret = {name: "hunter2" for name in ("GH_TOKEN", "GITHUB_TOKEN", "GIT_ASKPASS", "CHECKS_READ_TOKEN")}
        secret.update({name: "http://me:hunter2@proxy.test:1" for name in pr.FETCH_NEEDS})
        secret.update(https_proxy="http://proxy.test:1", GIT_CONFIG_GLOBAL="/hunter2", GIT_CONFIG_SYSTEM="/hunter2",
                      GIT_CONFIG_COUNT="1", GIT_CONFIG_KEY_0="http.sslCAInfo", GIT_CONFIG_VALUE_0="/hunter2",
                      GIT_SSL_CAINFO="hunter2.crt", GIT_CONFIG_PARAMETERS="'http.sslcapath'='/hunter2'", GIT_DIR="/hunter2")
        for look, error, others, downloads in ((lambda: pr.check_git_trust("a/b"), pr.Unfinished, 0, 1),
                                               (lambda: pr.History("a/b", t.HEAD), pr.NoHistory, 1, pr.FETCH_TRIES)):
            os.remove(self.seen)
            with self.subTest(error.__name__), mock.patch.dict(os.environ, secret), self.assertRaises(error) as caught:
                look()
            self.assertNotIn(self.root, str(caught.exception))  # git names the folder, so this shows it isn't quoted
            with open(self.seen, encoding="utf-8") as fh:
                found = fh.read()
            self.assertEqual(found.count("RUN "), others + downloads * (len(pr.TRUST_SETTINGS) + 1))  # each run was looked at
            self.assertEqual(found.count("https_proxy=http://proxy.test:1"), downloads)
            self.assertNotIn("hunter2", found)


class ApiTests(Base):
    def test_only_an_untrusted_certificate_takes_the_seat_out(self):
        for reason, out in ((ssl.SSLCertVerificationError(1, "certificate verify failed"), True),
                            (ssl.SSLEOFError(8, "EOF occurred in violation of protocol"), False),
                            (ssl.SSLError(1, "TLSV1_ALERT_INTERNAL_ERROR"), False),
                            (ConnectionResetError(104, "reset"), False), (socket.gaierror(-2, "no such host"), False)):
            with self.subTest(reason), mock.patch.object(
                    pr.urllib.request, "urlopen", side_effect=urllib.error.URLError(reason)):
                with self.assertRaises(pr.Refused) as caught:
                    t.REAL_API("GET", "/repos/a/b", "test-token")
                self.assertEqual(isinstance(caught.exception, pr.NoTrust), out)

    def test_a_change_with_no_clear_answer_may_have_gone_through(self):
        def http_error(code):
            return urllib.error.HTTPError("https://api.github.com/x", code, "no", {}, io.BytesIO(b"{}"))

        class Breaks(io.BytesIO):
            status, headers = 201, {}

            def read(self, *_):
                raise http.client.IncompleteRead(b"{")
        lost = "It may have gone through. Check the PR before you retry."
        for answer, sure, status in (
                (http_error(403), True, 403), (http_error(422), True, 422), (http_error(500), False, 500),
                (http_error(502), False, 502), (urllib.error.URLError(socket.gaierror(-2, "no such host")), True, None),
                (urllib.error.URLError(ConnectionRefusedError(111, "refused")), True, None),
                (urllib.error.URLError(ConnectionResetError(104, "reset")), False, None),
                (urllib.error.URLError(TimeoutError("slow")), False, None),
                (http.client.RemoteDisconnected("gone"), False, None), (TimeoutError("slow"), False, None),
                (ssl.SSLEOFError(8, "EOF"), False, None), (Breaks, False, None),
                (lambda: t.web_answer(b"<html>", 201), False, None),
                (lambda: t.web_answer(b"\xff", 201), False, None)):
            for method in ("POST", "DELETE", "GET"):
                with self.subTest(answer=answer, method=method), mock.patch.object(
                        pr.urllib.request, "urlopen", side_effect=answer if isinstance(answer, Exception) else lambda *_, **__: answer()):
                    with self.assertRaises((pr.Refused,) + wake.LOST) as caught:
                        t.REAL_API(method, "/x", "test-token", {} if method == "POST" else None)
                    error = caught.exception
                    if method != "GET":
                        self.assertEqual((isinstance(error, pr.Uncertain), error.status), (not sure, status))
                        self.assertIn("Nothing was posted." if sure else lost, str(error))
                        self.assertNotIn(lost if sure else "Nothing was posted", str(error))
                    else:
                        self.assertNotIsInstance(error, pr.Uncertain)

    def test_a_question_that_breaks_never_looks_like_a_change(self):
        """The callers try some questions again, so they must see the error itself. A question to /graphql is a POST."""
        for error in (http.client.RemoteDisconnected("gone"), ConnectionResetError(104, "reset"), TimeoutError("slow")):
            for method, path in (("GET", "/x"), ("POST", "/graphql")):
                with self.subTest(error=error, method=method), mock.patch.object(
                        pr.urllib.request, "urlopen", side_effect=error):
                    with self.assertRaises(type(error)) as caught:
                        t.REAL_API(method, path, "test-token")
                    self.assertIs(caught.exception, error)

    def test_the_answer_comes_with_its_status_and_githubs_time(self):
        now = datetime(2026, 12, 30, 5, 0, tzinfo=timezone.utc)
        for date, time in ((format_datetime(now, usegmt=True), now), (None, None), ("soon", None),
                           ("Wed, 30 Dec 2026 05:00:00 -0000", None)):  # no time zone, so it can't be compared
            with self.subTest(date), mock.patch.object(pr.urllib.request, "urlopen", return_value=t.web_answer(b"[1]", 201, date)):
                self.assertEqual(pr.api_answer("POST", "/x", "test-token", {}), (201, [1], time))

    def test_a_question_without_an_answer_is_refused(self):
        for answer, status in ((b"", 200), (b"null", 200), (b"[]", 202), (b"[]", 204), (b"{}", 304)):
            with self.subTest(answer=answer, status=status), mock.patch.object(
                    pr.urllib.request, "urlopen", return_value=t.web_answer(answer, status)):
                with self.assertRaisesRegex(pr.Refused, "sent no answer on GET /x"):
                    t.REAL_API("GET", "/x", "test-token")

    def test_githubs_limit_says_when_to_try_again(self):
        used_up = {"X-RateLimit-Remaining": "0", "X-RateLimit-Reset": "1798606800"}
        for code, headers, says in (
                (429, {"Retry-After": "60"}, "try again in 60 seconds"), (403, {"Retry-After": "7"}, "try again in 7 seconds"),
                (403, used_up, "resets at 2026-12-30 05:00 UTC"),
                (403, dict(used_up, **{"X-RateLimit-Remaining": "5"}), None), (403, {}, None), (404, used_up, None),
                (429, {"Retry-After": "soon <b>"}, None),
                (429, {"X-RateLimit-Remaining": "0", "X-RateLimit-Reset": "9" * 40}, None)):
            with self.subTest(code=code, headers=headers):
                self.git_works()
                error = urllib.error.HTTPError("https://api.github.com/x", code, "no", headers, io.BytesIO(b"{}"))
                with mock.patch.object(pr.urllib.request, "urlopen", side_effect=error):
                    status, _, err = self.run_tool(t.REAL_API, "network")
                self.assertEqual(status, 1)
                self.assertIn("GitHub's API answered %d%s" % (code, ", and" if says else ""), err)
                self.assertIn(says or "answered %d" % code, err)
                for words in ("<b>",) if says else ("<b>", "try again in", "resets at"):
                    self.assertNotIn(words, err)


class NetworkTests(Base):
    WITH_PR = ("network", "--pr", "24", "--sha", t.HEAD, "--seat", "dot", "--provider", "gpt")

    def test_a_good_connection(self):
        repo = os.path.join(self.root, "a", "b.git")
        os.mkdir(os.path.dirname(repo))
        env = dict(os.environ, **{"GIT_%s_%s" % (who, what): "x" for who in ("AUTHOR", "COMMITTER") for what in ("NAME", "EMAIL")})

        def git(*args):
            return subprocess.run(["git", "--git-dir", repo, *args], env=env, input=b"", check=True, capture_output=True).stdout.decode().strip()
        git("init", "-q", "--bare")
        git("update-ref", "refs/heads/main", git("commit-tree", "-m", "x", git("mktree")))
        self.put(HISTORY_URL=os.path.join(self.root, "%s.git"))
        calls = []

        def api(*call):
            calls.append(call)
            return {"full_name": "A/b"}
        code, out, _ = self.run_tool(api, "network", "--repo", "a/b")
        self.assertEqual((code, calls), (0, [("GET", "/repos/a/b", "test-token")]))
        self.assertIn("Go on as usual", out)

    def unfinished(self, api, *args):
        code, out, err = self.run_tool(api, *(args or ("network",)))
        self.assertEqual((code, out), (1, ""))
        for words in ("could not finish", "Take no lease", "don't show it as out"):
            self.assertIn(words, err)

    def test_a_check_that_can_not_finish_is_no_pass_and_takes_nobody_out(self):
        for api in (pr.Refused("GitHub answered 502", status=502), pr.Refused("Could not reach GitHub"),
                    http.client.RemoteDisconnected("gone"), TimeoutError("slow")):
            with self.subTest(api=api):
                self.git_works()
                self.unfinished(mock.Mock(side_effect=api))
        self.git_answers(RESET)
        self.unfinished(mock.Mock(side_effect=AssertionError("no need")))
        fake = GitHub(comments=[ask(1)])
        self.unfinished(fake, *self.WITH_PR)
        self.assertEqual((fake.posted, fake.claims), ([], {}))

    def test_an_answer_that_is_not_this_repo_is_no_pass(self):
        self.git_works()
        for answer in (None, [], {}, {"full_name": None}, {"full_name": "other/repo"}):
            with self.subTest(answer=answer):
                self.unfinished(mock.Mock(return_value=answer))

    def test_with_a_pr_it_answers_the_asks_there_without_a_lease(self):
        fake = GitHub(comments=[ask(1), ask(2, roles=("shield", "probe")), ask(3, seat="grok")])
        self.git_answers(BAD)
        for _ in range(2):
            code, _, err = self.run_tool(fake, *self.WITH_PR)
            self.assertEqual(code, 1)
            self.assertIn("show your seat as out", err)
        self.assertEqual([re.search(r"ask=(\d+)", c["body"]).group(1) for c in fake.posted], ["1", "2"])
        self.git_works()
        self.assertEqual(self.run_tool(fake, *self.WITH_PR)[0], 0)
        self.assertEqual(len(fake.posted), 2)

    def test_a_dry_run_writes_nothing(self):
        fake = GitHub(comments=[ask(1)])
        fake.answer = mock.Mock(side_effect=AssertionError("a claim"))
        self.git_answers(BAD)
        code, out, err = self.run_tool(fake, *self.WITH_PR, "--dry-run")
        self.assertEqual((code, fake.posted), (1, []))
        self.assertIn("Nothing was posted", out)
        self.assertIn("show your seat as out", err)

    def test_with_a_pr_it_needs_to_know_who_asks(self):
        for gone in ("--sha", "--seat", "--provider"):
            with self.subTest(gone):
                args = list(self.WITH_PR)
                del args[args.index(gone):args.index(gone) + 2]
                fake = GitHub(comments=[ask(1)])
                code, _, err = self.run_tool(fake, *args)
                self.assertEqual((code, fake.posted), (1, []))
                self.assertIn("also needs", err)

    def test_an_untrusted_certificate_on_the_api(self):
        self.git_works()
        self.put(API=self.untrusted_server())
        code, out, err = self.run_tool(t.REAL_API, "network")
        self.assertEqual((code, out), (1, ""))
        self.assertIn("GitHub's API can't make a secure connection", err)
        self.assertIn("Take no lease", err)

    def test_an_untrusted_certificate_on_git(self):
        self.put(HISTORY_URL=self.untrusted_server() + "/%s.git")
        code, _, err = self.run_tool(mock.Mock(side_effect=AssertionError("no need")), "network")
        self.assertEqual(code, 1)
        self.assertIn("git can't make a secure connection", err)

    def test_only_this_check_goes_without_a_pr(self):
        for action in ("lease", "result", "gate"):
            with self.subTest(action), contextlib.redirect_stderr(io.StringIO()) as err, self.assertRaises(SystemExit):
                pr.main([action])
            self.assertIn("--pr", err.getvalue())


if __name__ == "__main__":
    unittest.main(verbosity=1)
