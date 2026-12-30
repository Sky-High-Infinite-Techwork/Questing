"""Offline tests for the check that a seat can really reach GitHub: real git, and a server here with a certificate that
nobody trusts. Run: python3 tools/post-result/test_network.py"""
import contextlib
import http.server
import io
import os
import ssl
import subprocess
import sys
import tempfile
import threading
import unittest
from unittest import mock

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import test_post_result as t  # noqa: E402
import wake  # noqa: E402

pr = t.pr
LEASE = t.L("critic", "dot", "gpt")
ASK = {"id": 1, "body": wake.build_ask(wake.argparse.Namespace(
    to="dot", pr=24, sha=t.HEAD, roles=["critic"], round=1, sender="duet", details=None)),
    "created_at": t.now_iso(1), "author_association": "OWNER"}


class Base(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.root = folder.name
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
        server = http.server.ThreadingHTTPServer(("localhost", 0), http.server.BaseHTTPRequestHandler)
        server.handle_error = lambda *_: None  # each visitor hangs up, which is the point
        server.socket = context.wrap_socket(server.socket, server_side=True)
        threading.Thread(target=server.serve_forever, daemon=True).start()
        self.addCleanup(server.server_close)
        self.addCleanup(server.shutdown)
        patch = mock.patch.dict(os.environ, {"NO_PROXY": "localhost", "no_proxy": "localhost"})
        patch.start()
        self.addCleanup(patch.stop)
        return "https://localhost:%d" % server.server_port

    def git_answers(self, said, code=128):
        """Put this in git's place, and count how often it is asked."""
        ran = mock.Mock(return_value=subprocess.CompletedProcess([], code, b"", said.encode()))
        self.put(subprocess=mock.Mock(wraps=subprocess, run=ran, SubprocessError=subprocess.SubprocessError))
        return ran

    def run_tool(self, fake, *args):
        self.put(api=fake)
        out, err = io.StringIO(), io.StringIO()
        with contextlib.redirect_stdout(out), contextlib.redirect_stderr(err):
            code = pr.main(list(args))
        return code, out.getvalue(), err.getvalue()

    def lease(self, fake, *more):
        return self.run_tool(fake, *LEASE, "--no-settle", *more)


class LeaseTests(Base):
    def test_an_untrusted_certificate_gives_one_note_and_no_lease(self):
        self.put(HISTORY_URL=self.untrusted_server() + "/%s.git")
        fake = t.FakeGitHub(comments=[ASK])
        for _ in range(2):  # it is asked for more than one role, and tries each
            code, _, err = self.lease(fake)
            self.assertEqual(code, 1)
            self.assertIn("show your seat as out", err)
        self.assertEqual(len(fake.posted), 1)
        note = fake.posted[0]["body"]
        self.assertTrue(note.startswith("[dot] I can't check this PR now"))
        self.assertEqual(len(note.splitlines()), 1)
        self.assertEqual(pr.leases_for(fake.comments, "critic", t.HEAD), [])

    def test_the_note_hands_the_review_to_the_next_seat_at_once(self):
        self.git_answers("fatal: SSL certificate problem: self-signed certificate")
        fake = t.FakeGitHub(comments=[ASK])
        asked = wake.argparse.Namespace(pr=24, roles=["critic"])
        built_by_claude = ({"claude-2"}, {"claude"}, set(), False)

        def says():
            return wake.next_step(asked, built_by_claude, False, fake.comments, t.HEAD, {"labels": []})
        self.assertIn("Next: dot", says())
        self.lease(fake)
        self.assertNotIn("Next: dot", says())
        self.assertIn("Next: grok", says())

    def test_a_second_ask_gets_its_own_note(self):
        self.git_answers("fatal: SSL certificate problem: self-signed certificate")
        fake = t.FakeGitHub(comments=[ASK])
        self.lease(fake)
        fake.comments.append(dict(ASK, id=5000))
        self.lease(fake)
        self.lease(fake)
        self.assertEqual(len(fake.posted), 2)

    def test_a_second_session_answers_an_ask_to_its_seat(self):
        self.git_answers("fatal: SSL certificate problem: self-signed certificate")
        fake = t.FakeGitHub()
        for ask in (None, ASK):
            fake.comments += [ask] if ask else []
            self.run_tool(fake, *t.L("critic", "dot-2", "gpt"), "--no-settle")
        self.assertEqual([c["body"][:7] for c in fake.posted], ["[dot-2]", "[dot-2]"])

    def test_a_working_network_changes_nothing(self):
        git = self.git_answers("", code=0)
        fake = t.FakeGitHub()
        code, out, _ = self.lease(fake)
        self.assertEqual(code, 0)
        self.assertIn("Lease won", out)
        self.assertEqual(len(fake.posted), 1)
        self.assertEqual(git.call_count, 1)

    def test_a_dry_run_posts_no_note(self):
        self.git_answers("fatal: SSL certificate problem: self-signed certificate")
        fake = t.FakeGitHub()
        self.assertEqual(self.lease(fake, "--dry-run")[0], 0)
        self.assertEqual(fake.posted, [])


class GitTests(Base):
    def test_every_way_git_says_it_counts(self):
        for said in ("server certificate verification failed. CAfile: none CRLfile: none",
                     "SSL certificate problem: certificate has expired",
                     "error setting certificate file: /etc/none.crt",
                     "gnutls_handshake() failed: The TLS connection was non-properly terminated.",
                     "schannel: next InitializeSecurityContext failed: SEC_E_UNTRUSTED_ROOT"):
            with self.subTest(said):
                git = self.git_answers("fatal: unable to access 'https://github.com/a/b.git/': " + said)
                with self.assertRaises(pr.NoTrust):
                    pr.check_git_trust("a/b")
                self.assertEqual(git.call_count, 2)

    def test_other_trouble_is_not_a_certificate_problem(self):
        git = self.git_answers("fatal: unable to access 'https://github.com/a/tls-ssl.git/': Could not resolve host: github.com")
        pr.check_git_trust("a/tls-ssl")
        self.assertEqual(git.call_count, 1)
        for error in (FileNotFoundError("git"), subprocess.TimeoutExpired("git", 60)):
            with self.subTest(error):
                git.side_effect = error
                pr.check_git_trust("a/b")

    def test_one_slip_is_forgiven(self):
        git = self.git_answers("")
        git.side_effect = [subprocess.CompletedProcess([], 128, b"", b"fatal: OpenSSL SSL_connect: Connection reset by peer"),
                           subprocess.CompletedProcess([], 0, b"", b"")]
        pr.check_git_trust("a/b")
        self.assertEqual(git.call_count, 2)

    def test_a_login_in_an_address_is_never_shown(self):
        self.git_answers("fatal: unable to access 'https://me:hunter2@github.com/a/b.git/': SSL certificate problem")
        with self.assertRaises(pr.NoTrust) as caught:
            pr.check_git_trust("a/b")
        self.assertNotIn("hunter2", str(caught.exception))


class NetworkTests(Base):
    def test_a_good_connection(self):
        subprocess.run(["git", "init", "-q", "--bare", os.path.join(self.root, "repo.git")], check=True)
        self.put(HISTORY_URL=os.path.join(self.root, "%s.git"))
        calls = []
        code, out, _ = self.run_tool(lambda *call: calls.append(call), "network", "--repo", "repo")
        self.assertEqual((code, calls), (0, [("GET", "/repos/repo", "test-token")]))
        self.assertIn("Go on as usual", out)

    def test_an_untrusted_certificate_on_the_api(self):
        self.git_answers("", code=0)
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

    def test_other_trouble_on_the_api_is_told_and_takes_nobody_out(self):
        self.git_answers("", code=0)
        code, out, _ = self.run_tool(mock.Mock(side_effect=pr.Refused("GitHub answered 502", status=502)), "network")
        self.assertEqual(code, 0)
        self.assertIn("502", out)

    def test_only_this_check_goes_without_a_pr(self):
        for action in ("lease", "result", "gate"):
            with self.subTest(action), contextlib.redirect_stderr(io.StringIO()) as err, self.assertRaises(SystemExit):
                pr.main([action])
            self.assertIn("--pr", err.getvalue())


if __name__ == "__main__":
    unittest.main(verbosity=1)
