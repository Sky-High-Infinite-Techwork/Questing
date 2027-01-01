"""Offline tests for lessons.py. Run: python3 tools/stage-metrics/test_lessons.py"""
import contextlib
import importlib.util
import io
import os
import subprocess
import tempfile
import unittest

HERE = os.path.dirname(os.path.abspath(__file__))
spec = importlib.util.spec_from_file_location("lessons", os.path.join(HERE, "lessons.py"))
lessons = importlib.util.module_from_spec(spec)
spec.loader.exec_module(lessons)

OLD = "- 2026-12-29 | what: a color was wrong | why: a guess | root cause: no test | role: builder | repeats: 1\n" \
      "- 2026-12-29 | what: a map was blank | why: a guess | root cause: no test | role: builder | repeats: 2 (2026-12-29)\n"


def line(what, end=""):
    return "- 2026-12-30 | what: %s | why: a guess | root cause: no test | role: builder%s\n" % (what, end)


class LessonTests(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.root = folder.name
        os.makedirs(os.path.join(self.root, "metrics", "lessons"))
        self.write("LESSONS.md", "# Lessons\n\n- YYYY-MM-DD | what: the format | repeats: 9\n\n" + OLD)

    def write(self, path, text):
        with open(os.path.join(self.root, path), "w", encoding="utf-8") as fh:
            fh.write(text)

    def add(self, name, what, end=""):
        self.write("metrics/lessons/%s.md" % name, line(what, end))

    def show(self):
        out, err = io.StringIO(), io.StringIO()
        with contextlib.redirect_stdout(out), contextlib.redirect_stderr(err):
            code = lessons.main(self.root)
        return code, out.getvalue().split("Due a guard")[1], out.getvalue(), err.getvalue()

    def git(self, *args):
        subprocess.run(["git", "-C", self.root, "-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false"]
                       + list(args), check=True, capture_output=True)

    def test_two_repeats_written_at_the_same_time_reach_three(self):
        first = "2026-12-30-10-tab-jumped"
        self.add(first, "a tab jumped")
        self.git("init", "-q", "-b", "main")
        self.git("add", ".")
        self.git("commit", "-qm", "first")
        for number in ("11", "12"):  # neither branch can see the other's file
            self.git("checkout", "-qb", "fix-" + number, "main")
            self.add("2026-12-30-%s-tab-jumped" % number, "a tab jumped again", " | again: " + first)
            self.assertIn("- none", self.show()[1])
            self.git("add", ".")
            self.git("commit", "-qm", number)
        self.git("checkout", "-q", "main")
        self.git("merge", "-q", "--no-ff", "--no-edit", "fix-11")
        self.git("merge", "-q", "--no-ff", "--no-edit", "fix-12")
        code, due, _, err = self.show()
        self.assertIn("- 3 times: 2026-12-30 a tab jumped\n", due)
        self.assertEqual((code, err), (0, ""))

    def test_an_older_lesson_keeps_its_count_and_is_named_by_its_date_and_first_words(self):
        self.add("2026-12-30-10-map", "a blank map again", " | again: 2026-12-29 a map was")
        self.assertIn("- 3 times: 2026-12-29 a map was blank", self.show()[1])
        self.add("2026-12-30-11-color", "a wrong color again", " | again: 2026-12-29 a color was wrong")
        self.assertNotIn("a color was wrong", self.show()[1])  # twice so far, and the same day as the map

    def test_a_repeat_may_name_another_repeat(self):
        self.add("2026-12-30-10-a", "a tab jumped")
        self.add("2026-12-30-11-a", "again", " | again: 2026-12-30-10-a.md")
        self.add("2026-12-30-12-a", "again", " | again: `metrics/lessons/2026-12-30-11-a.md`")
        self.assertIn("- 3 times: 2026-12-30 a tab jumped", self.show()[1])

    def test_a_guard_covers_what_it_marks_and_a_later_repeat_is_due_again(self):
        self.add("2026-12-30-10-a", "a tab jumped")
        for number in (11, 12):
            self.add("2026-12-30-%d-a" % number, "again", " | again: 2026-12-30-10-a | guarded: PR 13")
        self.assertIn("- none", self.show()[1])
        self.add("2026-12-30-14-a", "again", " | again: 2026-12-30-10-a")
        self.assertIn("- 4 times: 2026-12-30 a tab jumped", self.show()[1])

    def test_a_repeat_that_names_no_single_lesson_is_said_and_still_counted(self):
        for end, words in ((" | again: 2026-12-29", "fits no lesson"), (" | again: 2026-12-29 a", "fits 2 lessons"),
                           (" | again: 2026-12-30-9-gone", "fits no lesson")):
            for number in (10, 11, 12):
                self.add("2026-12-30-%d-a" % number, "a tab jumped", end)
            with self.subTest(end):
                code, due, _, err = self.show()
                self.assertEqual(code, 1)
                self.assertIn(words, err)
                self.assertIn("- 3 times: 2026-12-30 a tab jumped", due)

    def test_repeats_in_a_circle_end(self):
        for number, other in ((10, 11), (11, 12), (12, 10)):
            self.add("2026-12-30-%d-a" % number, "a tab jumped", " | again: 2026-12-30-%d-a" % other)
        code, due, _, err = self.show()
        self.assertEqual(code, 1)
        self.assertIn("leads back to itself", err)
        self.assertIn("- 3 times", due)

    def test_every_lesson_is_printed_and_the_format_example_is_not(self):
        self.add("2026-12-30-10-a", "a tab jumped", " | repeats: 7")  # a typed count is not used
        code, due, out, _ = self.show()
        self.assertEqual(code, 0)
        self.assertIn(OLD, out)
        self.assertIn("2026-12-30-10-a.md\n  " + line("a tab jumped", " | repeats: 7"), out)
        self.assertIn("\n3 lessons.\n", out)
        self.assertNotIn("the format", out)
        self.assertIn("- none", due)

    def test_a_link_is_never_opened_and_a_file_that_is_no_lesson_is_said(self):
        self.write("private.txt", line("private words"))
        os.symlink("../../private.txt", os.path.join(self.root, "metrics/lessons/2026-12-30-10-link.md"))
        self.write("metrics/lessons/2026-12-30-11-two.md", line("one") + line("two"))
        self.add("no-date", "a tab jumped")
        code, _, out, err = self.show()
        self.assertEqual(code, 1)
        self.assertNotIn("private words", out + err)
        for words in ("10-link.md is not a plain file", "11-two.md does not hold one lesson", "no-date.md is not named"):
            self.assertIn(words, err)

    def test_a_byte_that_is_not_text_or_a_missing_last_line_end_is_said_and_the_rest_is_still_shown(self):
        good = line("a tab jumped")
        for path, text in (("LESSONS.md", "# Lessons\n" + OLD), ("metrics/lessons/2026-12-30-10-a.md", good)):
            for raw, words in ((text.encode().replace(b"a guess", b"a \xff guess", 1), "holds a byte that is not text, on line %d" % (1 + text[:text.index("a guess")].count("\n"))),
                               (text.encode()[:-1], "has no new line at its end")):
                with self.subTest(path, words=words):
                    self.setUp()
                    self.add("2026-12-30-10-a", "a tab jumped")
                    self.add("2026-12-30-11-b", "a list was empty")
                    with open(os.path.join(self.root, path), "wb") as fh:
                        fh.write(raw)
                    code, _, out, err = self.show()
                    self.assertEqual((code, err), (1, "Fix this: %s %s\n" % (path, words)))
                    for shown in ("a color was wrong", "a map was blank", "a tab jumped", "a list was empty", "\n4 lessons.\n"):
                        self.assertIn(shown, out)

    def test_every_kind_of_line_end_is_read_and_only_the_plain_one_is_fine(self):
        path = "metrics/lessons/2026-12-30-10-a.md"
        said = "Fix this: %s holds a Windows line end, a curly quote or another character that is not plain, on line 1\n" % path
        for end, err in ((b"\n", ""), (b"\r\n", said), (b"\r", said + "Fix this: %s has no new line at its end\n" % path)):
            with self.subTest(end):
                with open(os.path.join(self.root, path), "wb") as fh:
                    fh.write(line("a tab jumped").encode().replace(b"\n", end) + end)
                code, _, out, found = self.show()
                self.assertEqual((code, found), (1 if err else 0, err))
                self.assertIn("  " + line("a tab jumped"), out)  # still read as one lesson, with no odd end left on it

    def test_an_odd_file_name_stays_on_one_line(self):
        self.add("2026-12-30-10-a", "a tab jumped")
        for name in ("odd\n::error::name.md", "odd\rname.md", "a \x1b[2Jname.md", b"odd \xff.md".decode("utf-8", "surrogateescape")):
            for text, words in ((line("a list was empty"), "is not named date, number, short name"), ("words\n", "does not hold one lesson in the format"),
                                (line("a list was empty", " | again: 2026-12-30-9-gone"), "fits no lesson")):
                with self.subTest(name, words=words):
                    self.write("metrics/lessons/" + name, text)
                    code, _, out, err = self.show()
                    os.remove(os.path.join(self.root, "metrics/lessons", name))
                    self.assertEqual(code, 1)
                    self.assertIn(words, err)
                    self.assertTrue(all(row.startswith("Fix this: ") for row in err.splitlines()), err)
                    self.assertTrue((out + err).replace("\n", "").isprintable())
                    self.assertFalse(any(row.startswith("::") for row in out.splitlines()))
        os.symlink("gone", os.path.join(self.root, "metrics/lessons/odd\n::error::link.md"))
        self.assertEqual(self.show()[3], 'Fix this: "metrics/lessons/odd\\n::error::link.md" is not a plain file, so it was not opened\n')

    def test_an_empty_lesson_file_is_said_once(self):
        self.write("metrics/lessons/2026-12-30-10-a.md", "")
        self.assertEqual(self.show()[3], "Fix this: 2026-12-30-10-a.md does not hold one lesson in the format\n")

    def test_a_link_in_place_of_the_older_lessons_or_a_folder_is_never_followed(self):
        for place in ("LESSONS.md", "metrics", "metrics/lessons"):
            for target in ("outside", "gone"):
                with self.subTest(place, target=target), tempfile.TemporaryDirectory() as outside:
                    self.setUp()
                    self.add("2026-12-30-10-a", "a tab jumped")
                    full, moved = os.path.join(self.root, place), os.path.join(outside, "real")
                    os.rename(full, moved)
                    os.symlink(moved if target == "outside" else moved + "-gone", full)
                    code, _, out, err = self.show()
                    self.assertEqual(code, 1)
                    self.assertIn("Fix this: %s is not a plain " % place, err)
                    self.assertNotIn("a color was wrong" if place == "LESSONS.md" else "a tab jumped", out)
                    self.assertIn("a tab jumped" if place == "LESSONS.md" else "a color was wrong", out)  # the rest is still shown


if __name__ == "__main__":
    unittest.main()
