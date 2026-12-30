"""Offline tests for results that still count after main is brought in: real git history, a fake GitHub.
Run: python3 tools/post-result/test_older_results.py"""
import contextlib
import io
import itertools
import os
import subprocess
import sys
import tempfile
import unittest
from unittest import mock

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import test_post_result as t  # noqa: E402
import test_wake as w  # noqa: E402

pr = t.pr
LINES = ["line %d" % n for n in range(1, 41)]
GREEN = [{"name": n, "status": "completed", "conclusion": "success"} for n in ("soft-checks", "full-checks")]


class Repo:
    """A small real repository. The PR's branch is "work", and it changes line 20 of app.txt."""

    def __init__(self, test):
        folder = tempfile.TemporaryDirectory()
        test.addCleanup(folder.cleanup)
        self.root = folder.name
        self.place = os.path.join(self.root, pr.DEFAULT_REPO + ".git")
        os.makedirs(self.place)
        for name, value in (("HISTORY_URL", os.path.join(self.root, "%s.git")), ("FETCH_WAIT", 0)):
            patch = mock.patch.object(pr, name, value)
            patch.start()
            test.addCleanup(patch.stop)
        self.git("init", "-q", "-b", "main")
        self.commit("start", app=LINES, other=["one"])
        self.git("checkout", "-q", "-b", "work")
        self.reviewed = self.commit("the change", app=self.line(20, "changed"))

    def git(self, *args):
        env = dict({k: v for k, v in os.environ.items() if not k.startswith("GIT_")}, GIT_CONFIG_GLOBAL=os.devnull,
                   GIT_CONFIG_NOSYSTEM="1")
        who = ["-c", "user.name=t", "-c", "user.email=t@example.test"]
        return subprocess.run(["git", "-C", self.place] + who + list(args), env=env, check=True, capture_output=True,
                              text=True).stdout.strip()

    def line(self, number, text, start=None):
        lines = list(start or self.read("app"))
        lines[number - 1] = text
        return lines

    def read(self, name):
        with open(os.path.join(self.place, name + ".txt"), encoding="utf-8") as f:
            return f.read().splitlines()

    def write(self, **files):
        for name, lines in files.items():
            with open(os.path.join(self.place, name + ".txt"), "w", encoding="utf-8") as f:
                f.write("\n".join(lines) + "\n")
        self.git("add", "--all")

    def commit(self, message, **files):
        self.write(**files)
        self.git("commit", "-q", "--allow-empty", "-m", message)
        return self.head()

    def head(self):
        return self.git("rev-parse", "HEAD")

    def on_main(self, **files):
        """One more commit on main."""
        self.git("checkout", "-q", "main")
        self.commit("main moves", **files)
        self.git("checkout", "-q", "work")

    def bring_main(self, *how):
        self.git("merge", "-q", "--no-ff", "--no-edit", *(how or ("main",)))
        return self.head()

    def moved(self):
        """Main moves in another file and comes in with a clean merge."""
        self.on_main(other=self.git("show", "main:other.txt").splitlines() + ["more"])
        return self.bring_main()

    def by_hand(self, message="by hand", **files):
        """Bring main in, and put these files in the merge commit itself."""
        try:
            self.git("merge", "-q", "--no-ff", "--no-commit", "main")
        except subprocess.CalledProcessError:
            pass  # a conflict
        return self.commit(message, **files)


class GitHub(t.FakeGitHub):
    """The fake GitHub, which reads a commit's parents from the real repository."""

    def __init__(self, repo, comments, risky=False, checks=GREEN, **kw):
        body = t.BODY.replace("sonnet", "claude-opus-5-6").replace("Risky: no", "Risky: " + ("yes" if risky else "no"))
        super().__init__(head=repo.head(), comments=comments, body=kw.pop("body", body), checks=checks, **kw)
        self.repo = repo

    def __call__(self, method, path, token, body=None):
        if method == "GET" and path.endswith("/commits/" + self.head):
            return {"parents": [{"sha": p} for p in self.repo.git("rev-parse", self.head + "^@").split()]}
        return super().__call__(method, path, token, body)


def passes(sha, seat="dot", provider="gpt", first=1, roles=pr.GATE_ROLES, **kw):
    return [t.result_comment(first + n, role, sha, seat, provider, "pass", **kw) for n, role in enumerate(roles)]


def two(sha):
    return passes(sha) + passes(sha, "duet-9", "claude", 11)


class WhatStillCounts(unittest.TestCase):
    def setUp(self):
        self.repo = Repo(self)

    def gate(self, comments, **kw):
        fake = GitHub(self.repo, comments, **kw)
        before = [dict(c) for c in fake.comments]
        code, out, err = t.run(fake, "gate", "--pr", "24")
        self.assertEqual(fake.comments, before)  # what GitHub said is never changed in place
        self.assertEqual(err, "")
        return code, out

    def counts(self, comments=None, **kw):
        code, out = self.gate(comments or passes(self.repo.reviewed), **kw)
        self.assertEqual(code, 0, out)
        self.assertIn("From %s, still counts: critic pass by dot" % self.repo.reviewed[:8], out)
        return out

    def starts_over(self, why, comments=None):
        code, out = self.gate(comments or passes(self.repo.reviewed))
        self.assertEqual(code, 1, out)
        for role in pr.GATE_ROLES:
            self.assertIn("- %s: needs 1 pass, has 0" % role, out)
        self.assertIn("From %s, does not count here: critic pass by dot, shield pass by dot, probe pass by dot. Why: "
                      % self.repo.reviewed[:8], out)
        self.assertIn(why, out)
        return out

    # Only a merge of main carries passes over.

    def test_passes_still_count_after_a_clean_merge_of_main(self):
        self.repo.moved()
        self.assertIn("critic: ok [dot/gpt/gpt-6.3-astra pass final from %s]" % self.repo.reviewed[:8], self.counts())

    def test_main_may_come_in_more_than_once(self):
        for _ in range(3):
            self.repo.moved()
        self.counts()

    def test_main_may_change_the_same_file_far_from_the_change(self):
        self.repo.on_main(app=self.repo.line(2, "new", LINES)[:5] + ["added"] * 9 + LINES[5:])
        self.repo.bring_main()
        self.counts()

    def test_main_may_come_in_through_a_pull_request_of_its_own(self):
        self.repo.on_main(other=["two"])
        self.repo.git("checkout", "-q", "-b", "bring-main")
        self.repo.bring_main()
        self.repo.git("checkout", "-q", "work")
        self.repo.bring_main("bring-main")
        self.counts()

    def test_which_side_of_the_merge_is_main_does_not_matter(self):
        self.repo.on_main(other=["two"])
        self.repo.git("checkout", "-q", "-B", "work", "main")
        self.repo.bring_main(self.repo.reviewed)
        self.counts()

    def test_main_may_move_on_after_it_came_in(self):
        self.repo.moved()
        self.repo.on_main(other=["much later"])
        self.counts()

    def test_a_result_on_the_head_itself_asks_for_no_history(self):
        with mock.patch.object(pr, "judge_older", side_effect=AssertionError("no need")):
            self.assertEqual(self.gate(passes(self.repo.reviewed))[0], 0)

    def test_a_new_commit_starts_over(self):
        self.repo.commit("one more", other=["mine"])
        with mock.patch.object(pr, "History", side_effect=AssertionError("no need")):
            self.starts_over("is not a merge of main")

    def test_a_new_commit_before_or_after_the_merge_starts_over(self):
        mine = self.repo.commit("one more", mine=["x"])
        self.repo.moved()
        self.starts_over("%s is a new commit" % mine[:8])
        self.repo.commit("and one after", mine=["y"])
        self.starts_over("is not a merge of main")

    def test_even_a_new_commit_that_changes_nothing_starts_over(self):
        empty = self.repo.commit("empty")
        self.repo.moved()
        self.starts_over("%s is a new commit" % empty[:8])

    def test_a_conflict_fixed_by_hand_starts_over(self):
        self.repo.on_main(app=self.repo.line(20, "main's own", LINES))
        head = self.repo.by_hand(app=self.repo.line(20, "changed", LINES))
        self.starts_over("%s had a conflict that was fixed by hand" % head[:8])

    def test_a_change_hidden_in_the_merge_commit_starts_over(self):
        self.repo.on_main(other=["two"])
        head = self.repo.by_hand(extra=["never reviewed"])
        self.starts_over("%s holds a change of its own" % head[:8])

    def test_a_hidden_change_in_an_earlier_merge_starts_over(self):
        self.repo.on_main(other=["two"])
        hidden = self.repo.by_hand(extra=["never reviewed"])
        self.repo.moved()
        self.starts_over("%s holds a change of its own" % hidden[:8])

    def test_a_merge_that_drops_what_main_brought_starts_over(self):
        self.repo.on_main(other=["two"])
        self.repo.bring_main("-s", "ours", "main")
        self.starts_over("holds a change of its own")

    def test_another_branch_merged_in_starts_over(self):
        self.repo.git("checkout", "-q", "-b", "side", "main")
        self.repo.commit("side work", side=["x"])
        self.repo.git("checkout", "-q", "work")
        self.repo.bring_main("side")
        self.starts_over("is a new commit")

    def test_a_branch_that_main_took_in_is_not_main(self):
        """Its tip is in main's history, but it was never what main held."""
        self.repo.git("checkout", "-q", "-b", "side", "main")
        self.repo.commit("side work", side=["x"])
        self.repo.git("checkout", "-q", "main")
        self.repo.commit("main moves", other=["two"])
        self.repo.bring_main("side")
        self.repo.git("checkout", "-q", "work")
        self.repo.bring_main("side")
        self.starts_over("is a new commit")

    def test_a_fix_that_another_pull_request_took_to_main_is_still_a_new_commit(self):
        """A second branch, built on this one, went into main with a merge commit that kept its commits."""
        fail = t.result_comment(50, "critic", self.repo.reviewed, "grok", "grok", "fail")
        self.repo.commit("the fix", mine=["fixed"])
        self.repo.git("checkout", "-q", "-b", "second", "work")
        self.repo.commit("second", second=["x"])
        self.repo.git("checkout", "-q", "main")
        self.repo.bring_main("second")
        self.repo.git("checkout", "-q", "work")
        self.repo.bring_main()
        out = self.gate([fail] + passes(self.repo.head()))[1]
        self.assertNotIn("still blocks", out)
        for role in pr.GATE_ROLES:
            self.assertIn(role + ": ok", out)

    def test_a_merge_of_three_branches_starts_over(self):
        self.repo.on_main(other=["two"])
        self.repo.git("checkout", "-q", "-b", "side", "main~1")
        self.repo.commit("side work", side=["x"])
        self.repo.git("checkout", "-q", "work")
        self.repo.bring_main("main", "side")
        self.starts_over("is not a merge of main")

    def test_a_merge_of_three_branches_before_main_came_in_starts_over(self):
        self.repo.on_main(other=["two"])
        self.repo.git("checkout", "-q", "-b", "side", "main~1")
        self.repo.commit("side work", side=["x"])
        self.repo.git("checkout", "-q", "work")
        three = self.repo.bring_main("main", "side")
        self.repo.moved()
        self.starts_over("%s is a new commit" % three[:8])

    def test_a_rebase_starts_over(self):
        self.repo.on_main(other=["two"])
        self.repo.git("rebase", "-q", "main")
        self.starts_over("is not a merge of main")
        self.repo.moved()
        self.starts_over("the branch was rewritten")

    def test_a_force_push_starts_over(self):
        self.repo.git("commit", "-q", "--amend", "-m", "again")
        self.repo.moved()
        self.starts_over("the branch was rewritten")

    def test_a_change_of_its_own_that_reads_differently_starts_over(self):
        for what, files in (("a line next to it", {"app": self.repo.line(18, "nearby", LINES)}),
                            ("the same change on main", {"app": self.repo.line(20, "changed", LINES)})):
            with self.subTest(what):
                self.repo = Repo(self)
                self.repo.on_main(**files)
                self.repo.bring_main()
                self.starts_over("own changes are not the same")

    def test_each_older_commit_is_judged_by_itself(self):
        first = self.repo.reviewed
        self.repo.reviewed = self.repo.commit("a fix", app=self.repo.line(20, "fixed"))
        self.repo.moved()
        out = self.counts([t.result_comment(50, "critic", first, "grok", "grok", "fail")] + passes(self.repo.reviewed))
        self.assertIn("From %s, does not count here: critic fail by grok. Why: %s is a new commit."
                      % (first[:8], self.repo.reviewed[:8]), out)

    # Nobody can tell: passes don't carry over, and the tool says why.

    def test_history_that_cannot_be_read_starts_over_and_says_why(self):
        self.repo.moved()
        real = subprocess.run

        def breaks(word):
            def ran(args, **kw):
                if word in args:
                    return subprocess.CompletedProcess(args, 128, b"", b"fatal: broken " + word.encode())
                return real(args, **kw)
            return ran
        for word in ("init", "fetch", "rev-list", "merge-tree", "diff"):
            with self.subTest(word), mock.patch.object(pr.subprocess, "run", breaks(word)):
                why = "git %s failed with code 128" % word
                out = self.starts_over(why)
                self.assertNotIn("broken", out)  # git's own words can hold a login
                self.assertIn("- could not tell whether the reviews of %s still count (%s)" % (self.repo.reviewed[:8], why), out)
        for error in (FileNotFoundError("git"), subprocess.TimeoutExpired("git", 60)):
            def fails(args, error=error, **kw):
                if args[1:3] == ["-C", self.repo.place]:
                    return real(args, **kw)  # the test's own reading
                raise error
            with self.subTest(error), mock.patch.object(pr.subprocess, "run", fails):
                self.starts_over("git could not run (%s)" % type(error).__name__)

    def test_a_fetch_is_tried_again(self):
        self.repo.moved()
        real, tries = pr.History.git, []

        def git(history, *args, **kw):
            if args[0] == "fetch":
                tries.append(args)
                if len(tries) == 1:
                    raise pr.NoHistory("lost contact")
            return real(history, *args, **kw)
        with mock.patch.object(pr.History, "git", git):
            self.counts()
        self.assertEqual(len(tries), 2)

    def test_the_login_never_reaches_git(self):
        """Not on its command line and not in its surroundings, for the fetch and for everything after it."""
        self.repo.moved()
        logins = {name: "made-up-login" for name in (
            "GH_TOKEN", "GITHUB_TOKEN", "GH_ENTERPRISE_TOKEN", "ACTIONS_RUNTIME_TOKEN", "A_LOGIN_ADDED_LATER",
            "GIT_ASKPASS", "SSH_ASKPASS", "GIT_CONFIG_PARAMETERS", "GIT_CONFIG_KEY_0", "GIT_CONFIG_VALUE_0", "XDG_CONFIG_HOME")}
        home = os.path.join(self.repo.root, "home")
        os.makedirs(home)
        t.safe_above(self, os.path.realpath(self.repo.root))
        trusted = os.path.join(os.path.realpath(self.repo.root), "ca.crt")
        with open(trusted, "w", encoding="utf-8") as f:
            f.write("made up")
        os.chmod(trusted, 0o644)
        internet = {"HTTPS_PROXY": "http://proxy.invalid:1", "GIT_SSL_CAINFO": trusted}
        real, seen = subprocess.run, []

        def ran(args, **kw):
            if "--git-dir" in args:  # the tool's own, not this test's stand-in for GitHub
                seen.append(("fetch" in args, args, kw.get("env") or os.environ))
            return real(args, **kw)
        with mock.patch.dict(os.environ, {**logins, **internet, "HOME": home}), mock.patch.object(pr.subprocess, "run", ran):
            self.counts()
        self.assertEqual({fetching for fetching, _, _ in seen}, {True, False})
        for fetching, args, env in seen:
            with self.subTest(args):
                self.assertFalse({"test-token", "made-up-login"} & {*args, *env.values()})
                self.assertNotIn("test-token", " ".join(args))
                self.assertFalse(set(logins) & set(env))
                # Its home must be the throwaway folder. With no HOME at all, git finds the real one and its .netrc.
                self.assertEqual(env.get("HOME"), args[args.index("--git-dir") + 1])
                self.assertEqual({k: v for k, v in env.items() if k in internet}, internet if fetching else {})

    def test_settings_on_this_computer_change_nothing(self):
        """These would make git see a conflict where there is none, or put its files in the wrong place."""
        self.repo.on_main(app=["added"] + LINES)
        self.repo.bring_main()
        home = os.path.join(self.repo.root, "home")
        os.makedirs(os.path.join(home, "git"))
        for name, text in (("config", "[merge]\n\tdefault = binary\n"), ("attributes", "* -merge\n")):
            with open(os.path.join(home, "git", name), "w", encoding="utf-8") as f:
                f.write(text)
        for settings in ({"GIT_CONFIG_GLOBAL": os.path.join(home, "git", "config")}, {"XDG_CONFIG_HOME": home},
                         {"GIT_DIR": "/nowhere", "GIT_INDEX_FILE": "/nowhere", "GIT_OBJECT_DIRECTORY": "/nowhere"}):
            with self.subTest(settings), mock.patch.dict(os.environ, settings):
                self.counts()

    def test_an_answer_without_parents_is_refused(self):
        self.repo.moved()
        fake = GitHub(self.repo, passes(self.repo.reviewed))
        fake.repo = mock.Mock(git=lambda *_: "")
        with mock.patch.object(pr, "api", fake):
            self.assertEqual(pr.judge_older("r", fake.head, ["x"], "t")["x"][0], "none")
        for answer in (None, [], {}, {"parents": None}):
            with mock.patch.object(pr, "api", lambda *_: answer), self.assertRaises(pr.Refused):
                pr.judge_older("r", fake.head, ["x"], "t")

    # A failed review carries over too.

    def test_bringing_main_in_cannot_clear_a_fail(self):
        fail = t.result_comment(50, "critic", self.repo.reviewed, "grok", "grok", "fail")
        for how in ("clean", "by hand", "extra", "drops main"):
            with self.subTest(how):
                self.repo = Repo(self)
                fail = t.result_comment(50, "critic", self.repo.reviewed, "grok", "grok", "fail")
                self.repo.on_main(**({"app": self.repo.line(20, "main's own", LINES)} if how == "by hand" else {"other": ["two"]}))
                if how == "clean":
                    self.repo.bring_main()
                elif how == "drops main":
                    self.repo.bring_main("-s", "ours", "main")
                else:
                    self.repo.by_hand(**({"app": self.repo.line(20, "changed", LINES)} if how == "by hand" else {"extra": ["x"]}))
                code, out = self.gate([fail] + passes(self.repo.head()))  # new passes don't clear it either
                self.assertEqual(code, 1)
                self.assertIn("- critic: fail by grok", out)
                code, _, err = t.run(GitHub(self.repo, [fail], risky=True), *t.L("critic", "dot", "gpt", sha=self.repo.head()))
                self.assertEqual(code, 1)
                self.assertIn("Push the fix as its own commit", err)

    def test_bringing_main_in_cannot_clear_a_result_nobody_can_read(self):
        unclear = t.result_comment(50, "critic", self.repo.reviewed, "grok", "grok", "fail")
        unclear["body"] = unclear["body"].replace("Verdict: fail", "Verdict: blocked")
        self.repo.on_main(app=self.repo.line(20, "main's own", LINES))
        self.repo.by_hand(app=self.repo.line(20, "changed", LINES))
        code, out = self.gate([unclear] + passes(self.repo.head()))
        self.assertEqual(code, 1)
        self.assertIn("- critic: the result by grok can't be read", out)
        with mock.patch.object(pr.History, "fetch", side_effect=pr.NoHistory("no contact")):
            code, out = self.gate([unclear] + passes(self.repo.head()))
        self.assertEqual(code, 1)
        self.assertIn("- could not tell whether the reviews of", out)

    def test_a_fail_nobody_can_place_holds_the_gate(self):
        self.repo.moved()
        fail = t.result_comment(50, "shield", self.repo.reviewed, "grok", "grok", "fail")
        with mock.patch.object(pr.History, "fetch", side_effect=pr.NoHistory("no contact")):
            code, out = self.gate([fail] + passes(self.repo.head()))
            self.assertEqual(code, 1)
            self.assertIn("- could not tell whether the reviews of %s still count (no contact)" % self.repo.reviewed[:8], out)
            # An older pass that is not needed any more holds nothing up.
            self.assertEqual(self.gate(passes(self.repo.reviewed) + passes(self.repo.head(), first=11))[0], 0)

    def test_a_fail_fixed_in_its_own_commit_is_gone(self):
        fail = t.result_comment(50, "critic", self.repo.reviewed, "grok", "grok", "fail")
        self.repo.commit("the fix", app=self.repo.line(20, "fixed"))
        head = self.repo.moved()
        self.assertEqual(self.gate([fail] + passes(head))[0], 0)

    # Who may check doesn't change.

    def test_the_same_people_may_check(self):
        old = self.repo.reviewed
        self.repo.moved()
        for what, comments, risky, says in (
                ("the builder", passes(old, "claude-2", "claude"), False, "needs 1 pass, has 0"),
                ("the builder's model", passes(old, "duet-9", "claude", model="claude-opus-5-6"), False, "needs 1 pass, has 0"),
                ("not final", passes(old, final=False), False, "it is not marked final"),
                ("a stranger", passes(old, assoc="NONE"), False, "needs 1 pass, has 0"),
                ("one of two", passes(old), True, "needs 2 pass, has 1"),
                ("one seat twice", passes(old) + passes(self.repo.head(), first=11), True, "needs 2 pass, has 1"),
                ("one company", passes(old, "duet-8", "claude") + passes(old, "duet-9", "claude", 11), True, "different company")):
            with self.subTest(what):
                code, out = self.gate(comments, risky=risky)
                self.assertEqual(code, 1, out)
                self.assertIn(says, out)
        self.assertEqual(self.gate(two(old), risky=True)[0], 0)
        self.assertEqual(self.gate(passes(old) + passes(self.repo.head(), "duet-9", "claude", 11), risky=True)[0], 0)

    def test_the_plan_check_and_phone_check_carry_over_too(self):
        old, notes = self.repo.reviewed, "Plan check: https://github.com/SkyyPlayz/Questing-Ops/pull/1#issuecomment-1\nPhone run: read it"
        self.repo.moved()
        comments = passes(old) + passes(old, first=21, roles=pr.SINGLE_ROLES, notes=notes)
        phones = [{"id": 1, "name": n, "status": "completed", "conclusion": "success", "check_suite": {"id": t.SUITE},
                   "app": {"slug": "github-actions"}} for n in pr.PHONE_CHECKS]
        out = self.gate(comments, branch="section/x", files=[pr.PHONE_WORKFLOW_FILE], checks=GREEN + phones)[1]
        for role in pr.SINGLE_ROLES:
            self.assertIn("%s: ok [dot/gpt/gpt-6.3-astra pass final from %s]" % (role, old[:8]), out)

    # Checks still have to pass on the new head.

    def test_the_simulated_phones_must_still_pass_on_the_new_head(self):
        self.repo.moved()
        code, out = self.gate(passes(self.repo.reviewed), files=["app/index.tsx"])
        self.assertEqual(code, 1)
        self.assertIn("critic: ok", out)
        self.assertIn("- phones: ", out)

    def test_only_check_results_carry_over(self):
        self.repo.moved()
        proof = {"id": 60, "author_association": "OWNER", "created_at": t.now_iso(),
                 "body": "<!-- questing-speed-proof sha=%s -->" % self.repo.reviewed}
        fix = t.result_comment(62, "fix-round", self.repo.reviewed, "claude-2", "claude", "pass")
        read, _ = pr_read(self.repo, passes(self.repo.reviewed) + [
            proof, fix, t.lease_comment(61, "critic", self.repo.reviewed, "grok", "grok")])
        self.assertEqual(read[3:5], [proof, fix])
        self.assertEqual(pr.live_leases(read, "critic", self.repo.head()), [])

    # The lease follows the same answer.

    def test_a_seat_whose_pass_still_counts_is_not_asked_twice(self):
        old = self.repo.reviewed
        head = self.repo.moved()
        for risky in (False, True):
            fake = GitHub(self.repo, passes(old), risky=risky)
            code, _, err = t.run(fake, *t.L("critic", "dot", "gpt", sha=head))
            self.assertEqual(code, 1)
            self.assertIn("already posted a critic result (pass) on %s, and it still counts" % old[:8], err)
            self.assertEqual(fake.posted, [])

    def test_a_filled_place_is_not_open_again(self):
        old = self.repo.reviewed
        head = self.repo.moved()
        for risky, comments, code in ((False, passes(old), 1), (True, passes(old), 0), (True, two(old), 1)):
            fake = GitHub(self.repo, comments, risky=risky)
            self.assertEqual(t.run(fake, *t.L("critic", "grok", "grok", sha=head))[0], code, (risky, len(comments)))
            self.assertEqual(len(fake.posted), 1 - code)

    def test_the_other_place_can_be_taken_and_filled(self):
        old = self.repo.reviewed
        head = self.repo.moved()
        fake = GitHub(self.repo, passes(old), risky=True)
        for role in pr.GATE_ROLES:
            for args in (t.L(role, "duet-9", "claude", sha=head), t.R(role, "duet-9", "claude", "pass", sha=head)):
                code, _, err = t.run(fake, *args)
                self.assertEqual(code, 0, err)
        self.assertEqual(t.run(fake, "gate", "--pr", "24")[0], 0)

    def test_a_result_for_a_place_that_is_still_filled_is_refused(self):
        """Its lease was taken by hand, or before the history could be read."""
        old = self.repo.reviewed
        head = self.repo.moved()
        for risky, comments in ((False, passes(old)), (True, two(old))):
            lease = t.lease_comment(90, "critic", head, "grok", "grok")
            fake = GitHub(self.repo, comments + [lease], risky=risky)
            code, _, err = t.run(fake, *t.R("critic", "grok", "grok", "pass", sha=head))
            self.assertEqual((code, fake.posted), (1, []), err)
            fake = GitHub(self.repo, [lease], risky=risky)  # with no older pass, the same result goes through
            self.assertEqual(t.run(fake, *t.R("critic", "grok", "grok", "pass", sha=head))[0], 0)

    def test_one_lease_looks_at_the_history_once(self):
        head = self.repo.moved()
        fake = GitHub(self.repo, passes(self.repo.reviewed), risky=True)
        with mock.patch.object(pr, "judge_older", side_effect=pr.judge_older) as judge:
            code, out, err = t.run(fake, *t.L("critic", "grok", "grok", sha=head))
        self.assertEqual((code, judge.call_count, out.count("still counts")), (0, 1, 1), err)

    def test_after_a_new_commit_every_place_is_open(self):
        head = self.repo.commit("one more", other=["mine"])
        self.assertEqual(t.run(GitHub(self.repo, passes(self.repo.reviewed)), *t.L("critic", "dot", "gpt", sha=head))[0], 0)


def pr_read(repo, comments):
    with mock.patch.object(pr, "api", GitHub(repo, comments)), contextlib.redirect_stdout(io.StringIO()):
        return pr.read_comments(pr.DEFAULT_REPO, 24, repo.head(), "t")


class TheAsk(unittest.TestCase):
    """wake.py goes by the same answer. The history itself is tested above."""

    def ask(self, answer, action="send", risky=True):
        old = [dict(w.result("dot", role=r), body=w.result("dot", role=r)["body"].replace(w.HEAD, "b" * 40))
               for r in pr.GATE_ROLES]
        board = w.Board(comments=old, risky=risky)
        with mock.patch.object(w.wake.pr, "judge_older", lambda repo, head, older, token: {o: (answer, "why") for o in older}):
            code, out = w.send(board) if action == "send" else w.run(board, "status", "--pr", "28", "--to", "dot")
        return code, out, board.changes

    def test_a_seat_whose_passes_still_count_is_not_asked(self):
        code, out, changes = self.ask("all")
        self.assertEqual((code, changes), (1, []))
        self.assertIn("already has this head (critic result by dot", out)
        for answer in ("none", "fails", "unknown"):
            self.assertEqual(self.ask(answer)[0], 0, answer)

    def slow(self, change, at, *command, **board):
        """Two older reviews turn up one after the other, so there are two long looks. The change happens in number at."""
        def older(commit):
            old = w.result("grok", role="critic")
            return dict(old, body=old["body"].replace(w.HEAD, commit * 40))
        board, looks = w.Board(comments=[older("b")], **board), []

        def judge(repo, head, commits, token):
            looks.append(commits)
            if len(looks) == 1:  # a new list, as GitHub's next answer is, so the first read can't see what came later
                board.comments = board.comments + [older("d")]
            if len(looks) == at:
                board.comments = list(board.comments)
                change(board)
            return {o: ("none", "why") for o in commits}
        with mock.patch.object(w.wake.pr, "judge_older", judge):
            code, out = w.run(board, *command)
        self.assertGreaterEqual(len(looks), at, out)  # a refusal ends it, so there may be no second one
        return code, out, board.changes

    # Dot gets the label first and then the ask. Duet gets the ask first, and its old label comes off before that.
    ORDERS = {"dot": ("duet", {}), "duet": ("dot", dict(w.DOT_BUILT, labels=["wake:duet"]))}

    def slow_send(self, to, change, at, checks=w.GREEN):
        sender, board = self.ORDERS[to]
        return self.slow(change, at, "send", "--pr", "28", "--sha", w.HEAD, "--to", to, "--from", sender, "--round", "1",
                         checks=checks, **board)

    def test_what_changes_during_either_long_look_stops_the_ask(self):
        def check(name, status, conclusion):
            def change(board, to):
                board.checks = [dict(c, status=status, conclusion=conclusion) if c["name"] == name else c for c in board.checks]
            return "%s %s" % (name, conclusion or status), "Nothing was posted" if conclusion else "not finished", change
        both = [dict(c, status="completed", conclusion="success") for c in w.PHONES]
        changes = [
            ("new head", "", lambda board, to: board.pull["head"].update(sha="c" * 40)),
            ("draft", "is a draft", lambda board, to: board.pull.update(draft=True)),
            ("another base", "does not go into main", lambda board, to: board.pull["base"].update(ref="section/x")),
            ("paused", "", lambda board, to: setattr(board, "paused", [7])),
            ("leased", "already has this head", lambda board, to: board.comments.append(w.lease(to))),
            ("place taken", "every critic place", lambda board, to: board.comments.append(w.lease("grok"))),
            ("asked", "was already asked", lambda board, to: board.comments.append(w.ask(to=to)) or board.pull.update(
                labels=[{"name": "wake:" + to}])),
            ("built by the asked seat", "", lambda board, to: board.claims.append(w.comment(
                "[claim]\nBuilder seat: %s\nBuilder provider: %s\nBuilder model: %s" % (
                    to, w.company(to), w.MODELS[w.company(to)])))),
        ] + [check(c["name"], "completed", "failure") for c in w.GREEN + both] + [
            check(c["name"], "in_progress", None) for c in w.GREEN]
        for (name, says, change), to, at in itertools.product(changes, self.ORDERS, (1, 2)):
            with self.subTest(name, to=to, look=at):
                code, out, written = self.slow_send(to, lambda board: change(board, to), at, w.GREEN + both)
                self.assertEqual((code, written), (1, []), out)
                self.assertIn(says, out)

    def test_phones_that_start_during_a_long_look_do_not_stop_the_ask(self):
        for to, at in itertools.product(self.ORDERS, (1, 2)):
            with self.subTest(to=to, look=at):
                code, out, written = self.slow_send(to, lambda board: setattr(board, "checks", w.GREEN + w.PHONES), at)
                self.assertEqual(code, 0, out)
                asks = [body["body"] for _, path, body in written if path == "comments"]
                self.assertEqual(len(asks), 1)
                self.assertIn("Still running: phone-journeys-iphone and phone-journeys-android.", asks[0])

    def test_the_label_is_the_one_from_after_the_long_look(self):
        def label(names):
            return lambda board: board.pull.update(labels=[{"name": n} for n in names])
        for to, names, steps in (("dot", ["wake:dot"], ["comments"]), ("duet", [], ["comments", "labels"])):
            for at in (1, 2):
                code, out, written = self.slow_send(to, label(names), at)
                self.assertEqual((code, [path for _, path, _ in written]), (0, steps), out)

    def test_a_refusal_is_also_from_after_the_long_look(self):
        """Dot was free to take it at first, so the refusal named Dot as the next seat."""
        for more in (("--round", "7"), ("--round", "1", "--out", "grok")):
            for at in (1, 2):
                code, out, written = self.slow(
                    lambda board: board.comments.extend(w.lease(s) for s in ("dot", "openrouter-moonshotai")), at,
                    "send", "--pr", "28", "--sha", w.HEAD, "--to", "grok", "--from", "duet", "--roles", "critic", *more)
                self.assertEqual((code, written), (1, []))
                self.assertIn("every place is taken", out)

    def test_status_tells_what_is_true_after_the_long_look(self):
        def leased(board):
            board.comments.append(w.lease("dot"))

        def pushed(board):
            board.pull["head"]["sha"] = "c" * 40
        for at in (1, 2):
            code, out, _ = self.slow(leased, at, "status", "--pr", "28", "--to", "dot")
            self.assertEqual(code, 0, out)
            self.assertIn("Accepted: critic lease by dot", out)
        # The answers for the old head say nothing about the new one, so both reviews are looked up once more.
        board, heads = w.Board(comments=[dict(w.result("grok"), body=w.result("grok")["body"].replace(w.HEAD, "b" * 40))]), []

        def judge(repo, head, commits, token):
            heads.append(head)
            pushed(board)
            return {o: ("none", "why") for o in commits}
        with mock.patch.object(w.wake.pr, "judge_older", judge):
            out = w.run(board, "status", "--pr", "28", "--to", "dot")[1]
        self.assertEqual(heads, [w.HEAD, "c" * 40])
        self.assertIn("on cccccccc", out)
        self.assertNotIn("aaaaaaaa", out)

    def test_a_push_or_a_pause_right_before_the_ask_stops_it(self):
        real = w.wake.build_ask
        for name, change in (("push", lambda board: board.pull["head"].update(sha="c" * 40)),
                             ("pause", lambda board: setattr(board, "paused", [7]))):
            with self.subTest(name):
                board = w.Board()

                def late(*args, **more):
                    change(board)
                    return real(*args, **more)
                with mock.patch.object(w.wake, "build_ask", late):
                    self.assertEqual(w.send(board)[0], 1)
                self.assertEqual(board.changes, [])

    def test_status_shows_the_passes_that_still_count(self):
        code, out, _ = self.ask("all", "status")
        self.assertEqual(code, 0)
        self.assertIn("Accepted: critic result by dot", out)
        code, out, _ = self.ask("none", "status")
        self.assertEqual(code, 1)
        self.assertIn("Not asked", out)


if __name__ == "__main__":
    unittest.main(verbosity=1)
