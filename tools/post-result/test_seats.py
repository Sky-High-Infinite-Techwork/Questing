"""Offline tests for seats.py. Run: python3 tools/post-result/test_seats.py"""
import contextlib
import io
import json
import os
import sys
import tempfile
import unittest

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import post_result  # noqa: E402
import seats  # noqa: E402


def run(*args):
    out = io.StringIO()
    with contextlib.redirect_stdout(out), contextlib.redirect_stderr(out):
        try:
            code = seats.main(list(args))
        except SystemExit as stop:  # argparse
            code = stop.code
    return code, out.getvalue()


class ListTests(unittest.TestCase):
    def test_the_list_follows_the_team_rules(self):
        """Claude, GPT, Grok, OpenRouter. Grok only reviews for now, and OpenRouter never reviews risky work."""
        self.assertEqual([(s["seat"], s["provider"]) for s in seats.SEATS], [
            ("duet", "claude"), ("dot", "gpt"), ("grok", "grok"), ("openrouter", "openrouter")])
        self.assertEqual([s["seat"] for s in seats.SEATS if s["may_build"]], ["duet", "dot"])
        self.assertEqual([s["seat"] for s in seats.SEATS if not s["may_review_risky"]], ["openrouter"])
        self.assertEqual(seats.HAND_ON_MINUTES, 120)
        for s in seats.SEATS:
            self.assertIn(s["provider"], post_result.PROVIDERS)

    def test_a_mistake_in_the_list_stops_every_tool(self):
        def broken(**change):
            return {"hand_on_minutes": 120, "seats": [dict(seats.SEATS[0], **change)]}

        extra = dict(seats.SEATS[0], may_reveiw=True)
        twice = {"hand_on_minutes": 120, "seats": [seats.SEATS[0]] * 2}
        for data in (broken(available="yes"), broken(may_review=1), broken(wake="labels"), broken(label=None), twice,
                     {"hand_on_minutes": 120, "seats": [extra]}, {"hand_on_minutes": 120, "seats": []},
                     {"hand_on_minutes": 0, "seats": seats.SEATS}, {"hand_on_minutes": True, "seats": seats.SEATS}):
            with self.subTest(data), tempfile.TemporaryDirectory() as folder:
                path = os.path.join(folder, "seats.json")
                with open(path, "w", encoding="utf-8") as target:
                    json.dump(data, target)
                self.assertRaises(ValueError, seats.load, path)


class ReviewTests(unittest.TestCase):
    def next(self, built, risky=True, **more):
        return seats.next_reviewer(built, risky, **more)

    def test_the_first_seat_from_another_company_reviews(self):
        self.assertEqual(self.next(["claude"]), ("review", "dot"))
        self.assertEqual(self.next(["gpt"]), ("review", "duet"))
        self.assertEqual(self.next(["grok"]), ("review", "duet"))
        self.assertEqual(self.next(["claude", "gpt"]), ("review", "grok"))

    def test_one_building_seat_out_sends_the_review_to_grok(self):
        self.assertEqual(self.next(["claude"], out=["dot"]), ("review", "grok"))
        self.assertEqual(self.next(["gpt"], out=["duet"]), ("review", "grok"))

    def test_every_building_seat_out_pauses_everything(self):
        for built in (["claude"], ["gpt"], ["grok"]):
            self.assertEqual(self.next(built, out=["duet", "dot"]), ("pause", None))

    def test_openrouter_takes_only_work_that_is_not_risky_and_only_after_the_others(self):
        self.assertEqual(self.next(["claude"], risky=False, tried=["dot"]), ("review", "grok"))
        self.assertEqual(self.next(["claude"], risky=False, tried=["dot", "grok"]), ("review", "openrouter"))
        self.assertEqual(self.next(["claude"], risky=True, tried=["dot", "grok"]), ("evaluate", None))

    def test_the_builders_company_is_the_last_resort_and_never_on_risky_work(self):
        others = ["dot", "grok", "openrouter"]
        self.assertEqual(self.next(["claude"], risky=False, tried=others), ("last-resort", "duet"))
        self.assertEqual(self.next(["claude"], risky=False, tried=others, out=["duet"]), ("evaluate", None))
        for risky in (True, False):
            for tried in ([], ["dot"], ["dot", "grok"]):
                self.assertNotEqual(self.next(["claude"], risky=risky, tried=tried)[0], "last-resort")

    def test_the_builders_company_takes_the_second_risky_place_once_another_company_has_the_first(self):
        self.assertEqual(self.next(["claude"], tried=["dot"], own_company=True), ("review", "grok"))
        self.assertEqual(self.next(["claude"], tried=["dot", "grok"], own_company=True), ("last-resort", "duet"))

    def test_a_switch_in_the_list_is_all_it_takes(self):
        def changed(name, **switch):
            return [dict(s, **switch) if s["seat"] == name else s for s in seats.SEATS]

        self.assertEqual(self.next(["claude"], seats=changed("dot", available=False)), ("review", "grok"))
        self.assertEqual(self.next(["claude"], seats=changed("dot", may_review=False)), ("review", "grok"))
        self.assertEqual(self.next(["claude"], seats=changed("dot", may_review_risky=False)), ("review", "grok"))
        self.assertEqual(self.next(["claude"], out=["duet", "dot"], seats=changed("grok", may_build=True)),
                         ("review", "grok"))
        new = dict(seats.SEATS[1], seat="nova", provider="nova")
        self.assertEqual(self.next(["claude"], tried=["dot"], seats=seats.SEATS[:2] + [new]), ("review", "nova"))


class FixTests(unittest.TestCase):
    def test_a_first_failed_fix_goes_to_the_next_building_seat(self):
        self.assertEqual(seats.next_fixer(["duet"]), ("fix", "dot"))
        self.assertEqual(seats.next_fixer(["dot-2"]), ("fix", "duet"))
        self.assertEqual(seats.next_fixer(["grok"]), ("fix", "duet"))

    def test_a_second_failed_fix_goes_to_evaluation_and_back_to_ready_after_the_plan(self):
        for failed in (["duet", "dot"], ["dot-3", "duet-2"]):
            self.assertEqual(seats.next_fixer(failed), ("evaluate", "grok"))
            for own in failed:
                self.assertRaises(ValueError, seats.next_fixer, failed, plan_by=own)
                self.assertRaises(ValueError, seats.next_fixer, failed, plan_by=own.split("-")[0] + "-9")
            self.assertEqual(seats.next_fixer(failed, plan_by="grok"), ("ready", None))

    def test_only_a_seat_that_may_evaluate_can_have_written_the_plan(self):
        for planner in ("absent", "openrouter", "", "openrouter-2"):
            for out in ([], ["duet", "dot"]):
                with self.subTest(planner, out=out):
                    self.assertRaises(ValueError, seats.next_fixer, ["duet", "dot"], out=out, plan_by=planner)
        self.assertRaises(ValueError, seats.next_fixer, [])

    def test_a_finished_plan_does_not_start_work_while_every_building_seat_is_out(self):
        self.assertEqual(seats.next_fixer(["duet", "dot"], out=["duet", "dot"], plan_by="grok"), ("pause", None))
        # The seat that wrote it may be out by now.
        self.assertEqual(seats.next_fixer(["duet", "dot"], out=["grok"], plan_by="grok"), ("ready", None))

    def test_two_sessions_of_one_seat_are_one_try(self):
        self.assertEqual(seats.next_fixer(["duet", "duet-2"]), ("fix", "dot"))

    def test_no_other_builder_goes_to_evaluation_and_no_builder_at_all_pauses(self):
        self.assertEqual(seats.next_fixer(["duet"], out=["dot"]), ("evaluate", "grok"))
        self.assertEqual(seats.next_fixer(["duet"], out=["dot", "duet"]), ("pause", None))
        self.assertEqual(seats.next_fixer(["duet", "dot"], out=["grok"]), ("evaluate", None))


class CommandTests(unittest.TestCase):
    def test_it_says_the_step_in_words(self):
        for args, says in (
                (("review", "--built", "claude", "--risky", "--tried", "dot"), "Next: grok reviews it."),
                (("review", "--built", "claude", "--risky", "--tried", "dot,grok"),
                 "Evaluation: no seat may take this now."),
                (("review", "--built", "gpt", "--out", "duet,dot"), "Pause: every building seat is out."),
                (("fix", "--failed", "duet"), "Next: dot fixes it."),
                (("fix", "--failed", "duet,dot"), "Evaluation: grok reviews the whole thing"),
                (("fix", "--failed", "duet,dot", "--plan-by", "grok"), "Ready: the plan is written")):
            with self.subTest(args):
                code, out = run(*args)
                self.assertEqual(code, 0, out)
                self.assertIn(says, out)

    def test_it_refuses_what_it_does_not_know(self):
        for args, says in ((("review", "--built", "nobody"), "companies must be from"),
                           (("review", "--built", ""), "companies must be from"),
                           (("review", "--built", "gpt", "--out", "dott"), "unknown seat dott"),
                           (("fix", "--failed", "duet,dot", "--plan-by", "dot-2"), "dot-2 failed this work"),
                           (("fix", "--failed", "duet,dot", "--plan-by", "absent"), "absent is not on the list"),
                           (("fix", "--failed", "duet,dot", "--plan-by", "openrouter"), "openrouter may not evaluate"),
                           (("fix", "--failed", ""), "name at least one seat")):
            code, out = run(*args)
            self.assertNotEqual(code, 0)
            self.assertIn(says, out)


if __name__ == "__main__":
    unittest.main()
