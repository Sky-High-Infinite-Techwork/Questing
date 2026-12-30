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
import subprocess
import sys
import tempfile
import threading
import unittest
import urllib.error
from unittest import mock

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import test_post_result as t  # noqa: E402
import wake  # noqa: E402

pr = t.pr
LEASE = t.L("critic", "dot", "gpt")
BAD = "fatal: unable to access 'https://github.com/a/b.git/': SSL certificate problem: self-signed certificate"
RISKY = ["src/auth/login.ts"]  # two seats check it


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

    def git_answers(self, said, code=128):
        """Put this in git's place, and count how often it is asked."""
        git = mock.Mock(return_value=subprocess.CompletedProcess([], code, b"", said.encode()))
        self.put(plain_git=git)
        return git

    def run_tool(self, fake, *args):
        self.put(api=fake)
        out, err = io.StringIO(), io.StringIO()
        with contextlib.redirect_stdout(out), contextlib.redirect_stderr(err):
            code = pr.main(list(args))
        return code, out.getvalue(), err.getvalue()

    def lease(self, fake, *more):
        return self.run_tool(fake, *LEASE, "--no-settle", *more)


class GitHub(t.FakeGitHub):
    """The stand-in for GitHub, where a comment can also be deleted. first: a comment that lands just before ours."""
    first = None

    def __call__(self, method, path, token, body=None):
        if method == "DELETE":
            gone = int(path.rsplit("/", 1)[1])
            self.comments = [c for c in self.comments if c["id"] != gone]
            return None
        if method == "POST" and path.endswith("/comments") and self.first:
            self.comments.append(dict(self.first, body=self.first["body"] or body["body"].replace("[dot]", "[dot-2]")))
            self.first = None
        return super().__call__(method, path, token, body)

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

    def test_without_an_ask_it_is_still_said_once(self):
        fake = GitHub()
        self.assertEqual(self.broken_leases(fake, "dot", "dot-2"), ["none"])
        fake.comments.append(ask(5000))
        self.assertEqual(self.broken_leases(fake, "dot"), ["none", "5000"])

    def test_of_two_notes_at_the_same_moment_the_first_stays(self):
        fake = GitHub(comments=[ask(1)])
        fake.first = comment(900, None)
        self.assertEqual(self.broken_leases(fake, "dot"), ["1"])
        self.assertEqual([c["id"] for c in fake.notes()], [900])
        self.assertEqual(len(fake.posted), 1)  # it did post, and took its own back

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
                        return subprocess.CompletedProcess([], 128 if says else 0, b"", says.encode())
                    git.side_effect = slow
                    self.assertEqual(self.lease(fake)[0], 1)
                    self.assertEqual(fake.posted, [])

    def test_a_head_that_changes_just_before_the_note_stops_it(self):
        fake = GitHub(comments=[ask(1)])
        self.git_answers(BAD)
        real = pr.newest_ask

        def late(*args):
            fake.head = "c" * 40
            return real(*args)
        self.put(newest_ask=late)
        code, _, err = self.lease(fake)
        self.assertEqual((code, fake.posted), (1, []))
        self.assertIn("is not the head", err)
        self.assertIn("show your seat as out", err)

    def test_a_seat_that_holds_the_lease_is_told_too(self):
        fake = GitHub(comments=[ask(1), t.lease_comment(2, "critic", t.HEAD, "dot", "gpt")])
        self.assertEqual(self.broken_leases(fake, "dot"), [])

    def test_no_lease_while_the_api_can_not_be_reached(self):
        self.git_answers("", code=0)
        code, _, err = self.lease(mock.Mock(side_effect=pr.Refused("Could not reach GitHub (no such host).")))
        self.assertEqual(code, 1)
        self.assertNotIn("seat as out", err)

    def test_a_working_network_changes_nothing(self):
        git = self.git_answers("", code=0)
        fake = GitHub()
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


class GitTests(Base):
    def test_every_way_git_says_it_counts(self):
        for said in ("server certificate verification failed. CAfile: none CRLfile: none",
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
                self.assertFalse(pr.check_git_trust("a/b"))

    def test_another_fault_that_talks_of_certificates_does_not_count(self):
        self.git_answers("fatal: 'certificate problem' does not appear to be a git repository")
        self.assertFalse(pr.check_git_trust("a/b"))

    def test_git_that_can_not_run_says_nothing_about_this_computer(self):
        git = self.git_answers("")
        for error in (FileNotFoundError("git"), subprocess.TimeoutExpired("git", 60)):
            with self.subTest(error):
                git.side_effect = error
                self.assertFalse(pr.check_git_trust("a/b"))

    def test_one_slip_is_forgiven(self):
        git = self.git_answers("")
        git.side_effect = [subprocess.CompletedProcess([], 128, b"", BAD.encode()), subprocess.CompletedProcess([], 0, b"", b"")]
        self.assertTrue(pr.check_git_trust("a/b"))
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
        self.config = os.path.join(self.root, "config")
        patch = mock.patch.dict(os.environ, {"GIT_CONFIG_GLOBAL": self.config})
        patch.start()
        self.addCleanup(patch.stop)
        for name in ("GIT_SSL_CAINFO", "GIT_SSL_CAPATH", "SSL_CERT_FILE", "SSL_CERT_DIR", "CURL_CA_BUNDLE"):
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
                self.assertFalse(pr.check_git_trust("a/b"))  # it trusts the server, which holds no repo

    def test_no_login_reaches_git(self):
        seen = os.path.join(self.root, "seen")
        fake_git = os.path.join(self.root, "bin", "git")
        os.mkdir(os.path.dirname(fake_git))
        with open(fake_git, "w", encoding="utf-8") as fh:
            fh.write('#!/bin/sh\ncase "$*" in *ls-remote*) { env; echo "$@"; } > "%s";; *) exec "%s" "$@";; esac\n'
                     % (seen, shutil.which("git")))
        os.chmod(fake_git, 0o755)
        self.settings(("http.extraHeader", "Authorization: Basic hunter2"), ("credential.helper", "!echo hunter2"))
        logins = {name: "hunter2" for name in ("GH_TOKEN", "GITHUB_TOKEN", "GIT_ASKPASS", "CHECKS_READ_TOKEN")}
        logins.update(PATH=os.path.dirname(fake_git) + os.pathsep + os.environ["PATH"], GIT_CONFIG_COUNT="1",
                      GIT_CONFIG_KEY_0="http.extraHeader", GIT_CONFIG_VALUE_0="hunter2")
        with mock.patch.dict(os.environ, logins):
            self.assertTrue(pr.check_git_trust("a/b"))
        with open(seen, encoding="utf-8") as fh:
            found = fh.read()
        self.assertIn("refs/heads/main", found)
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


class NetworkTests(Base):
    def test_a_good_connection(self):
        subprocess.run(["git", "init", "-q", "--bare", os.path.join(self.root, "repo.git")], check=True)
        self.put(HISTORY_URL=os.path.join(self.root, "%s.git"))
        calls = []
        code, out, _ = self.run_tool(lambda *call: calls.append(call), "network", "--repo", "repo")
        self.assertEqual((code, calls), (0, [("GET", "/repos/repo", "test-token")]))
        self.assertIn("Go on as usual", out)

    def test_a_check_that_can_not_finish_is_no_pass_and_takes_nobody_out(self):
        for git, api in ((0, pr.Refused("GitHub answered 502", status=502)), (0, pr.Refused("Could not reach GitHub")),
                         (0, http.client.RemoteDisconnected("gone")), (0, TimeoutError("slow")), (128, None)):
            with self.subTest(git=git, api=api):
                self.git_answers("fatal: unable to access 'https://github.com/': Connection reset", code=git)
                code, out, err = self.run_tool(mock.Mock(side_effect=api), "network")
                self.assertEqual((code, out), (1, ""))
                self.assertIn("could not finish", err)
                self.assertIn("Take no lease", err)
                self.assertIn("don't show it as out", err)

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

    def test_only_this_check_goes_without_a_pr(self):
        for action in ("lease", "result", "gate"):
            with self.subTest(action), contextlib.redirect_stderr(io.StringIO()) as err, self.assertRaises(SystemExit):
                pr.main([action])
            self.assertIn("--pr", err.getvalue())


if __name__ == "__main__":
    unittest.main(verbosity=1)
