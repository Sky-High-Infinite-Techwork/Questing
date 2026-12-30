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

    @staticmethod
    def check(start, end):
        day = "2026-12-29T"
        return {"started_at": day + start + "Z", "completed_at": (day + end + "Z") if end else None}

    def test_ci_times_leaves_out_checks_started_after_the_merge(self):
        merged = sm.parse_iso("2026-12-29T18:00:00Z")
        runs = [self.check("03:00:00", "03:06:00"), self.check("18:00:10", "18:20:00")]
        self.assertEqual(sm.ci_times(runs, merged), (6.0, 0.0))

    def test_ci_times_keeps_the_wait_between_checks_apart(self):
        merged = sm.parse_iso("2026-12-29T18:00:00Z")
        runs = [self.check("15:00:00", "15:01:00"), self.check("03:00:00", "03:06:00")]
        self.assertEqual(sm.ci_times(runs, merged), (7.0, 714.0))

    def test_ci_times_side_by_side_counts_once_and_in_a_row_adds_up(self):
        runs = [self.check("10:00:00", "11:00:00"), self.check("10:05:00", "10:30:00"),
                self.check("11:00:00", "11:05:00")]
        self.assertEqual(sm.ci_times(runs), (65.0, 0.0))

    def test_ci_times_stops_the_clock_at_the_merge_and_skips_unfinished_checks(self):
        merged = sm.parse_iso("2026-12-29T10:10:00Z")
        runs = [self.check("10:00:00", "10:30:00"), self.check("10:01:00", None)]
        self.assertEqual(sm.ci_times(runs, merged), (10.0, 0.0))
        self.assertEqual(sm.ci_times([self.check("10:01:00", None)], merged), (None, None))

    def test_measure_pr_records_a_slow_phone_run_as_over_budget_without_the_later_jobs(self):
        runs = [dict(self.check("10:00:00", "11:02:00"), name="phone-journeys-iphone"),
                dict(self.check("14:00:05", "14:20:00"), name="measure")]
        def fake_api(method, path, token, body=None):
            if path.endswith("/pulls/9"):
                return {"number": 9, "merged_at": "2026-12-29T14:00:00Z", "created_at": "2026-12-29T09:59:00Z",
                        "head": {"sha": "a" * 40}, "base": {"ref": "main"}, "body": ""}
            if "/check-runs" in path:
                return {"check_runs": runs}
            return []
        saved = sm.collect_ci_detail, sm.collect_resources, sm.api
        sm.collect_ci_detail, sm.collect_resources, sm.api = (lambda *a: {}), (lambda *a: {}), fake_api
        try:
            row = sm.measure_pr("org/repo", 9, "tok")
        finally:
            sm.collect_ci_detail, sm.collect_resources, sm.api = saved
        self.assertEqual((row["ci_min"], row["ci_idle_min"]), (62.0, 0.0))
        self.assertEqual([s[1] for s in sm.analyze([row], BASELINE)["over_budget"]], ["ci_min"])

    def test_report_names_slow_prs_that_the_median_hides(self):
        an = sm.analyze([{"pr": n, "ci_min": m} for n, m in ((1, 6), (2, 62), (3, 7))], BASELINE)
        want = "(0.47x, n=3) [1 of 3 PRs over budget]"
        self.assertIn(want, sm.format_report(an))
        self.assertIn("[1 of 3 PRs over budget]", sm.bottleneck_checklist([], an))
        self.assertNotIn("PRs over", sm.format_report(sm.analyze([{"pr": 1, "ci_min": 6}], BASELINE)))


if __name__ == "__main__":
    unittest.main()
