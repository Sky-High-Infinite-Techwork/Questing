"""Runs the setup block of "A quick look at a screen change" in the builder skill, exactly as written.

It uses a small stand-in repo and a stand-in npm, so nothing is downloaded and no app starts.
"""

import os
import re
import shutil
import subprocess
import tempfile
import unittest
from pathlib import Path

SKILL = Path(__file__).resolve().parents[2] / ".agents/skills/builder/SKILL.md"
GIT = shutil.which("git")
# Real tools under npm break when TMPDIR isn't a full path, so the stand-in does too.
NPM = 'case "$TMPDIR" in /*) exit 0 ;; *) echo "TMPDIR is not a full path"; exit 1 ;; esac'
FAIL = "exit 1"


def setup_block():
    found = re.findall(r"^```bash\n(LOOK=.*?)^```$", SKILL.read_text(), re.S | re.M)
    if len(found) != 1:
        raise AssertionError(f"expected one setup block in {SKILL}, found {len(found)}")
    return found[0]


class QuickLookSetup(unittest.TestCase):
    def setUp(self):
        holder = tempfile.TemporaryDirectory()
        self.addCleanup(holder.cleanup)
        self.top = Path(holder.name).resolve()
        # GIT_* settings, such as those of a Git hook, would point these commands at the real repo.
        self.env = {k: v for k, v in os.environ.items() if not k.startswith("GIT_")}
        self.repo = self.top / "repo"
        self.scratch = self.top / "scratch"
        self.scratch.mkdir()
        (self.repo / "app").mkdir(parents=True)
        (self.repo / "app/app.config.ts").write_text('platforms: ["ios", "android"]\n')
        (self.repo / "app/a file.txt").write_text("new\n")
        (self.repo / ".gitignore").write_text(".env\n")
        (self.repo / ".env").write_text("PRIVATE=1\n")
        subprocess.run([GIT, "init", "-q", str(self.repo)], check=True, env=self.env)
        nested = self.repo / "nested"
        subprocess.run([GIT, "init", "-q", str(nested)], check=True, env=self.env)
        (nested / "other.txt").write_text("another project\n")
        user = ["-c", "user.name=t", "-c", "user.email=t@example.invalid", "-c", "commit.gpgsign=false"]
        subprocess.run([GIT, "-C", str(nested), "add", "."], check=True, env=self.env)
        subprocess.run([GIT, "-C", str(nested), *user, "commit", "-qm", "x"], check=True, env=self.env)
        self.block = self.top / "block.sh"
        self.block.write_text(setup_block())

    def run_setup(self, tmpdir, folder=".", **stand_ins):
        """Runs the block. It must leave the repo's own files alone, however it ends."""
        tools = Path(tempfile.mkdtemp(dir=self.top))
        for name, body in {"npm": NPM, **stand_ins}.items():
            (tools / name).write_text(f"#!/bin/sh\n{body}\n")
            (tools / name).chmod(0o755)
        env = {**self.env, "PATH": f"{tools}:{self.env['PATH']}", "TMPDIR": str(tmpdir)}
        before = self.files()
        done = subprocess.run(
            ["bash", str(self.block)], cwd=self.repo / folder, env=env, capture_output=True, text=True, timeout=60
        )
        self.assertEqual(self.files(), before, "the setup changed the repo")
        return done

    def files(self):
        return sorted(str(p) for p in self.repo.rglob("*") if ".git" not in p.relative_to(self.repo).parts)

    def assert_ready(self, done, scratch):
        """The printed line must find the copy from a new terminal in another folder."""
        self.assertEqual(done.returncode, 0, done.stdout + done.stderr)
        line = done.stdout.splitlines()[-1]
        self.assertTrue(line.startswith("LOOK="), line)
        later = subprocess.run(
            ["bash", "-c", line + '\ncd "${LOOK:?}/questing" && pwd -P'], cwd="/", capture_output=True, text=True
        )
        self.assertEqual(later.returncode, 0, later.stderr)
        copy = Path(later.stdout.rstrip("\n"))
        self.assertEqual(copy.parent.parent, scratch)
        self.assertTrue((copy / "look.ts").is_file())
        self.assertTrue((copy / "app/a file.txt").is_file())
        for private in (".env", ".git", "nested"):
            self.assertFalse((copy / private).exists(), private)

    def assert_cleaned(self, done, scratch):
        self.assertNotEqual(done.returncode, 0)
        self.assertIn("The unfinished copy is deleted.", done.stdout)
        self.assertEqual(list(scratch.iterdir()), [])

    def test_full_path(self):
        self.assert_ready(self.run_setup(self.scratch), self.scratch)

    def test_relative_path(self):
        self.assert_ready(self.run_setup("../scratch"), self.scratch)

    def test_relative_path_from_a_subfolder(self):
        self.assert_ready(self.run_setup("../../scratch", folder="app"), self.scratch)

    def test_path_with_a_space_a_quote_and_a_dollar(self):
        odd = self.top / "it's $HOME here"
        odd.mkdir()
        self.assert_ready(self.run_setup(odd), odd)

    def test_late_failure_deletes_the_copy(self):
        odd = self.top / "with space"
        odd.mkdir()
        for tmpdir, folder, scratch in (
            (self.scratch, ".", self.scratch),
            ("../scratch", ".", self.scratch),
            ("../../scratch", "app", self.scratch),
            (odd, ".", odd),
        ):
            with self.subTest(tmpdir=str(tmpdir), folder=folder):
                self.assert_cleaned(self.run_setup(tmpdir, folder, npm=FAIL), scratch)

    def test_early_failures_delete_the_copy(self):
        no_list = f'[ "$1" = ls-files ] && exit 1\nexec "{GIT}" "$@"'
        for stand_in in ({"tar": FAIL}, {"mkdir": FAIL}, {"git": no_list}):
            with self.subTest(stand_in=stand_in):
                self.assert_cleaned(self.run_setup(self.scratch, **stand_in), self.scratch)

    def test_no_temp_folder(self):
        done = self.run_setup(self.scratch, mktemp=FAIL)
        self.assertNotEqual(done.returncode, 0)
        self.assertNotIn("LOOK=", done.stdout)

    def test_never_says_deleted_when_it_could_not_delete(self):
        done = self.run_setup(self.scratch, npm=FAIL, rm=FAIL)
        self.assertNotEqual(done.returncode, 0)
        self.assertNotIn("is deleted", done.stdout)
        self.assertIn(f"Delete what is left in {next(self.scratch.iterdir())}", done.stdout)

    def test_temp_folder_inside_the_repo(self):
        inside = self.repo / "inside"
        inside.mkdir()
        link = self.top / "link"
        link.symlink_to(inside)
        for tmpdir in (inside, "inside", link):
            with self.subTest(tmpdir=str(tmpdir)):
                done = self.run_setup(tmpdir)
                self.assertNotEqual(done.returncode, 0)
                self.assertIn("is inside a Git repo", done.stdout)
                self.assertEqual(list(inside.iterdir()), [])


if __name__ == "__main__":
    unittest.main()
