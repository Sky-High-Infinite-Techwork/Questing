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

    def both(self, before, after):
        """What the lessons command and the reviewer say about one lesson file, each with nothing when it is fine."""
        with tempfile.TemporaryDirectory() as folder:
            source = os.path.join(folder, "source")
            os.makedirs(os.path.join(source, "metrics", "lessons"))
            self.git(source, "init", "-q")
            versions = []
            for raw in (before, after):
                for path, text in ((PATH, raw), ("LESSONS.md", b"# Lessons\n")):
                    with open(os.path.join(source, path), "wb") as fh:
                        fh.write(text)
                self.git(source, "add", "-A")
                self.git(source, "commit", "-qm", "x")
                versions.append(self.git(source, "rev-parse", "HEAD"))
            command = io.StringIO()
            with contextlib.redirect_stdout(io.StringIO()), contextlib.redirect_stderr(command):
                lessons.main(source)
            box = sandbox.Sandbox.__new__(sandbox.Sandbox)
            box.dir, box.repo = folder, os.path.join(folder, "repo")
            try:
                box._checkout(source, versions[1], versions[0])
            except sandbox.SandboxError as stopped:
                return command.getvalue(), str(stopped)
            return command.getvalue(), ""

    def test_both_readers_say_the_same_about_every_kind_of_line_end_and_hidden_character(self):
        fine, old = FINE.encode() + b"\n", FINE.encode().replace(b"a guess", b"no guess") + b"\n"
        for raw in (fine, fine.replace(b"a guess", b"a\tguess")):
            with self.subTest(raw):
                self.assertEqual(self.both(old, raw), ("", ""))
        for end in (b"\r\n", b"\r", b"\x00\n", b"\x0b\n", b"\x0c\n", b"\x1b\n", b"\x7f\n"):
            with self.subTest(end):
                words = "holds a Windows line end or another hidden character, on line 1"
                command, reviewer = self.both(old, fine.replace(b"\n", end))
                self.assertIn(words, command)
                self.assertIn(words, reviewer)

    def test_a_hidden_character_far_from_the_change_stops_the_review(self):
        fine = FINE.encode() + b"\n"
        for odd in (fine.replace(b"\n", b"\r\n"), fine.replace(b"a guess", b"a\x00guess")):
            after = fine.replace(b"a guess", b"no guess") + fine * 7 + odd  # git shows three lines around a change
            with self.subTest(odd):
                self.assertIn("hidden character, on line 9, so take it out. Nothing was sent", self.both(fine * 8 + odd, after)[1])


if __name__ == "__main__":
    unittest.main()
