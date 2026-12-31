"""Offline tests for how a changed lesson is screened. Run: python3 tools/openrouter-review/test_lesson_rules.py"""
import contextlib
import io
import os
import subprocess
import sys
import tempfile
import unittest

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path[:0] = [HERE, os.path.join(os.path.dirname(HERE), "stage-metrics")]
import lessons  # noqa: E402
import limits  # noqa: E402
import openrouter_review as review  # noqa: E402
import sandbox  # noqa: E402

PATH = "metrics/lessons/2026-12-30-605-edge.md"
FINE = "- 2026-12-30 | what: a tab jumped | why: a guess | root cause: no test | role: builder"


def refusal(*lines):
    return limits.lesson_refusal({PATH: "diff --git a/x b/x\nindex 1..2 100644\n--- a/x\n+++ b/x\n@@ -1 +1 @@\n%s\n" % "\n".join(lines)})


class LessonRuleTests(unittest.TestCase):
    def test_only_gits_own_line_about_the_last_line_end_is_skipped(self):
        mark = limits.NO_LAST_LINE_END
        self.assertIsNone(refusal("-" + FINE, mark, "+" + FINE))
        for line in ("+" + mark, " " + mark, "+- | what: a refund " + mark, mark + " a refund", mark + " ", mark + "\r", "+" + mark + " a refund"):
            with self.subTest(line):
                self.assertIsNotNone(refusal("+" + FINE, line))

    def test_a_date_does_not_split_a_long_number(self):
        for text in ("call 555 2026-12-30 0199", "call 555-2026-12-30-0199", "call 555 (2026-12-30) 0199", "call 55 2026-12-30 501 2026-12-29 99",
                     "call 555" + " 2026-12-30" * 9 + " 0199"):
            with self.subTest(text):
                self.assertIn("may hold something private", refusal("+- 2026-12-30 | what: " + text) or "")
        for text in ("PR 605 on 2026-12-30 at 16:41", "from 2026-12-29 to 2026-12-30", "605 2026-12-30 77", "2026-12-29 2026-12-30"):
            with self.subTest(text):
                self.assertIsNone(refusal("+- 2026-12-30 | what: " + text))

    def git(self, repo, *args):
        done = subprocess.run(["git", "-C", repo, "-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false",
                               "-c", "core.autocrlf=false"] + list(args), check=True, capture_output=True)
        return done.stdout.decode().strip()

    def three(self, before, after, path=PATH):
        """What the lessons command, the whole-file check and the screen say about one file, each with nothing when it is fine."""
        with tempfile.TemporaryDirectory() as folder:
            source = os.path.join(folder, "source")
            os.makedirs(os.path.join(source, "metrics", "lessons"))
            self.git(source, "init", "-q")
            versions = []
            for raw in (before, after):
                for name, text in {"LESSONS.md": b"# Lessons\n", path: raw}.items():
                    with open(os.path.join(source, name), "wb") as fh:
                        fh.write(text)
                self.git(source, "add", "-A")
                self.git(source, "commit", "-qm", "x")
                versions.append(self.git(source, "rev-parse", "HEAD"))
            command = io.StringIO()
            with contextlib.redirect_stdout(io.StringIO()), contextlib.redirect_stderr(command):
                lessons.main(source)
            box = sandbox.Sandbox.__new__(sandbox.Sandbox)
            box.dir, box.repo = folder, os.path.join(folder, "repo")
            whole = shown = ""
            try:
                box._checkout(source, versions[1], versions[0])
            except sandbox.SandboxError as stopped:
                whole = str(stopped)
            try:  # the second decision reads the same diffs, whatever the first one said
                review.check_allowed(box.diffs, ["Change"], {}, box.diffs)
            except review.Stopped as stopped:
                shown = str(stopped)
            return command.getvalue(), whole, shown

    def test_the_command_and_the_reviewer_have_one_rule_for_what_is_plain(self):
        self.assertEqual(lessons.NOT_PLAIN.pattern, limits.NOT_PLAIN)
        allowed = [chr(n) for n in range(sys.maxunicode + 1) if not lessons.NOT_PLAIN.search(chr(n))]
        self.assertEqual(allowed, ["\t", "\n"] + [chr(n) for n in range(0x20, 0x7F)])
        self.assertIn("|%s|" % limits.NOT_PLAIN, limits.PRIVATE.pattern)  # one of the things that the screen refuses

    def test_all_three_readers_agree_about_a_fault_near_the_change_and_far_from_it(self):
        """The command and the whole-file check see a fault anywhere. The screen gets the diff, so it sees only a near one."""
        fine = FINE.encode() + b"\n"
        edited = fine.replace(b"a guess", b"no guess")
        for path in (PATH, "LESSONS.md"):
            for raw in (fine, fine.replace(b"a guess", b"a\tguess")):
                with self.subTest(path, raw=raw):
                    self.assertEqual(self.three(edited, raw, path), ("", "", ""))
            not_plain = "a Windows line end, a curly quote or another character that is not plain"
            faults = [(fine.replace(b"\n", end), not_plain) for end in (b"\r\n", b"\r", b"\0\n", b"\x0b\n", b"\x7f\n")] + \
                [(fine.replace(b"a tab", ("a%stab" % odd).encode()), not_plain) for odd in "\r\x1b\x85\x9f\xa0\u200b\u2028\u2029\u2019\ufeff"] + \
                [(fine.replace(b"a tab", b"a \xff tab"), "a byte that is not text")]
            for bad, what in faults if path == PATH else faults[::5]:  # each case makes a repo, so the second place gets fewer
                with self.subTest(path, near=bad):
                    command, whole, shown = self.three(edited, bad, path)
                    self.assertIn("%s holds %s, on line 1\n" % (path, what), command)
                    self.assertIn("%s holds %s, on line 1, so take it out. Nothing was sent" % (sandbox.quoted(path), what), whole)
                    self.assertIn("may hold something private", shown)
                with self.subTest(path, far=bad):  # git shows three lines around a change
                    command, whole, shown = self.three(fine * 8 + bad, edited + fine * 7 + bad, path)
                    self.assertIn("%s holds %s, on line 9\n" % (path, what), command)
                    self.assertIn("%s holds %s, on line 9, so take it out. Nothing was sent" % (sandbox.quoted(path), what), whole)
                    self.assertEqual(shown, "")


if __name__ == "__main__":
    unittest.main()
