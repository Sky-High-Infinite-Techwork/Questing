"""Exercise the offline fixture commands and the frozen set through their public formats."""

import hashlib
import json
from collections import Counter
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest


def cli(*args):
    return subprocess.run([sys.executable, Path(__file__).with_name("fixtures.py"), *args],
                          capture_output=True, text=True, timeout=120)


class Trial(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        scratch = tempfile.TemporaryDirectory()
        cls.addClassCleanup(scratch.cleanup)
        cls.root = Path(scratch.name) / "set"
        result = cli("freeze", cls.root)
        if result.returncode:
            raise RuntimeError(result.stderr)
        cls.pin = result.stdout.strip()
        cls.files = json.loads((cls.root / "labels.json").read_bytes())

    def test_matrix(self):
        counts = Counter((item["target"], Path(name).suffix) for name, item in self.files.items())
        self.assertEqual(len(self.files), 59)
        for target in ("face", "plate", "house"):
            self.assertEqual(counts[target, ".png"], 12)
            self.assertEqual(counts[target, ".mp4"], 4)
            stills = [item["condition"] for name, item in self.files.items()
                      if item["target"] == target and name.endswith(".png")]
            self.assertEqual(Counter(stills), dict(frontal=3, small=3, angled=3, dim=3))
            flash = self.files[f"{target}-flash.mp4"]
            self.assertEqual([i for i, box in enumerate(flash["boxes"]) if box], [17])
            edge = self.files[f"{target}-edge.mp4"]
            self.assertEqual(edge["boxes"][0][0], 0)
            self.assertEqual(edge["boxes"][-1][2], edge["width"])
        self.assertEqual(counts["clean", ".png"], 6)
        self.assertEqual(counts["clean", ".mp4"], 3)
        for name, item in self.files.items():
            video = name.endswith(".mp4")
            self.assertEqual(len(item["boxes"]), 60 if video else 1)
            self.assertEqual(item["fps"], 30 if video else None)
            width, height = item["width"], item["height"]
            self.assertEqual(item["orientation"], "portrait" if height > width else "landscape")
            for box in item["boxes"]:
                if box is not None:
                    left, top, right, bottom = box
                    self.assertTrue(0 <= left < right <= width and 0 <= top < bottom <= height)
            self.assertEqual(hashlib.sha256((self.root / name).read_bytes()).hexdigest(), item["sha256"])
            if item["target"] == "clean":
                self.assertFalse(any(item["boxes"]))
            elif item["target"] != "broken":
                self.assertTrue(any(item["boxes"]))
        self.assertEqual(self.files["broken.mp4"]["failed_frame"], 29)
        self.assertEqual(self.files["broken.png"]["failed_frame"], 0)

    def test_repeat_freeze_is_identical_and_never_overwrites(self):
        other = self.root.parent / "second"
        second = cli("freeze", other)
        self.assertEqual(second.returncode, 0, second.stderr)
        self.assertEqual(second.stdout.strip(), self.pin)
        self.assertNotEqual(cli("freeze", self.root).returncode, 0)
        self.assertEqual(cli("verify", self.root, self.pin).returncode, 0)

    def test_verify_rejects_drift(self):
        self.assertNotEqual(cli("verify", self.root, "0" * 64).returncode, 0)
        for name in ("labels.json", "clean-0.png", "broken.mp4"):
            with self.subTest(name=name):
                path = self.root / name
                original = path.read_bytes()
                try:
                    path.write_bytes(original + b"!")
                    self.assertNotEqual(cli("verify", self.root, self.pin).returncode, 0)
                    path.unlink()
                    self.assertNotEqual(cli("verify", self.root, self.pin).returncode, 0)
                finally:
                    path.write_bytes(original)

    def test_unexpected_files_and_symlinks_are_refused(self):
        extra = self.root / "unlisted"
        extra.touch()
        try:
            self.assertNotEqual(cli("verify", self.root, self.pin).returncode, 0)
        finally:
            extra.unlink()
        original = self.root / "clean-1.png"
        saved = original.rename(self.root.parent / original.name)
        try:
            original.symlink_to(saved)
            self.assertNotEqual(cli("verify", self.root, self.pin).returncode, 0)
        finally:
            saved.replace(original)


if __name__ == "__main__":
    unittest.main()
