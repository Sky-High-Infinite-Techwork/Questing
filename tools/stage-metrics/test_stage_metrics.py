"""Offline tests for stage_metrics.py. Run: python3 tools/stage-metrics/test_stage_metrics.py"""
import importlib.util
import os
import tempfile
import unittest

HERE = os.path.dirname(os.path.abspath(__file__))
spec = importlib.util.spec_from_file_location("stage_metrics", os.path.join(HERE, "stage_metrics.py"))
sm = importlib.util.module_from_spec(spec)
spec.loader.exec_module(sm)

BASELINE = {
    "budgets": {
        "claim_wait_min": 30,
        "build_min": 180,
        "review_wait_min": 30,
        "review_rounds": 2,
        "ci_min": 15,
        "queue_wait_min": 15,
    }
}


class Tests(unittest.TestCase):
    def test_analyze_identifies_slowest_and_over_budget(self):
        rows = [
            {"pr": 1, "claim_wait_min": 10, "build_min": 60, "review_wait_min": 12, "review_rounds": 1, "ci_min": 22, "queue_wait_min": 5},
            {"pr": 2, "claim_wait_min": 8, "build_min": 50, "review_wait_min": 15, "review_rounds": 2, "ci_min": 26, "queue_wait_min": 6},
        ]
        res = sm.analyze(rows, BASELINE)
        self.assertEqual(res["slowest"][1], "ci_min")
        self.assertEqual(len(res["over_budget"]), 1)
        self.assertEqual(res["over_budget"][0][1], "ci_min")

    def test_append_row_idempotent(self):
        with tempfile.TemporaryDirectory() as td:
            log = os.path.join(td, "stage-times.jsonl")
            sm.append_row_idempotent(log, {"pr": 10, "ci_min": 5})
            sm.append_row_idempotent(log, {"pr": 10, "ci_min": 99})
            rows = sm.load_rows(log)
            self.assertEqual(len(rows), 1)
            self.assertEqual(rows[0]["ci_min"], 5)

    def test_maybe_open_speed_issue_deduplicates(self):
        calls = []
        def fake_api(method, path, token, body=None):
            calls.append((method, path, body))
            if method == "GET":
                return [{"number": 77, "title": "Speed fix: ci_min is over budget"}]
            return {"number": 78, "html_url": "https://example/78"}
        sm.api = fake_api
        analysis = sm.analyze([{"pr": 1, "ci_min": 30}], BASELINE)
        res = sm.maybe_open_speed_issue("org/repo", "tok", analysis)
        self.assertEqual(res, {"skipped": "already open #77"})
        self.assertEqual(len(calls), 1)

    def test_maybe_open_speed_issue_opens_when_none_open(self):
        calls = []
        def fake_api(method, path, token, body=None):
            calls.append((method, path, body))
            if method == "GET":
                return []
            return {"number": 78, "html_url": "https://example/78"}
        sm.api = fake_api
        analysis = sm.analyze([{"pr": 1, "queue_wait_min": 40}], BASELINE)
        res = sm.maybe_open_speed_issue("org/repo", "tok", analysis)
        self.assertEqual(res["opened"], 78)
        self.assertEqual(calls[1][0], "POST")
        self.assertIn("speed-fix", calls[1][2]["labels"])


    def test_checklist_ranks_ci_jobs_steps_and_tests(self):
        rows = [{"pr": 1, "ci_min": 30, "build_min": 20,
                 "ci_jobs": [{"name": "slow-job", "seconds": 200}, {"name": "fast-job", "seconds": 10}],
                 "ci_steps": [{"name": "slow-job / npm ci", "seconds": 150}],
                 "test_steps": [{"name": "slow-job / test", "seconds": 40}],
                 "resources": {"checkout_mb": 3.0, "actions_cache_mb": 12.0, "actions_caches": 2}}]
        an = sm.analyze(rows, BASELINE)
        text = sm.bottleneck_checklist(rows, an)
        self.assertLess(text.index("slow-job: 200"), text.index("fast-job: 10"))
        self.assertIn("npm ci", text)
        self.assertIn("Actions cache 12.0 MB", text)

    def test_speed_issue_uses_10x_framing_and_requires_proof(self):
        calls = []
        def fake_api(method, path, token, body=None):
            calls.append((method, path, body))
            return [] if method == "GET" else {"number": 78, "html_url": "u"}
        sm.api = fake_api
        rows = [{"pr": 1, "ci_min": 30}]
        an = sm.analyze(rows, BASELINE)
        an["checklist"] = sm.bottleneck_checklist(rows, an)
        sm.maybe_open_speed_issue("org/repo", "tok", an)
        body = calls[1][2]["body"]
        self.assertIn("There's a 10x speedup in here, find it, prove it with the benchmark.", body)
        self.assertIn("bench.py", body)
        self.assertIn("Ranked bottleneck checklist", body)


    def test_consecutive_breach_threshold_delays_issue(self):
        base = dict(BASELINE, open_issue_after_consecutive_breaches=2)
        one = sm.analyze([{"pr": 1, "ci_min": 5}, {"pr": 2, "ci_min": 30}], base)
        self.assertEqual(one["over_budget"], [])
        two = sm.analyze([{"pr": 1, "ci_min": 5}, {"pr": 2, "ci_min": 30}, {"pr": 3, "ci_min": 31}], base)
        self.assertEqual([s[1] for s in two["over_budget"]], ["ci_min"])

    def test_trusted_only_drops_outside_comments(self):
        cs = [{"author_association": "OWNER"}, {"author_association": "NONE"}, {"author_association": "COLLABORATOR"}]
        self.assertEqual(len(sm.trusted_only(cs)), 2)

if __name__ == "__main__":
    unittest.main()
