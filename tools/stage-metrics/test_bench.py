"""Offline tests for bench.py. Run: python3 tools/stage-metrics/test_bench.py"""
import contextlib
import importlib.util
import io
import json
import os
import tempfile
import unittest

HERE = os.path.dirname(os.path.abspath(__file__))
spec = importlib.util.spec_from_file_location("bench", os.path.join(HERE, "bench.py"))
bench = importlib.util.module_from_spec(spec)
spec.loader.exec_module(bench)

SHA = "c" * 40


BASE_SHA = "d" * 40


def result(label, cmd, times, codes=None):
    import statistics
    return {"label": label, "cmd": cmd, "sha": BASE_SHA if label == "before" else SHA, "runs": len(times),
            "times_s": times, "machine": "m", "cpus": 2, "warmup": True,
            "exit_codes": codes or [0] * len(times), "median_s": round(statistics.median(times), 4)}


def compare(before, after):
    with tempfile.TemporaryDirectory() as td:
        bp, ap = os.path.join(td, "b.json"), os.path.join(td, "a.json")
        with open(bp, "w") as fh:
            json.dump(before, fh)
        with open(ap, "w") as fh:
            json.dump(after, fh)
        out = io.StringIO()
        with contextlib.redirect_stdout(out), contextlib.redirect_stderr(io.StringIO()):
            code = bench.main(["compare", "--before", bp, "--after", ap, "--sha", SHA])
        return code, out.getvalue()


class Tests(unittest.TestCase):
    def test_run_records_median(self):
        import subprocess
        with tempfile.TemporaryDirectory() as td:
            env = {"GIT_AUTHOR_NAME": "t", "GIT_AUTHOR_EMAIL": "t@t", "GIT_COMMITTER_NAME": "t", "GIT_COMMITTER_EMAIL": "t@t", "PATH": os.environ.get("PATH", "")}
            subprocess.run(["git", "init", "-q", td], check=True)
            with open(os.path.join(td, "f.txt"), "w") as fh:
                fh.write("x")
            subprocess.run(["git", "-C", td, "add", "f.txt"], check=True)
            subprocess.run(["git", "-C", td, "commit", "-q", "-m", "init"], check=True, env=env)
            out = os.path.join(td, "r.json")
            with contextlib.redirect_stdout(io.StringIO()):
                code = bench.main(["run", "--label", "before", "--cmd", "true", "--runs", "3", "--out", out, "--cwd", td])
            self.assertEqual(code, 0)
            with contextlib.redirect_stdout(io.StringIO()), contextlib.redirect_stderr(io.StringIO()):
                self.assertEqual(bench.main(["run", "--label", "after", "--cmd", "true", "--runs", "3", "--cwd", td, "--sha", "e" * 40]), 2)
            with open(out) as fh:
                d = json.load(fh)
            self.assertEqual(d["runs"], 3)
            self.assertEqual(len(d["times_s"]), 3)
            self.assertGreaterEqual(d["median_s"], 0)

    def test_run_refuses_fewer_than_three_runs(self):
        with contextlib.redirect_stdout(io.StringIO()), contextlib.redirect_stderr(io.StringIO()):
            self.assertEqual(bench.main(["run", "--label", "before", "--cmd", "true", "--runs", "2"]), 2)

    def test_compare_proven_faster(self):
        code, out = compare(result("before", "x", [1.0, 1.1, 1.2]), result("after", "x", [0.5, 0.5, 0.6]))
        self.assertEqual(code, 0, out)
        self.assertIn("<!-- questing-speed-proof sha=%s -->" % SHA, out)
        self.assertIn("Proven faster: yes", out)
        self.assertIn("Before: median 1.1 s over 3 runs", out)
        self.assertIn("After: median 0.5 s over 3 runs", out)

    def test_compare_not_faster(self):
        code, out = compare(result("before", "x", [1.0, 1.0, 1.0]), result("after", "x", [1.0, 1.2, 1.3]))
        self.assertEqual(code, 1)
        self.assertIn("Proven faster: no", out)

    def test_compare_rejects_same_commit_or_different_machine(self):
        b = result("before", "x", [1.0, 1.0, 1.0])
        a = result("after", "x", [0.5, 0.5, 0.5])
        code, out = compare(dict(b, sha=SHA), a)
        self.assertEqual(code, 1)
        self.assertIn("same commit", out)
        code, out = compare(dict(b, machine="slower"), a)
        self.assertEqual(code, 1)
        self.assertIn("different machine", out)

    def test_compare_rejects_different_command_or_failed_run(self):
        code, out = compare(result("before", "x", [1.0, 1.0, 1.0]), result("after", "y", [0.1, 0.1, 0.1]))
        self.assertEqual(code, 1)
        self.assertIn("different commands", out)
        code, out = compare(result("before", "x", [1.0, 1.0, 1.0]), result("after", "x", [0.1, 0.1, 0.1], [0, 1, 0]))
        self.assertEqual(code, 1)
        self.assertIn("failed run", out)


if __name__ == "__main__":
    unittest.main()
