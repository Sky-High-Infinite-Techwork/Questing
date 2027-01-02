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
        self.track("app", ".gitignore")
        (self.repo / "app/a file.txt").write_text("edited after staging\n")
        (self.repo / "local.txt").write_text("untracked\n")
        self.targets = self.top / "targets"
        self.targets.mkdir()
        nested = self.repo / "nested"
        subprocess.run([GIT, "init", "-q", str(nested)], check=True, env=self.env)
        (nested / "other.txt").write_text("another project\n")
        user = ["-c", "user.name=t", "-c", "user.email=t@example.invalid", "-c", "commit.gpgsign=false"]
        subprocess.run([GIT, "-C", str(nested), "add", "."], check=True, env=self.env)
        subprocess.run([GIT, "-C", str(nested), *user, "commit", "-qm", "x"], check=True, env=self.env)
        self.block = self.top / "block.sh"
        self.block.write_text(setup_block())

    def track(self, *paths):
        subprocess.run([GIT, "-C", str(self.repo), "add", "--", *paths], check=True, env=self.env)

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
        self.assertEqual(self.files(), before, "the setup changed the repo or a link target")
        return done

    def files(self):
        snapshot = {}
        for root in (self.repo, self.targets):
            for path in root.rglob("*"):
                if ".git" in path.relative_to(root).parts:
                    continue
                if path.is_symlink():
                    snapshot[path] = ("link", os.readlink(path))
                else:
                    snapshot[path] = path.read_bytes() if path.is_file() else None
        return snapshot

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
        self.assertEqual((copy / "app/a file.txt").read_bytes(), b"edited after staging\n")
        for private in (".env", ".git", "nested", "local.txt"):
            self.assertFalse(os.path.lexists(copy / private), private)
        return copy

    def assert_cleaned(self, done, scratch):
        self.assertNotEqual(done.returncode, 0)
        self.assertIn("The unfinished copy is deleted.", done.stdout)
        self.assertEqual(list(scratch.iterdir()), [])

    def test_full_path(self):
        self.assert_ready(self.run_setup(self.scratch), self.scratch)

    def test_links_do_not_connect_the_copy_to_existing_files(self):
        outputs = ("look.ts", "app/web-store.js", "app/metro.config.js", "texts.txt")
        for name in (*outputs, "other"):
            target = self.targets / Path(name).name
            target.write_text("original\n")
            (self.repo / name).symlink_to(target)
        (self.targets / "installed").write_text("before install\n")
        (self.repo / "node_modules").symlink_to(self.targets)
        self.track(*outputs, "other", "node_modules")
        npm = 'set -e\nmkdir -p node_modules\necho installed > node_modules/installed\n' + NPM
        copy = self.assert_ready(self.run_setup(self.scratch, npm=npm), self.scratch)
        self.assertFalse(any(p.is_symlink() for p in copy.rglob("*")))
        self.assertFalse((copy / "other").exists())
        self.assertEqual((copy / "node_modules/installed").read_text(), "installed\n")
        for name in outputs:
            self.assertTrue((copy / name).is_file(), name)

    def test_linked_parent_and_replaced_file(self):
        folder = self.repo / "folder"
        folder.mkdir()
        (folder / "file").write_text("tracked")
        leaf = self.repo / "leaf"
        leaf.write_text("tracked")
        self.track("folder/file", "leaf")
        folder.rename(self.targets / "folder")
        folder.symlink_to(self.targets / "folder")
        leaf.unlink()
        leaf.symlink_to(self.targets / "folder/file")
        copy = self.assert_ready(self.run_setup(self.scratch), self.scratch)
        for path in ("folder", "leaf"):
            self.assertFalse(os.path.lexists(copy / path))

    def test_only_regular_files_in_both_index_and_worktree(self):
        deleted = self.repo / "deleted"
        deleted.touch()
        pipe = self.repo / "pipe"
        pipe.touch()
        link = self.repo / "link"
        link.symlink_to(deleted)
        self.track("deleted", "pipe", "link")
        deleted.unlink()
        pipe.unlink()
        os.mkfifo(pipe)
        link.unlink()
        link.write_text("still a link in the index")
        copy = self.assert_ready(self.run_setup(self.scratch), self.scratch)
        for name in ("deleted", "pipe", "link"):
            self.assertFalse(os.path.lexists(copy / name))

    def test_linked_app_config_stops_before_install(self):
        config = self.repo / "app/app.config.ts"
        target = self.targets / "config"
        config.rename(target)
        config.symlink_to(target)
        done = self.run_setup(self.scratch, npm="echo unexpected-install; exit 1")
        self.assert_cleaned(done, self.scratch)
        self.assertNotIn("unexpected-install", done.stdout)

    def test_install_must_leave_ordinary_output_paths(self):
        target = self.targets / "marker"
        target.write_text("unchanged")
        for path in ("app/web-store.js", "app/metro.config.js", "look.ts", "texts.txt", "app/app.config.ts"):
            with self.subTest(path=path):
                npm = f'ln -sf "{target}" "{path}"'
                self.assert_cleaned(self.run_setup(self.scratch, npm=npm), self.scratch)

    def test_install_must_leave_app_in_the_copy(self):
        (self.targets / "app.config.ts").write_bytes((self.repo / "app/app.config.ts").read_bytes())
        npm = f'if [ "$1" = install ]; then mv app original && ln -s "{self.targets}" app; fi'
        self.assert_cleaned(self.run_setup(self.scratch, npm=npm), self.scratch)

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
        for stand_in in ({"python3": FAIL}, {"mkdir": FAIL}, {"git": no_list}):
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
