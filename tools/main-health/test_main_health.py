"""Offline tests for the daily check of main. Run: python3 tools/main-health/test_main_health.py"""
import io
import json
import os
import subprocess
import sys
import tempfile
import unittest
from contextlib import redirect_stdout
from unittest import mock

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import main_health as mh  # noqa: E402

REPO = "o/r"
ENV = {"GITHUB_REPOSITORY": REPO, "GITHUB_SHA": "a" * 40, "RUN_URL": "https://example.test/run/1", "GH_TOKEN": "t",
       "TESTS": "success", "AUDIT": "ok", "LICENSES": "ok"}


def audit(critical=0, high=0, moderate=0, low=0, total=9):
    return json.dumps({"vulnerabilities": {"secret-pkg": {}}, "metadata": {
        "vulnerabilities": {"critical": critical, "high": high, "moderate": moderate, "low": low},
        "dependencies": {"total": total}}})


def lock(**licenses):
    packages = {"": {}, "app": {}, "node_modules/@questing/app": {"link": True}}
    for name, text in licenses.items():
        packages["node_modules/" + name] = {"version": "1.0.0", "license": text}
    return json.dumps({"packages": packages})


class FakeGitHub:
    def __init__(self, issues=()):
        self.issues = [dict(i) for i in issues]
        self.writes = []

    def api(self, method, path, token, body=None):
        if method == "GET":
            page = int(path.rpartition("page=")[2])
            still_open = [i for i in self.issues if i.get("state", "open") == "open"]
            return still_open[(page - 1) * 100:page * 100]
        self.writes.append((method, path, body))
        if path.endswith("/issues"):
            made = dict(body, number=77, user={"login": mh.BOT})
            self.issues.append(made)
            return made
        if method == "PATCH":
            number = int(path.rpartition("/")[2])
            next(i for i in self.issues if i["number"] == number).update(body)
        return {}


def own_issue(number=5):
    return {"number": number, "title": mh.TITLE, "user": {"login": mh.BOT}, "body": mh.MARK + "\nold"}


class AuditTests(unittest.TestCase):
    def test_no_known_problem_is_ok(self):
        self.assertEqual(mh.audit_result(audit())[0], mh.OK)

    def test_high_or_critical_is_red(self):
        self.assertEqual(mh.audit_result(audit(high=1))[0], mh.RED)
        self.assertEqual(mh.audit_result(audit(critical=1))[0], mh.RED)

    def test_moderate_and_low_are_only_counted(self):
        state, line = mh.audit_result(audit(moderate=2, low=3))
        self.assertEqual(state, mh.OK)
        self.assertIn("2 moderate, 3 low", line)

    def test_the_public_line_never_names_a_package(self):
        self.assertNotIn("secret-pkg", mh.audit_result(audit(high=1))[1])

    def test_an_answer_that_cannot_be_read_is_never_ok(self):
        for text in ("", "oops", "[]", "null", "{}", '{"error": {"code": "ENOTFOUND"}}', '{"error": "x"}',
                     audit(total=0)):
            self.assertEqual(mh.audit_result(text)[0], mh.NOT_RUN, text)

    def test_npm_missing_or_stuck_could_not_run(self):
        for trouble in (FileNotFoundError(), subprocess.TimeoutExpired("npm", 300)):
            with mock.patch.object(mh.subprocess, "run", side_effect=trouble):
                self.assertEqual(mh.run_audit()[0], mh.NOT_RUN)


class LicenseTests(unittest.TestCase):
    def test_allowed_and_dual_licenses(self):
        for text in ("MIT", "MPL-2.0", "(MIT OR GPL-2.0)", "GPL-2.0 OR MIT", "MIT and ISC"):
            self.assertTrue(mh.license_ok(text), text)

    def test_licenses_that_need_a_decision(self):
        for text in ("GPL-3.0", "AGPL-3.0", "LGPL-3.0-or-later", "MIT AND GPL-2.0", "MIT OR ISC AND GPL-2.0",
                     "SEE LICENSE IN x", "", None, {"type": "MIT"}):
            self.assertFalse(mh.license_ok(text), text)

    def state(self, path, license, tarball, **more):
        address = "https://registry.npmjs.org/%s/-/x-1.0.0.tgz" % tarball
        item = {"version": "1.0.0", "license": license, "resolved": address}
        return mh.license_result(json.dumps({"packages": {path: dict(item, **more)}}))

    def test_every_reviewed_package_is_fine_only_with_the_license_that_was_reviewed(self):
        for name, text in mh.REVIEWED.items():
            self.assertEqual(self.state("node_modules/" + name, text, name)[0], mh.OK, name)
            for other in ("GPL-3.0", text + " AND GPL-3.0", text + " OR GPL-3.0"):
                self.assertEqual(self.state("node_modules/" + name, other, name)[0], mh.RED, (name, other))

    def test_a_name_that_only_looks_like_a_reviewed_one_is_red(self):
        for name, text in (("@img/sharp-libvips-newplatform", "LGPL-3.0-or-later"),
                           ("@img/sharp-win32-newplatform", "LGPL-3.0-or-later"),
                           ("@img/sharp-win32-newplatform", "Apache-2.0 AND LGPL-3.0-or-later"),
                           ("elkjs-extra", "EPL-2.0"), ("@other/elkjs", "EPL-2.0")):
            self.assertEqual(self.state("node_modules/" + name, text, name)[0], mh.RED, name)

    def test_another_package_in_a_reviewed_folder_is_red_and_named_for_real(self):
        for path in ("node_modules/elkjs", "node_modules/a/node_modules/elkjs"):
            state, line = self.state(path, "EPL-2.0", "unreviewed-tool", name="unreviewed-tool")
            self.assertEqual(state, mh.RED, path)
            self.assertIn("unreviewed-tool 1.0.0 (EPL-2.0)", line)

    def test_a_reviewed_package_in_another_folder_is_still_itself(self):
        for path in ("node_modules/layout", "node_modules/a/node_modules/layout"):
            self.assertEqual(self.state(path, "EPL-2.0", "elkjs", name="elkjs")[0], mh.OK, path)

    def test_an_unclear_identity_never_gets_an_exception(self):
        path = "node_modules/elkjs"
        for name in (None, "", 5, ["elkjs"], {"a": 1}):
            self.assertEqual(self.state(path, "EPL-2.0", "elkjs", name=name)[0], mh.RED, name)
        self.assertEqual(self.state(path, "EPL-2.0", "unreviewed-tool")[0], mh.RED)
        self.assertEqual(self.state(path, "EPL-2.0", "unreviewed-tool", name="elkjs")[0], mh.RED)
        for address in (None, "", "git+ssh://git@github.com/x/elkjs.git", "https://example.test/elkjs/-/x.tgz"):
            self.assertEqual(self.state(path, "EPL-2.0", "elkjs", resolved=address)[0], mh.RED, address)

    def test_red_names_each_package_and_its_license(self):
        state, line = mh.license_result(lock(good="MIT", bad="GPL-3.0", none=None))
        self.assertEqual(state, mh.RED)
        self.assertIn("bad 1.0.0 (GPL-3.0), none 1.0.0 (no license)", line)
        self.assertNotIn("good", line)

    def test_a_nested_package_is_read_by_its_own_name(self):
        self.assertEqual(self.state("node_modules/a/node_modules/elkjs", "EPL-2.0", "elkjs")[0], mh.OK)

    def test_a_lockfile_that_cannot_be_read_is_never_ok(self):
        for text in ("", "[]", "{}", '{"packages": []}', '{"packages": {"": {}}}'):
            self.assertEqual(mh.license_result(text)[0], mh.NOT_RUN, text)

    def test_the_lockfile_in_this_repo_passes(self):
        with open(os.path.join(HERE, "..", "..", "package-lock.json"), encoding="utf-8") as file:
            state, line = mh.license_result(file.read())
        self.assertEqual(state, mh.OK, line)


class FinishTests(unittest.TestCase):
    def test_the_state_reaches_the_workflow_and_only_ok_passes_the_step(self):
        for state, code in ((mh.OK, 0), (mh.RED, 1), (mh.NOT_RUN, 1)):
            with tempfile.TemporaryDirectory() as folder:
                path = os.path.join(folder, "out")
                with mock.patch.dict(os.environ, {"GITHUB_OUTPUT": path}), redirect_stdout(io.StringIO()):
                    self.assertEqual(mh.finish((state, "line")), code)
                with open(path, encoding="utf-8") as file:
                    self.assertEqual(file.read(), "state=%s\n" % state)


class ReportTests(unittest.TestCase):
    def run_report(self, github, **changes):
        env = dict(ENV, **changes)
        with mock.patch.object(mh.pr, "api", github.api), mock.patch.dict(os.environ, env), \
                redirect_stdout(io.StringIO()):
            return mh.run_report(env)

    def test_all_green_with_no_issue_writes_nothing(self):
        github = FakeGitHub()
        self.assertEqual(self.run_report(github), 0)
        self.assertEqual(github.writes, [])

    def test_a_red_check_opens_one_issue_that_names_it_and_links_the_run(self):
        github = FakeGitHub()
        self.run_report(github, TESTS="failure", LICENSES="red")
        [(method, path, body)] = github.writes
        self.assertEqual((method, path), ("POST", "/repos/o/r/issues"))
        self.assertEqual((body["title"], body["labels"]), (mh.TITLE, ["bug", "ready"]))
        self.assertIn("**Tests** failed.", body["body"])
        self.assertIn("**License check** failed.", body["body"])
        self.assertNotIn("**npm audit**", body["body"])
        self.assertIn(ENV["RUN_URL"], body["body"])

    def test_still_red_updates_the_same_issue_and_leaves_its_labels_alone(self):
        github = FakeGitHub()
        self.run_report(github, TESTS="failure")
        github.writes.clear()
        self.run_report(github, AUDIT="red")
        [(method, path, body)] = github.writes
        self.assertEqual((method, path, list(body)), ("PATCH", "/repos/o/r/issues/77", ["body"]))
        self.assertIn("**npm audit** failed.", body["body"])
        self.assertNotIn("**Tests**", body["body"])

    def test_green_again_closes_the_issue(self):
        github = FakeGitHub([own_issue()])
        self.run_report(github)
        self.assertEqual(github.issues[0]["state"], "closed")
        self.assertIn(ENV["RUN_URL"], github.writes[0][2]["body"])

    def test_a_check_that_did_not_finish_is_never_healthy(self):
        for changes in ({"TESTS": "cancelled"}, {"TESTS": "skipped"}, {"TESTS": ""}, {"AUDIT": ""},
                        {"LICENSES": "could not run"}):
            github = FakeGitHub([own_issue()])
            self.run_report(github, **changes)
            self.assertNotIn("state", github.issues[0], changes)
            self.assertIn("could not run.", github.issues[0]["body"], changes)

    def test_someone_elses_issue_or_a_pull_request_is_never_touched(self):
        others = [dict(own_issue(1), user={"login": "stranger"}), dict(own_issue(2), body="Main health"),
                  dict(own_issue(3), pull_request={"url": "x"})]
        github = FakeGitHub(others)
        self.run_report(github)
        self.assertEqual(github.writes, [])
        self.run_report(github, TESTS="failure")
        self.assertEqual([w[1] for w in github.writes], ["/repos/o/r/issues"])

    def test_its_issue_is_found_on_a_later_page(self):
        others = [{"number": n, "user": {"login": "x"}, "body": ""} for n in range(100, 200)]
        github = FakeGitHub(others + [own_issue()])
        self.run_report(github, TESTS="failure")
        self.assertEqual([w[0] for w in github.writes], ["PATCH"])

    def test_github_refusing_fails_the_run(self):
        github = FakeGitHub()
        github.api = mock.Mock(side_effect=mh.pr.Refused("no"))
        self.assertEqual(self.run_report(github), 1)


if __name__ == "__main__":
    unittest.main()
