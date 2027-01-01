"""Offline tests for stage_metrics.py. Run: python3 tools/stage-metrics/test_stage_metrics.py"""
import argparse
import builtins
import contextlib
import importlib.util
import io
import json
import os
import sys
import tempfile
import unittest
from datetime import datetime, timezone
from unittest import mock

HERE = os.path.dirname(os.path.abspath(__file__))
spec = importlib.util.spec_from_file_location("stage_metrics", os.path.join(HERE, "stage_metrics.py"))
sm = importlib.util.module_from_spec(spec)
spec.loader.exec_module(sm)
sys.path.insert(0, os.path.join(HERE, "..", "post-result"))
import wake  # noqa: E402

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

    def test_a_question_or_its_answer_is_never_a_claim_or_a_check(self):
        """Always true: with them or without them, the same comments are left to measure, in the same order."""
        sha = "a" * 40
        team = lambda body: {"body": body, "author_association": "MEMBER"}
        work = [team("Claim 2026-12-26 by duet"), team("Claimed by me. I'll update when I can."),
                team("<!-- questing-lease role=critic sha=%s -->" % sha), team("[dot] Still on it."),
                team("[wake dot] Please review PR #7 as seat dot"), team("Answer: see above. Claimed by me.")]
        starts = []
        for seat in ("dot", "grok", "duet"):  # as wake.py writes them, so a change there fails here
            a = argparse.Namespace(to=seat, sender="duet", pr=7, repo="o/r", about="a", facts="f", tried="t", ask="a")
            answer = wake.answer_start(a)
            starts += [wake.build_question(a), answer + " ", answer[:-1] + "-76: ", answer.lower() + "\n"]
        for text in ("Claimed by me?", "Who has Claim 2026-12-26?", "<!-- questing-lease role=critic sha=%s -->" % sha,
                     "<!-- questing-result role=critic sha=%s seat=dot -->\nVerdict: pass" % sha):
            for start in starts:
                for at in range(len(work) + 1):
                    with self.subTest(text=text, start=start, at=at):
                        mixed = work[:at] + [team(start + text)] + work[at:]
                        self.assertEqual(sm.trusted_only(mixed), work)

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

    # "Try them all" from QUALITY.md. The line that must always hold for parse_iso:
    # a value is either the exact time it says, or None, and it never raises.
    WRONG_TYPES = (None, "", 0, 1, -1, 1.5, True, False, [], [1], {}, {"a": 1}, b"2026-12-29T10:00:00Z", object())

    def test_parse_iso_gives_the_time_or_none_for_every_kind_of_value(self):
        good = "2026-12-29T10:00:00Z"
        self.assertEqual(sm.parse_iso(good), datetime(2026, 12, 29, 10, tzinfo=timezone.utc))
        cut = [good[:n] for n in range(len(good))]
        for value in list(self.WRONG_TYPES) + cut + [good + "Z", "2026-02-30T10:00:00Z", "not a time"]:
            with self.subTest(value=value):
                self.assertIsNone(sm.parse_iso(value))

    def test_measure_pr_never_records_a_merge_time_it_cannot_read(self):
        for value in self.WRONG_TYPES + ("2026-12-29",):
            pr = {"number": 9, "merged_at": value, "created_at": "2026-12-29T09:59:00Z",
                  "head": {"sha": "a" * 40}, "base": {"ref": "main"}, "body": ""}
            fake = lambda method, path, token, body=None: pr if path.endswith("/pulls/9") else []
            with self.subTest(value=value), mock.patch.object(sm, "api", fake), \
                    mock.patch.object(sm, "collect_ci_detail", lambda *a: {}), \
                    mock.patch.object(sm, "collect_resources", lambda *a: {}):
                with self.assertRaises(ValueError):
                    sm.measure_pr("org/repo", 9, "tok")

    # The line that must always hold for the log: whatever happens to one write or one row, every other
    # finished row is still read, and measuring the same PR again leaves it in the log exactly once.
    @staticmethod
    def rows(count):
        return [{"pr": n, "merged_at": "2026-12-29T10:0%d:00Z" % n, "ci_min": n, "ci_jobs": [{"name": "caf\u00e9"}]}
                for n in range(1, count + 1)]

    @staticmethod
    def quietly(call, *args):
        with contextlib.redirect_stderr(io.StringIO()) as err:
            return call(*args), err.getvalue()

    def check_log_after(self, log, kept, new):
        """The log reads, loses nothing finished, and takes the new row once. Nothing unreadable stays in the file."""
        rows, _ = self.quietly(sm.load_rows, log)
        self.assertEqual([r for r in rows if r["pr"] != new["pr"]], kept)
        for _ in range(2):
            self.quietly(sm.append_row_idempotent, log, new)
            self.assertEqual(self.quietly(sm.load_rows, log), (kept + [new], ""))
        with open(log, encoding="utf-8") as fh:
            self.assertEqual([json.loads(line) for line in fh], kept + [new])

    def test_a_last_row_cut_at_any_byte_costs_only_that_row(self):
        cases = 0
        for count in (1, 2, 3):
            rows = self.rows(count)
            lines = [(json.dumps(r, sort_keys=True) + "\n").encode() for r in rows]
            for cut in range(len(lines[-1]) + 1):
                # Only the newline missing still leaves the whole row.
                kept = rows if cut >= len(lines[-1]) - 1 else rows[:-1]
                with self.subTest(count=count, cut=cut), tempfile.TemporaryDirectory() as td:
                    log = os.path.join(td, "log.jsonl")
                    with open(log, "wb") as fh:
                        fh.write(b"".join(lines[:-1]) + lines[-1][:cut])
                    self.check_log_after(log, kept, dict(self.rows(9)[-1]))
                cases += 1
        self.assertEqual(cases, 291)

    def test_an_unreadable_line_anywhere_costs_only_that_line_and_is_reported(self):
        rows = self.rows(3)
        bad = [b"{", b"null", b"7", b"-1.5", b'"text"', b"[]", b"true", b"\x00\x00", b"\xff\xfe", b'{"pr": 5, "ci'
               + json.dumps(rows[0]).encode()]
        for line in bad:
            for at in range(4):
                for copies in (1, 2, 3):
                    with self.subTest(line=line, at=at, copies=copies), tempfile.TemporaryDirectory() as td:
                        log = os.path.join(td, "log.jsonl")
                        lines = [json.dumps(r).encode() for r in rows]
                        lines[at:at] = [line] * copies
                        with open(log, "wb") as fh:
                            fh.write(b"\n".join(lines) + b"\n")
                        got, said = self.quietly(sm.load_rows, log)
                        self.assertEqual(got, rows)
                        self.assertIn("Skipped %d unreadable" % copies, said)
                        # Measuring a PR that is already there clears the bad line too.
                        self.quietly(sm.append_row_idempotent, log, rows[0])
                        self.assertEqual(self.quietly(sm.load_rows, log), (rows, ""))
                        self.check_log_after(log, rows, dict(self.rows(9)[-1]))

    def test_a_merge_time_of_the_wrong_type_does_not_break_the_order(self):
        for value in (None, "", 0, 1, 1.5, True, [], {}):
            with self.subTest(value=value), tempfile.TemporaryDirectory() as td:
                log = os.path.join(td, "log.jsonl")
                odd = {"pr": 4, "merged_at": value}
                with open(log, "w", encoding="utf-8") as fh:
                    fh.write("".join(json.dumps(r) + "\n" for r in self.rows(2) + [odd]))
                self.check_log_after(log, [odd] + self.rows(2), dict(self.rows(9)[-1]))

    def test_the_order_holds_when_the_new_row_merged_before_the_others(self):
        """The saved file and the analysis both go by merge time, with a merge time that isn't text first."""
        rows = [{"pr": r["pr"], "merged_at": r["merged_at"]} for r in self.rows(3)]
        odd = {"pr": 4, "merged_at": 5}
        for new in rows:
            for dry_run in (False, True):
                with self.subTest(new=new["pr"], dry_run=dry_run), tempfile.TemporaryDirectory() as td:
                    log, base = os.path.join(td, "new", "log.jsonl"), os.path.join(td, "base.json")
                    os.mkdir(os.path.dirname(log))
                    stored = [r for r in rows if r is not new] + [odd]
                    with open(log, "w", encoding="utf-8") as fh:
                        fh.write("\n\n".join(json.dumps(r) for r in stored))
                    with open(base, "w", encoding="utf-8") as fh:
                        json.dump(BASELINE, fh)
                    args = ["measure", "--pr", str(new["pr"]), "--log", log, "--baseline", base, "--report"]
                    with mock.patch.object(sm, "measure_pr", return_value=dict(new)), \
                            mock.patch.object(sm, "get_token", return_value="tok"), \
                            mock.patch.object(sm, "analyze", wraps=sm.analyze) as analyze, \
                            contextlib.redirect_stdout(io.StringIO()):
                        self.assertEqual(self.quietly(sm.main, args + ["--dry-run"] * dry_run), (0, ""))
                    self.assertEqual(analyze.call_args[0][0], [odd] + rows)
                    with open(log, encoding="utf-8") as fh:
                        saved = [json.loads(line) for line in fh if line.strip()]
                    self.assertEqual(saved, stored if dry_run else [odd] + rows)

    def test_the_first_save_makes_the_folder(self):
        with tempfile.TemporaryDirectory() as td:
            log = os.path.join(td, "metrics", "log.jsonl")
            self.check_log_after(log, [], self.rows(1)[0])

    def test_every_step_of_a_save_can_fail_or_stop_halfway(self):
        """Fail each file step in turn, before it does anything and after half or all of its work."""
        real_open, real_replace, real_dirs, real_stat = builtins.open, os.replace, os.makedirs, os.stat
        rows, new = self.rows(2), dict(self.rows(9)[-1])

        def save(log, fail_at=None, done=0.0):
            steps = []

            def step(name, work):
                steps.append(name)
                if len(steps) - 1 == fail_at:
                    left = work(done)
                    if isinstance(left, File):
                        left.fh.close()
                    raise OSError("stand-in failure at " + name)
                return work(1.0)

            class File:
                def __init__(self, fh):
                    self.fh = fh
                def __enter__(self):
                    return self
                def __exit__(self, *exc):
                    self.fh.close()
                def __iter__(self):
                    return iter(step("read", lambda part: list(self.fh)))
                def write(self, text):
                    return step("write", lambda part: self.fh.write(text[:int(len(text) * part)]))

            def fake_open(path, *args, **kw):
                return step("open", lambda part: File(real_open(path, *args, **kw)) if part == 1.0 else None)

            with mock.patch.object(builtins, "open", fake_open), \
                    mock.patch.object(os, "stat", lambda *a, **k: step("stat", lambda part: real_stat(*a, **k))), \
                    mock.patch.object(os, "makedirs", lambda *a, **k: step("makedirs", lambda part: part and real_dirs(*a, **k))), \
                    mock.patch.object(os, "replace", lambda a, b: step("replace", lambda part: part == 1.0 and real_replace(a, b))):
                try:
                    sm.append_row_idempotent(log, new)
                except OSError:
                    pass
            return steps

        def fresh(td):
            log = os.path.join(td, "log.jsonl")
            with real_open(log, "w", encoding="utf-8") as fh:
                fh.write("".join(json.dumps(r) + "\n" for r in rows))
            return log

        with tempfile.TemporaryDirectory() as td:
            steps = save(fresh(td))
        self.assertIn("write", steps)
        for fail_at, name in enumerate(steps):
            for done in (0.0, 0.1, 0.5, 0.9, 1.0):
                with self.subTest(step=name, fail_at=fail_at, done=done), tempfile.TemporaryDirectory() as td:
                    log = fresh(td)
                    with real_open(log, "rb") as fh:
                        before = fh.read()
                    save(log, fail_at, done)
                    # No half-written row may reach the log at all.
                    got, said = self.quietly(sm.load_rows, log)
                    self.assertEqual(said, "")
                    self.assertIn(got, (rows, rows + [new]))
                    if got == rows:
                        with real_open(log, "rb") as fh:
                            self.assertEqual(fh.read(), before)
                    self.check_log_after(log, rows, new)


if __name__ == "__main__":
    unittest.main()
